// The baseline: one small file that says how much an agent may do, whatever the agent and the
// sandbox. It is meant to be shared, so everybody starts from the same rules.
//
//   - Three areas (files, network, credentials), each with one level and a few exceptions. Those for
//     files can be nested: a path holds until a path inside it says otherwise (file-rules.ts).
//   - It is TOML. The same thing in JSON is accepted too.
//   - What the file does not say is locked down. A word it does not know is an error, because a
//     misspelled rule would otherwise go missing without a sound.
//   - New environments start from it, and existing ones are compared with it.
//
// It is not a second set of rules: everything is translated to an environment's own rules, and
// those are what the sandbox adapters get.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Effect, Schema } from 'effect';
import { formatOf, parseText, unquotedPaths } from '#lib/baseline-text.ts';
import type { Baseline, BaselineStart, Difference, DifferenceChoice, EnvironmentPatch, FileAccess, FilesystemConfig, KeyAccess, NetworkConfig, PathRule, SandboxFit } from '#lib/types.ts';
import { DATA_DIR } from './config.ts';
import { FileSystemError, InvalidInput } from './errors.ts';
import { fromLists, placeOf, portable, ruleFor, toLists } from './file-rules.ts';
import { sandboxFit } from './fit.ts';
import { canonicalPath, compilePolicy, PACKAGE_MANAGER_DOMAINS, RECOMMENDED_DENY_READ, type CompiledPolicy } from './policy.ts';
import { expandHome, resolvePolicyFile, workspacePath } from './policy-file.ts';
import { covers, isInside } from './sandboxes/mounts.ts';
import { importSrt } from './sandboxes/srt.ts';
import { DEFAULT_POLICY_FILE, invalidInput, type StoredEnvironment } from './schemas.ts';

export const BASELINE_FILE = path.join(DATA_DIR, 'baseline.toml');
/** Used when somebody saves or copies one in JSON. There can only be one of the two. */
export const BASELINE_JSON = path.join(DATA_DIR, 'baseline.json');

// ---------- the file ----------

const optional = <S extends Schema.Top>(schema: S, value: S['Encoded']) => Schema.withDecodingDefaultKey<S>(Effect.succeed(value))(schema);
const listOf = <S extends Schema.Decoder<string>>(item: S) => optional(Schema.mutable(Schema.Array(item)), []);

const Host = Schema.String.check(
	Schema.makeFilter((h: string) => /^(\*|(\*\.)?[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*(:\d+)?)$/.test(h) || `"${h}" is not a host name. Write api.example.com or *.example.com, without https://`)
);
const KeyLevel = Schema.Literals(['none', 'masked', 'full']);

const BaselineSchema = Schema.Struct({
	$schema: Schema.optionalKey(Schema.String),
	version: Schema.Literal(1),
	name: Schema.optionalKey(Schema.String),
	files: optional(
		Schema.Struct({
			access: optional(Schema.Literals(['none', 'read', 'read-write']), 'none'),
			elsewhere: optional(Schema.Literals(['none', 'read']), 'none'),
			/** A tree of any depth. Read by `flatten`. */
			paths: optional(Schema.Unknown, {})
		}),
		{}
	),
	network: optional(
		Schema.Struct({
			access: optional(Schema.Literals(['off', 'on']), 'off'),
			allow: listOf(Host),
			block: listOf(Host),
			modelApi: optional(Schema.Boolean, false),
			packages: optional(Schema.Boolean, false),
			localPorts: optional(Schema.Boolean, false)
		}),
		{}
	),
	credentials: optional(
		Schema.Struct({
			access: optional(KeyLevel, 'none'),
			keys: optional(Schema.Record(Schema.String, Schema.Struct({ access: KeyLevel, hosts: listOf(Host) })), {})
		}),
		{}
	)
});

const decode = Schema.decodeUnknownEffect(BaselineSchema, { errors: 'all', onExcessProperty: 'error' });

const isTable = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);
const FILE_LEVELS: FileAccess[] = ['none', 'read', 'read-write'];

/** Turns nested tables into one list of paths. `"."` is the folder a table is about. */
function flatten(tree: unknown, issues: string[]): PathRule[] {
	const found = new Map<string, PathRule>();
	const wrong = (at: string, what: string) => void issues.push(`files.paths: "${at}" ${what}`);
	const visit = (node: unknown, folder: string) => {
		if (!isTable(node)) return void issues.push('files.paths: must be a table of paths, like ".env" = "read"');
		for (const [key, value] of Object.entries(node)) {
			const own = folder !== '' && key === '.';
			const at = own ? folder : folder ? `${folder}/${key}` : key;
			if (!own) {
				if (!key.trim() || key !== key.trim()) { wrong(at, 'is empty or has spaces around it'); continue; }
				if (/[\x00-\x1f\x7f]/.test(key)) { wrong(at, 'has a character that cannot be in a path'); continue; }
				if (key.split('/').includes('..')) { wrong(at, 'must not have .. in it'); continue; }
				if (key.includes('*')) { wrong(at, 'has a wildcard. Not every sandbox has those, so name the path itself'); continue; }
				if (/^~[^/]/.test(key)) { wrong(at, 'must start with ~/ for the home folder'); continue; }
				if (folder && /^[~/]/.test(key)) { wrong(key, `is inside "${folder}", so write only the part after that`); continue; }
			}
			const clean = path.posix.normalize(at).replace(/(.)\/$/, '$1');
			if (clean === '.') { wrong(at, 'is the project folder. Set files.access for that'); continue; }
			if (clean === '/') { wrong(at, 'is the whole machine. Set files.elsewhere for that'); continue; }
			if (isTable(value)) {
				if (own) wrong(at, 'needs "." to be "none", "read" or "read-write"');
				else visit(value, clean);
			} else if (!FILE_LEVELS.includes(value as FileAccess)) wrong(clean, 'must be "none", "read" or "read-write"');
			else if (found.has(placeOf(clean))) wrong(clean, 'is set twice');
			else found.set(placeOf(clean), { path: clean, access: value as FileAccess });
		}
	};
	visit(tree, '');
	return [...found.values()];
}

/** `NAME = "full"` is short for `NAME = { access = "full" }`. */
function longKeys(raw: unknown): unknown {
	if (!isTable(raw) || !isTable(raw.credentials) || !isTable(raw.credentials.keys)) return raw;
	const keys = Object.fromEntries(Object.entries(raw.credentials.keys).map(([name, v]) => [name, typeof v === 'string' ? { access: v } : v]));
	return { ...raw, credentials: { ...raw.credentials, keys } };
}

/** Read a baseline from text, TOML or JSON. Says everything that is wrong with it. */
export const parseBaseline = (text: string): Effect.Effect<Baseline, InvalidInput> =>
	Effect.gen(function* () {
		const refuse = (issues: string[]) => new InvalidInput({ message: issues.length > 1 ? `${issues[0]} (and ${issues.length - 1} more)` : (issues[0] ?? 'The baseline is not valid'), issues });
		const raw = yield* Effect.try({ try: () => parseText(text), catch: (e) => refuse([e instanceof Error ? e.message : String(e)]) });
		const issues: string[] = [];
		if (formatOf(text) === 'toml')
			for (const line of unquotedPaths(text)) issues.push(`Line ${line}: put quotes around the whole path, like "package.json". Without them, TOML takes the dot for a folder`);
		if (isTable(raw) && isTable(raw.credentials) && isTable(raw.credentials.keys))
			for (const name of Object.keys(raw.credentials.keys)) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) issues.push(`credentials.keys: "${name}" is not a valid environment variable name`);
		const paths = flatten((isTable(raw) && isTable(raw.files) && raw.files.paths) || {}, issues);
		const decoded = yield* decode(longKeys(raw)).pipe(
			Effect.catch((e) => {
				const { issues: more = [] } = invalidInput(e, 'Baseline');
				issues.push(...more.map((i) => i.replace('Expected no excess property', 'there is no such setting').replace(/^version: .*/, 'version: must be 1')));
				return Effect.succeed(null);
			})
		);
		if (!decoded || issues.length) return yield* refuse(issues);
		const { $schema: _, files, credentials, ...rest } = decoded;
		return {
			...rest,
			files: { access: files.access, elsewhere: files.elsewhere, paths },
			credentials: { access: credentials.access, keys: Object.entries(credentials.keys).map(([name, k]) => ({ name, access: k.access, hosts: [...k.hosts] })) }
		};
	});

/** Everything closed. What a file that says nothing means. */
export const LOCKED_DOWN: Baseline = {
	version: 1,
	files: { access: 'none', elsewhere: 'none', paths: [] },
	network: { access: 'off', allow: [], block: [], modelApi: false, packages: false, localPorts: false },
	credentials: { access: 'none', keys: [] }
};

/** As TOML. The levels are always written, exceptions only when there are any. */
export function formatBaseline(b: Baseline): string {
	const text = (v: unknown) => JSON.stringify(v);
	const list = (v: string[]) => `[${v.map(text).join(', ')}]`;
	const { access, ...sites } = b.network;
	const table = (name: string, lines: string[]) => (lines.length ? [`[${name}]`, ...lines, ''] : []);
	return [
		'# How much an agent may do. What is not mentioned here is closed.',
		'version = 1',
		...(b.name ? [`name = ${text(b.name)}`] : []),
		'',
		...table('files', [`access = ${text(b.files.access)}  # the project folder`, `elsewhere = ${text(b.files.elsewhere)}  # everything outside it`]),
		// Sorted, so that a path comes right after the folder it is in.
		...table('files.paths', [...b.files.paths].sort((x, y) => (x.path < y.path ? -1 : 1)).map((r) => `${text(r.path)} = ${text(r.access)}`)),
		...table('network', [`access = ${text(access)}`, ...Object.entries(sites).flatMap(([k, v]) => (v === true ? [`${k} = true`] : Array.isArray(v) && v.length ? [`${k} = ${list(v)}`] : []))]),
		...table('credentials', [`access = ${text(b.credentials.access)}`]),
		...table('credentials.keys', b.credentials.keys.map((k) => `${k.name} = ${k.hosts.length ? `{ access = ${text(k.access)}, hosts = ${list(k.hosts)} }` : text(k.access)}`))
	]
		.join('\n');
}

export interface BaselineOnDisk {
	path: string;
	/** Null when there is no file, or it cannot be used (`error`). */
	baseline: Baseline | null;
	content: string | null;
	error: string | null;
}

/** Never fails: a broken file must not take pages down, and is never taken for "no baseline". */
export const readBaseline = Effect.suspend((): Effect.Effect<BaselineOnDisk> => {
	const none = { path: BASELINE_FILE, baseline: null, content: null, error: null };
	const found: Array<{ path: string; content: string }> = [];
	for (const at of [BASELINE_FILE, BASELINE_JSON]) {
		try {
			found.push({ path: at, content: fs.readFileSync(at, 'utf8') });
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return Effect.succeed({ ...none, path: at, error: `It cannot be read: ${e instanceof Error ? e.message : String(e)}` });
		}
	}
	if (!found.length) return Effect.succeed(none);
	const [{ path: at, content }] = found;
	if (found.length > 1) return Effect.succeed({ ...none, content, error: `There are two: ${BASELINE_FILE} and ${BASELINE_JSON}. Save here to keep this one, or remove the one you do not want.` });
	return parseBaseline(content).pipe(
		Effect.match({
			onSuccess: (baseline) => ({ ...none, path: at, content, baseline }),
			onFailure: (e) => ({ ...none, path: at, content, error: e.issues?.join('\n') ?? e.message })
		})
	);
});

/** Check and save. A file with a mistake in it is not saved. */
export const writeBaseline = Effect.fn('writeBaseline')(function* (text: string) {
	const baseline = yield* parseBaseline(text);
	const [file, other] = formatOf(text) === 'json' ? [BASELINE_JSON, BASELINE_FILE] : [BASELINE_FILE, BASELINE_JSON];
	const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
	yield* Effect.tryPromise({
		try: async () => {
			await fs.promises.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
			await fs.promises.writeFile(tmp, text.endsWith('\n') ? text : `${text}\n`, { mode: 0o600 });
			await fs.promises.rename(tmp, file);
			await fs.promises.rm(other, { force: true });
		},
		catch: (cause) => new FileSystemError({ op: 'write', path: file, cause })
	}).pipe(Effect.tapError(() => Effect.promise(() => fs.promises.rm(tmp, { force: true }))));
	return baseline;
});

export const removeBaseline = Effect.tryPromise({
	try: () => Promise.all([BASELINE_FILE, BASELINE_JSON].map((f) => fs.promises.rm(f, { force: true }))),
	catch: (cause) => new FileSystemError({ op: 'remove', path: BASELINE_FILE, cause })
});

// ---------- to an environment ----------

const networkOf = ({ network: n }: Baseline): NetworkConfig => ({
	mode: n.access === 'on' ? 'open' : n.allow.length || n.modelApi || n.packages ? 'limited' : 'none',
	allowedDomains: [...n.allow],
	deniedDomains: [...n.block],
	packageManagers: n.packages,
	harnessDefaults: n.modelApi,
	allowLocalBinding: n.localPorts
});

export function startFrom(b: Baseline): BaselineStart {
	const { access: project, elsewhere, paths } = b.files;
	const lists = toLists(paths, project, elsewhere);
	const named = new Set(paths.map((r) => placeOf(r.path)));
	return {
		...(b.name ? { name: b.name } : {}),
		filesystem: {
			project,
			reads: elsewhere === 'read' ? 'open' : 'listed',
			...lists,
			// With everything readable, the usual places for logins are hidden like in any other new environment.
			denyRead: [...lists.denyRead, ...(elsewhere === 'read' ? RECOMMENDED_DENY_READ.filter((p) => !named.has(placeOf(p))) : [])]
		},
		network: networkOf(b),
		credentials: b.credentials.keys.flatMap((k) => (k.access === 'none' ? [] : [{ name: k.name, mode: k.access === 'full' ? ('direct' as const) : ('masked' as const), injectHosts: [...k.hosts] }])),
		keys: b.credentials.access
	};
}

/** What a new environment starts from. Null when there is no baseline. */
export const newEnvironmentStart = readBaseline.pipe(
	Effect.map(({ baseline, error }): BaselineStart | null => (baseline ? startFrom(baseline) : error ? { ...startFrom(LOCKED_DOWN), error } : null))
);

// ---------- from an environment ----------

interface Effective {
	filesystem: Omit<FilesystemConfig, 'reads'> & { reads: 'listed' | 'open' | 'unknown' };
	network: NetworkConfig;
	credentials: Array<{ name: string; mode: 'direct' | 'masked'; injectHosts: string[] }>;
	fromFile: boolean;
}

/** The rules an environment really has: those of its policy file when one is in use. Null when that file is broken. */
function effectiveRules(env: StoredEnvironment, { report }: CompiledPolicy): Effective | null {
	const { project, reads } = report.filesystem;
	const credentials = env.credentials.filter((c) => c.name);
	if (report.policy.source === 'form') return { filesystem: { ...env.filesystem, project, reads }, network: { ...env.network }, credentials, fromFile: false };
	const file = resolvePolicyFile(env).active;
	if (!file?.validation.ok) return null;
	const rules = importSrt(file.content);
	return {
		filesystem: { ...rules.filesystem, project, reads: rules.filesystem.reads === 'listed' ? 'listed' : 'open' },
		network: { ...rules.network, packageManagers: false, harnessDefaults: env.policyFile.addAgentNeeds },
		credentials: [...credentials, ...rules.credentials.filter((c) => !credentials.some((o) => o.name === c.name))],
		fromFile: true
	};
}

/** Turn an environment into a baseline. `left` says what of it a baseline has no place for. */
export function baselineFrom(env: StoredEnvironment, compiled: CompiledPolicy): { baseline: Baseline; left: string[] } | null {
	const rules = effectiveRules(env, compiled);
	if (!rules) return null;
	const { filesystem: f, network: n } = rules;
	const workspace = workspacePath(env);
	const left: string[] = [];
	// Paths have to mean the same for somebody else: inside the project, or in their home folder.
	const paths = (list: string[]) =>
		list.flatMap((p) => {
			const at = portable(p, workspace);
			if (at.includes('*') || at === '/' || p.split('/').includes('..')) {
				left.push(`the path ${p}`);
				return [];
			}
			return path.resolve(workspace, expandHome(p)) === workspace ? [] : [at];
		});
	const hosts = (list: string[]) =>
		list.filter((h) => {
			const ok = Schema.is(Host)(h);
			if (!ok) left.push(`the website "${h}"`);
			return ok;
		});
	if (env.credentialManager !== 'sandbox' || env.credentialSource !== 'none') left.push('the credential manager');
	if (Object.keys(env.sandboxOptions).length) left.push(`settings of ${compiled.report.sandbox.label}`);
	if (f.reads === 'unknown') left.push(`what ${compiled.report.sandbox.label} does with files you did not list (written down as hidden)`);
	if (compiled.report.policy.otherKeys.length) left.push(`${compiled.report.policy.otherKeys.join(', ')} from the policy file`);
	const limited = n.mode === 'limited';
	return {
		left,
		baseline: {
			version: 1,
			name: env.name,
			files: {
				access: f.project,
				elsewhere: f.reads === 'open' ? 'read' : 'none',
				paths: fromLists({ readWrite: paths(f.readWrite), allowRead: paths(f.allowRead), denyRead: paths(f.denyRead), denyWrite: paths(f.denyWrite) }, f.project, f.reads === 'open' ? 'read' : 'none').map(({ path, access }) => ({ path, access }))
			},
			network: {
				access: n.mode === 'open' ? 'on' : 'off',
				allow: limited ? hosts(n.allowedDomains) : [],
				block: hosts(n.deniedDomains),
				modelApi: limited && n.harnessDefaults,
				packages: limited && n.packageManagers,
				localPorts: n.allowLocalBinding
			},
			// Nothing but the keys it has.
			credentials: { access: 'none', keys: rules.credentials.map((c) => ({ name: c.name, access: c.mode === 'direct' ? 'full' : 'masked', hosts: c.mode === 'masked' ? hosts(c.injectHosts) : [] })) }
		}
	};
}

// ---------- comparing ----------

const KEY_LEVELS: KeyAccess[] = ['none', 'masked', 'full'];
const PROJECT_TEXT: Record<FileAccess, string> = { none: 'not shared', read: 'read only', 'read-write': 'read and write' };
const KEY_TEXT: Record<KeyAccess, string> = { none: 'not given', masked: 'masked', full: 'the real value' };

/**
 * Where an environment gives the agent more than the baseline (`looser`) or less (`stricter`).
 * More is not wrong: a locked down baseline is where you start, and every environment adds what
 * it needs. This shows what was added.
 */
export function compareWithBaseline(env: StoredEnvironment, compiled: CompiledPolicy, b: Baseline): Difference[] {
	const rules = effectiveRules(env, compiled);
	if (!rules) return [{ id: 'base:policy', kind: 'note', title: 'The policy file is not valid, so it cannot be compared', choices: [] }];
	const { filesystem: f, network: n } = rules;
	const { report } = compiled;
	const out: Difference[] = [];
	/** A choice changes the form. Rules from a policy file are changed in that file. */
	const choice = (label: string, effect: DifferenceChoice['effect'], patch: EnvironmentPatch): DifferenceChoice[] => (rules.fromFile ? [] : [{ label, effect, patch }]);
	const add = (kind: 'looser' | 'stricter' | 'note', id: string, title: string, rest: Partial<Difference> = {}) => out.push({ id: `base:${id}`, kind, title, choices: [], ...rest });

	// ---- files ----
	const workspace = canonicalPath(workspacePath(env));
	const real = (p: string) => canonicalPath(path.resolve(workspacePath(env), expandHome(p)));
	const [mine, base] = [FILE_LEVELS.indexOf(f.project), FILE_LEVELS.indexOf(b.files.access)];
	if (mine !== base)
		add(mine > base ? 'looser' : 'stricter', 'project', 'The project folder', {
			before: PROJECT_TEXT[b.files.access],
			after: PROJECT_TEXT[f.project],
			choices: choice('Use the baseline', mine > base ? 'stricter' : 'looser', { filesystem: { project: b.files.access } })
		});

	if (f.reads === 'unknown') {
		if (b.files.elsewhere === 'none') add('note', 'reads', `${report.sandbox.label} does not say whether it hides files you did not list`);
	} else if ((f.reads === 'open') !== (b.files.elsewhere === 'read')) {
		const more = f.reads === 'open';
		add(more ? 'looser' : 'stricter', 'reads', 'Files you did not list', {
			before: more ? 'hidden' : 'readable',
			after: more ? 'readable' : 'hidden',
			choices: more ? choice('Hide them', 'stricter', { filesystem: { reads: 'listed' } }) : []
		});
	}

	// Both sides as a tree. The project folder has a level of its own, reported above.
	const top = (access: FileAccess) => ({ value: '', path: workspace, access });
	const theirs = [top(b.files.access), ...b.files.paths.map((r) => ({ value: r.path, path: real(r.path), access: r.access }))];
	const ours = [top(f.project), ...fromLists(f, f.project, f.reads === 'listed' ? 'none' : 'read', real).map((r) => ({ value: r.path, path: r.at, access: r.access }))];
	const theirLevel = (p: string): FileAccess => ruleFor(theirs, p)?.access ?? b.files.elsewhere;
	const ourLevel = (p: string): FileAccess => ruleFor(ours, p)?.access ?? (f.reads === 'listed' ? 'none' : 'read');
	/** Rules of `list` where the two differ, except one the other side has for the very same path. */
	const where = (list: typeof ours, test: (r: (typeof ours)[number]) => boolean) => list.filter((r) => r.path !== workspace && test(r)).map((r) => r.value);
	const said = (p: string, access: FileAccess) => ours.some((r) => r.path === p && r.access === access);
	const drop = (list: string[], gone: string[]) => list.filter((v) => !gone.includes(v));

	// What a sandbox shares by itself.
	const always = report.filesystem.readWrite.filter((e) => e.source === 'runtime' && e.value !== compiled.env.TMPDIR && theirLevel(real(e.value)) !== 'read-write').map((e) => e.value);
	if (always.length) add('looser', `always:${always.join()}`, `${report.sandbox.label} always lets the agent write more folders`, { after: always.join(', ') });

	const extraWrites = where(ours, (r) => r.access === 'read-write' && theirLevel(r.path) !== 'read-write');
	if (extraWrites.length)
		add('looser', `write:${extraWrites.join()}`, 'More folders the agent can write', { after: extraWrites.join(', '), choices: choice('Do not share them', 'stricter', { filesystem: { readWrite: drop(f.readWrite, extraWrites) } }) });
	const extraReads = where(ours, (r) => r.access === 'read' && f.allowRead.includes(r.value) && theirLevel(r.path) === 'none');
	if (extraReads.length)
		add('looser', `read:${extraReads.join()}`, 'More paths the agent can read', { after: extraReads.join(', '), choices: choice('Do not share them', 'stricter', { filesystem: { allowRead: drop(f.allowRead, extraReads) } }) });

	const shown = where(theirs, (r) => r.access === 'none' && ourLevel(r.path) !== 'none' && !said(r.path, 'read-write') && !(said(r.path, 'read') && extraReads.some((v) => real(v) === r.path)));
	if (shown.length)
		add('looser', `hide:${shown.join()}`, 'Not hidden', { before: 'hidden', after: `${shown.join(', ')} can be read`, choices: choice(shown.length === 1 ? 'Hide it' : 'Hide them', 'stricter', { filesystem: { denyRead: [...f.denyRead, ...shown] } }) });

	const unprotected = where(theirs, (r) => r.access === 'read' && ourLevel(r.path) === 'read-write' && !said(r.path, 'read-write'));
	if (unprotected.length)
		add('looser', `protect:${unprotected.join()}`, 'Not protected', {
			before: 'read-only',
			after: `${unprotected.join(', ')} can be changed`,
			choices: choice(unprotected.length === 1 ? 'Protect it' : 'Protect them', 'stricter', { filesystem: { denyWrite: [...f.denyWrite, ...unprotected] } })
		});

	const missing = [
		...where(theirs, (r) => r.access === 'read-write' && ourLevel(r.path) !== 'read-write').map((p) => `writing ${p}`),
		...where(theirs, (r) => r.access === 'read' && ourLevel(r.path) === 'none').map((p) => `reading ${p}`)
	];
	if (missing.length) add('stricter', `paths:${missing.join()}`, 'Paths the baseline shares', { after: `no ${missing.join(', ')}` });

	// ---- network ----
	if (n.mode === 'open' && b.network.access === 'off')
		add('looser', 'network', 'The network', { before: b.network.allow.length || b.network.modelApi || b.network.packages ? 'only the listed websites' : 'off', after: 'any website', choices: choice('Use the baseline', 'stricter', { network: networkOf(b) }) });
	if (n.mode !== 'open' && b.network.access === 'on') add('stricter', 'network', 'The network', { before: 'any website', after: n.mode === 'none' ? 'off' : 'only the listed websites' });
	if (n.mode === 'limited' && b.network.access === 'off') {
		const may = [...b.network.allow, ...(b.network.packages ? PACKAGE_MANAGER_DOMAINS : [])];
		const extra = report.network.allowed.filter((e) => !(b.network.modelApi && e.source === 'agent') && !may.some((m) => covers(m, e.value)));
		const of = (source: 'agent' | 'packages') => extra.filter((e) => e.source === source).map((e) => e.value);
		const model = of('agent');
		if (model.length) add('looser', 'model', 'The agent can reach its model', { after: model.join(', '), choices: choice('Do not allow it', 'stricter', { network: { harnessDefaults: false } }) });
		const packages = of('packages');
		if (packages.length) add('looser', 'packages', 'The agent can install packages', { after: `${packages.length} websites`, choices: choice('Do not allow it', 'stricter', { network: { packageManagers: false } }) });
		const others = extra.filter((e) => e.source !== 'agent' && e.source !== 'packages').map((e) => e.value);
		if (others.length) add('looser', `sites:${others.join()}`, 'More websites', { after: others.join(', '), choices: choice('Do not allow them', 'stricter', { network: { allowedDomains: drop(n.allowedDomains, others) } }) });
	}
	if (n.mode !== 'open' && b.network.access === 'off') {
		const reach = report.network.allowed.map((e) => e.value);
		const less = [
			...b.network.allow.filter((d) => !reach.some((r) => covers(r, d))),
			...(b.network.modelApi && !(n.mode === 'limited' && n.harnessDefaults) ? ["the agent's model"] : []),
			...(b.network.packages && !(n.mode === 'limited' && (n.packageManagers || PACKAGE_MANAGER_DOMAINS.every((d) => reach.some((r) => covers(r, d))))) ? ['package registries'] : [])
		];
		if (less.length) add('stricter', `less:${less.join()}`, 'Websites the baseline allows', { after: `no ${less.join(', ')}` });
	}
	const unblocked = b.network.block.filter((d) => {
		if (n.mode === 'none' || n.deniedDomains.some((x) => covers(x, d))) return false;
		return n.mode === 'open' || report.network.allowed.some((e) => covers(e.value, d) || covers(d, e.value));
	});
	if (unblocked.length)
		add('looser', `block:${unblocked.join()}`, 'Not blocked', { before: 'blocked', after: unblocked.join(', '), choices: choice(unblocked.length === 1 ? 'Block it' : 'Block them', 'stricter', { network: { deniedDomains: [...n.deniedDomains, ...unblocked] } }) });
	if (n.allowLocalBinding && !b.network.localPorts) add('looser', 'ports', 'The agent can open local ports', { choices: choice('Turn local ports off', 'stricter', { network: { allowLocalBinding: false } }) });

	// ---- credentials ----
	for (const c of rules.credentials) {
		const rule = b.credentials.keys.find((k) => k.name === c.name);
		const level = rule?.access ?? b.credentials.access;
		const has: KeyAccess = c.mode === 'direct' ? 'full' : 'masked';
		// Always from the form, also with a policy file.
		const own = env.credentials.some((o) => o.name === c.name);
		if (KEY_LEVELS.indexOf(has) > KEY_LEVELS.indexOf(level))
			add('looser', `key:${c.name}`, `The agent gets ${c.name}`, {
				before: KEY_TEXT[level],
				after: KEY_TEXT[has],
				choices: !own ? [] : level === 'none' ? [{ label: `Remove ${c.name}`, effect: 'stricter', patch: { dropKeys: [c.name] } }] : [{ label: 'Mask it', effect: 'stricter', patch: { keyModes: { [c.name]: 'masked' } } }]
			});
		if (has === 'masked' && level === 'masked' && rule?.hosts.length) {
			const more = c.injectHosts.length ? c.injectHosts.filter((h) => !rule.hosts.some((r) => covers(r, h))) : ['every allowed website'];
			if (more.length) add('looser', `hosts:${c.name}:${more.join()}`, `${c.name} may be sent to more websites`, { before: rule.hosts.join(', '), after: more.join(', ') });
		}
	}
	const logins = report.filesystem.readWrite.filter((e) => e.source === 'agent' && e.value !== compiled.workDir).map((e) => e.value);
	if (logins.length && b.credentials.access !== 'full')
		add('note', 'login', 'The agent has its own folder, and any login saved there', { after: `${logins.join(', ')}. It needs these to run, so no baseline takes them away` });
	const unset = b.credentials.keys.filter((k) => k.access !== 'none' && !rules.credentials.some((c) => c.name === k.name)).map((k) => k.name);
	if (unset.length) add('stricter', `unset:${unset.join()}`, 'Keys the baseline has', { after: `no ${unset.join(', ')}` });

	const order = { looser: 0, note: 1, stricter: 2, blocked: 0 };
	return out.sort((x, y) => order[x.kind] - order[y.kind]);
}

/**
 * Which sandboxes can enforce the baseline exactly as it is, plugins included: they accept the
 * rules, and give the agent nothing on top. Tried on an empty project that has the paths the
 * baseline names, so a missing file is not held against a sandbox.
 */
export function sandboxesFor(b: Baseline): SandboxFit[] {
	const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-baseline-')));
	const dir = path.join(top, 'project');
	const outside = path.join(top, 'elsewhere');
	const holds = (p: string, o: string) => o !== p && isInside(placeOf(o), placeOf(p));
	/** Folders outside the project that are not on this machine get a stand-in, with everything in them. */
	const outer = b.files.paths.filter((r) => /^[~/]/.test(r.path) && !b.files.paths.some((o) => holds(o.path, r.path)));
	const moved = outer.filter((r) => !isInside(os.homedir(), expandHome(r.path)) && [r, ...b.files.paths.filter((o) => holds(r.path, o.path))].some((o) => !fs.existsSync(expandHome(o.path))));
	const paths = b.files.paths.map((r) => (moved.some((m) => m === r || holds(m.path, r.path)) ? { ...r, path: path.join(outside, expandHome(r.path)) } : r));
	const { filesystem, network, credentials } = startFrom({ ...b, files: { ...b.files, paths } });
	const named = (text = '') => text.split(outside + os.homedir()).join('~').split(outside).join('').split(dir).join('the project');
	try {
		fs.mkdirSync(dir);
		for (const { path: p, access } of paths) {
			if (/^[~/]/.test(p) && !p.startsWith(outside)) continue;
			const at = path.resolve(dir, p);
			if (fs.existsSync(at)) continue;
			// Writable paths are folders, and so is what has other paths in it. The rest are more often files.
			if (access === 'read-write' || paths.some((o) => holds(p, o.path)) || outer.some((o) => at.endsWith(expandHome(o.path)))) fs.mkdirSync(at, { recursive: true });
			else {
				fs.mkdirSync(path.dirname(at), { recursive: true });
				fs.writeFileSync(at, '');
			}
		}
		const env: StoredEnvironment = {
			id: 'baseline',
			name: 'Baseline',
			workspace: dir,
			harness: 'claude-code',
			model: 'default',
			sandbox: 'auto',
			sandboxOptions: {},
			approval: 'auto',
			filesystem,
			network,
			policyFile: { ...DEFAULT_POLICY_FILE, mode: 'off' },
			credentialManager: 'sandbox',
			credentialManagerOptions: {},
			credentialSource: 'none',
			credentialSourceOptions: {},
			credentials,
			createdAt: '',
			updatedAt: ''
		};
		// A key only counts when it has a value.
		const secrets = Object.fromEntries(credentials.map((c) => [c.name, 'placeholder']));
		return sandboxFit(env, secrets).map((fit) => {
			if (!fit.ok) return { ...fit, reason: named(fit.reason) };
			const compiled = compilePolicy({ ...env, sandbox: fit.id }, secrets, { id: fit.id, label: fit.label, reason: '', unavailable: null });
			const more = compareWithBaseline(env, compiled, { ...b, files: { ...b.files, paths } }).find((d) => d.kind === 'looser' || d.id === 'base:reads');
			// It starts, but leaves out something the baseline gives.
			const lost = compiled.plan.dropped?.find((v) => paths.some((r) => r.path === v));
			if (lost && !more) return { ...fit, ok: false, reason: named(compiled.report.warnings.find((w) => w.startsWith(lost)) ?? `${lost} is not shared`) };
			return more ? { ...fit, ok: false, reason: named([more.title, more.after].filter(Boolean).join(': ')) } : fit;
		});
	} finally {
		fs.rmSync(top, { recursive: true, force: true });
	}
}
