// Runtime schemas for everything that crosses a trust boundary:
//   - data files read from disk (could be hand-edited, truncated, or from an older version)
//   - request bodies from the browser
//
// `types.ts` stays plain TypeScript so the browser bundle does not pull in Effect. The
// `Assert*` checks at the bottom fail the type-check if a schema drifts from those types.

import { Effect, Schema, SchemaIssue } from 'effect';
import type {
	CredentialInput,
	EnvironmentInput,
	EnvironmentView,
	SandboxOption,
	SessionView
} from '#lib/types.ts';
import { InvalidInput } from './errors.ts';
import { findCredentialManager, findHarness, findSandbox } from './plugins/registry.ts';

const List = Schema.mutable(Schema.Array(Schema.String));
/** Make a struct key optional, using `value` when it is missing. */
const withDefault = <S extends Schema.Top>(schema: S, value: S['Encoded']) =>
	Schema.withDecodingDefaultKey<S>(Effect.succeed(value))(schema);

// Ids are plain text in stored data: an environment must stay readable after the plugin that
// added its agent or sandbox is gone. Input from the browser is checked against what exists.
const Id = Schema.String;
const CredentialMode = Schema.Literals(['direct', 'masked']);
const PolicyFileMode = Schema.Literals(['auto', 'custom', 'off']);
const NetworkMode = Schema.Literals(['limited', 'open', 'none']);
const ApprovalMode = Schema.Literals(['ask', 'edits', 'auto']);
const ReadMode = Schema.Literals(['auto', 'listed', 'open']);
const FileAccess = Schema.Literals(['none', 'read', 'read-write']);
const Options = Schema.Record(Schema.String, Schema.String);

// ---------- stored data ----------

export const StoredCredential = Schema.Struct({
	name: Schema.String,
	mode: CredentialMode,
	injectHosts: List
});

const FilesystemConfig = Schema.Struct({
	// Both are missing in environments from before there was a choice.
	project: withDefault(FileAccess, 'read-write'),
	reads: withDefault(ReadMode, 'auto'),
	readWrite: List,
	denyRead: List,
	allowRead: List,
	denyWrite: List
});

const NetworkConfig = Schema.Struct({
	// Missing in environments from before there was a choice.
	mode: withDefault(NetworkMode, 'limited'),
	allowedDomains: List,
	deniedDomains: List,
	packageManagers: Schema.Boolean,
	harnessDefaults: Schema.Boolean,
	allowLocalBinding: Schema.Boolean
});

export const DEFAULT_POLICY_FILE = { mode: 'auto', path: '', addAgentNeeds: true } as const;

const PolicyFileConfig = Schema.Struct({
	mode: PolicyFileMode,
	path: Schema.String,
	addAgentNeeds: Schema.Boolean
});

export const StoredEnvironment = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	workspace: Schema.String,
	harness: Id,
	model: Schema.String,
	// Environments saved before nono support have no `sandbox`.
	sandbox: withDefault(Id, 'auto'),
	sandboxOptions: withDefault(Options, {}),
	approval: withDefault(ApprovalMode, 'auto'),
	filesystem: FilesystemConfig,
	network: NetworkConfig,
	// Environments saved before policy files existed have no `policyFile`.
	policyFile: withDefault(PolicyFileConfig, { ...DEFAULT_POLICY_FILE }),
	// Environments saved before credential managers existed have none of these.
	credentialManager: withDefault(Id, 'sandbox'),
	credentialManagerOptions: withDefault(Options, {}),
	credentialSource: withDefault(Id, 'none'),
	credentialSourceOptions: withDefault(Options, {}),
	credentials: Schema.mutable(Schema.Array(StoredCredential)),
	createdAt: Schema.String,
	updatedAt: Schema.String
});
export type StoredEnvironment = typeof StoredEnvironment.Type;

export const Session = Schema.Struct({
	id: Schema.String,
	environmentId: Schema.String,
	title: Schema.String,
	harness: Id,
	model: Schema.String,
	agentSessionId: Schema.optionalKey(Schema.String),
	createdAt: Schema.String,
	updatedAt: Schema.String
});

/** `secrets.json`: environment id → variable name → value. */
export const SecretMap = Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String));

/** Chat transcripts are owned by the TanStack client; we only require a list of objects. */
export const Transcript = Schema.mutable(Schema.Array(Schema.Record(Schema.String, Schema.Unknown)));

// ---------- request bodies ----------

const message = (text: string) => ({ message: text });
const InputList = withDefault(List, []);
const Text = Schema.Trim;

const EnvironmentInputSchema = Schema.Struct({
	name: Text.check(Schema.isNonEmpty(message('Name is required'))),
	workspace: Text.check(
		Schema.isNonEmpty(message('Workspace folder is required')),
		Schema.makeFilter((s: string) => s.startsWith('/') || s.startsWith('~') || 'Workspace must be an absolute path (or start with ~)')
	),
	harness: Text.check(Schema.makeFilter((id: string) => !!findHarness(id) || 'Pick a coding agent')),
	model: withDefault(Text, ''),
	sandbox: withDefault(Text.check(Schema.makeFilter((id: string) => id === 'auto' || !!findSandbox(id) || 'Pick a sandbox')), 'auto'),
	sandboxOptions: withDefault(Options, {}),
	approval: withDefault(ApprovalMode, 'auto'),
	filesystem: withDefault(
		Schema.Struct({ project: withDefault(FileAccess, 'read-write'), reads: withDefault(ReadMode, 'auto'), readWrite: InputList, denyRead: InputList, allowRead: InputList, denyWrite: InputList }),
		{}
	),
	network: withDefault(
		Schema.Struct({
			mode: withDefault(NetworkMode, 'limited'),
			allowedDomains: InputList,
			deniedDomains: InputList,
			packageManagers: withDefault(Schema.Boolean, false),
			harnessDefaults: withDefault(Schema.Boolean, true),
			allowLocalBinding: withDefault(Schema.Boolean, false)
		}),
		{}
	),
	policyFile: withDefault(
		Schema.Struct({
			mode: withDefault(PolicyFileMode, 'auto'),
			path: withDefault(Text, ''),
			addAgentNeeds: withDefault(Schema.Boolean, true)
		}).check(
			Schema.makeFilter((p) => p.mode !== 'custom' || p.path !== '' || 'Enter the path of the custom policy file')
		),
		{}
	),
	credentialManager: withDefault(
		Text.check(Schema.makeFilter((id: string) => id === 'sandbox' || !!findCredentialManager(id)?.compile || 'Pick who masks the keys')),
		'sandbox'
	),
	credentialManagerOptions: withDefault(Options, {}),
	credentialSource: withDefault(
		Text.check(Schema.makeFilter((id: string) => id === 'none' || !!findCredentialManager(id)?.source || 'Pick where keys without a value come from')),
		'none'
	),
	credentialSourceOptions: withDefault(Options, {}),
	credentials: withDefault(
		Schema.Array(
		Schema.Struct({
			name: Text.check(
				Schema.makeFilter(
					(n: string) => n === '' || /^[A-Za-z_][A-Za-z0-9_]*$/.test(n) || `"${n}" is not a valid environment variable name`
				)
			),
			mode: withDefault(CredentialMode, 'direct'),
			injectHosts: InputList,
				value: Schema.optionalKey(Schema.String)
			})
		),
		[]
	)
});

/** Keep only options the sandbox (or credential manager) has, so a value for one never sticks to another. */
function knownOptions(owner: { options?: SandboxOption[] } | undefined, given: Readonly<Record<string, string>>) {
	const known = (owner?.options ?? []).map((o) => o.id);
	return Object.fromEntries(Object.entries(given).flatMap(([k, v]) => (known.includes(k) && v.trim() ? [[k, v.trim()]] : [])));
}

const clean = (list: readonly string[]) => list.map((s) => s.trim()).filter(Boolean);

/** Turn a schema failure into the `InvalidInput` the API returns. */
export function invalidInput(error: Schema.SchemaError, what = 'Request'): InvalidInput {
	const issues = SchemaIssue.makeFormatterStandardSchemaV1()(error.issue).issues.map((i) => {
		const at = (i.path ?? []).map((p) => (typeof p === 'object' ? String(p.key) : String(p))).join('.');
		return at ? `${at}: ${i.message}` : i.message;
	});
	const first = issues[0] ?? `${what} is invalid`;
	return new InvalidInput({
		message: issues.length > 1 ? `${first} (and ${issues.length - 1} more)` : first,
		issues
	});
}

/** Decode `body` with `schema`, failing with a readable `InvalidInput`. */
export const decodeBody = <S extends Schema.Decoder<unknown>>(schema: S, what?: string) => {
	const decode = Schema.decodeUnknownEffect(schema, { errors: 'all' });
	return (body: unknown) => decode(body).pipe(Effect.mapError((e) => invalidInput(e, what)));
};

/** Validate and normalise an environment from the browser. */
export const decodeEnvironmentInput = (body: unknown): Effect.Effect<EnvironmentInput, InvalidInput> =>
	decodeBody(EnvironmentInputSchema, 'Environment')(body).pipe(
		Effect.map(
			(b): EnvironmentInput => ({
				name: b.name,
				workspace: b.workspace,
				harness: b.harness,
				model: b.model || 'default',
				sandbox: b.sandbox,
				sandboxOptions: knownOptions(findSandbox(b.sandbox), b.sandboxOptions),
				approval: b.approval,
				filesystem: {
					project: b.filesystem.project,
					reads: b.filesystem.reads,
					readWrite: clean(b.filesystem.readWrite),
					denyRead: clean(b.filesystem.denyRead),
					allowRead: clean(b.filesystem.allowRead),
					denyWrite: clean(b.filesystem.denyWrite)
				},
				network: {
					...b.network,
					allowedDomains: clean(b.network.allowedDomains),
					deniedDomains: clean(b.network.deniedDomains)
				},
				policyFile: { ...b.policyFile },
				credentialManager: b.credentialManager,
				credentialManagerOptions: knownOptions(findCredentialManager(b.credentialManager), b.credentialManagerOptions),
				credentialSource: b.credentialSource,
				credentialSourceOptions: knownOptions(findCredentialManager(b.credentialSource)?.source, b.credentialSourceOptions),
				credentials: b.credentials.map(
					(c): CredentialInput => ({ name: c.name, mode: c.mode, injectHosts: clean(c.injectHosts), value: c.value })
				)
			})
		)
	);

export const CreateSessionBody = Schema.Struct({
	environmentId: Schema.String,
	title: Schema.optionalKey(Schema.String)
});

export const SaveMessagesBody = Schema.Struct({ messages: Transcript });

/** What the environment had before, sent with a preview to get a list of differences. */
export const PreviewFrom = Schema.Struct({
	from: Schema.optionalKey(
		Schema.Struct({
			sandbox: Schema.String,
			harness: Schema.String,
			sandboxOptions: withDefault(Options, {}),
			policyFile: withDefault(PolicyFileConfig, { ...DEFAULT_POLICY_FILE })
		})
	)
});

export const ImportBody = Schema.Struct({ sandbox: Schema.String, content: Schema.String });

const McpInput = Schema.Struct({
	name: Text.check(Schema.makeFilter((n: string) => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(n) || 'Use letters, digits, hyphens and underscores for the name')),
	transport: Schema.Literals(['stdio', 'http', 'sse']),
	command: Schema.optionalKey(Text),
	args: Schema.optionalKey(List),
	env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
	url: Schema.optionalKey(Text),
	headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
});

/** One change to an agent's own settings files. `hash` is the version the change was made against. */
export const HarnessSettingsBody = Schema.Struct({
	hash: Schema.String,
	/** Null removes the setting. */
	model: Schema.optionalKey(Schema.NullOr(Text)),
	approval: Schema.optionalKey(Schema.NullOr(ApprovalMode)),
	addMcp: Schema.optionalKey(McpInput),
	removeMcp: Schema.optionalKey(Schema.String),
	/** Copy servers from another agent's settings, keys included. */
	copyMcp: Schema.optionalKey(Schema.Struct({ from: Schema.String, names: List }))
});

export const BaselineBody = Schema.Struct({ content: Schema.String });

export const PolicyWriteBody = Schema.Struct({
	target: Schema.Literals(['project', 'global', 'custom']),
	content: Schema.String
});

// ---------- drift checks against types.ts ----------

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const assert = <T extends true>() => {};
assert<Same<typeof Session.Type, SessionView>>();
assert<Same<Omit<StoredEnvironment, 'credentials'>, Omit<EnvironmentView, 'credentials'>>>();
