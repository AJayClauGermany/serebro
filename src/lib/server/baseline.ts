// The baseline: one small file that says how much an agent may do, whatever the agent and the
// sandbox. It is meant to be shared, so everybody starts from the same rules.
//
//   - Three areas (files, network, credentials), each with one level and a few exceptions.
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
import type { Baseline, BaselineStart, Difference, DifferenceChoice, EnvironmentPatch, FileAccess, FilesystemConfig, KeyAccess, NetworkConfig, SandboxFit } from '#lib/types.ts';
import { DATA_DIR } from './config.ts';
import { FileSystemError, InvalidInput } from './errors.ts';
import { sandboxFit } from './fit.ts';
import { canonicalPath, compilePolicy, PACKAGE_MANAGER_DOMAINS, RECOMMENDED_DENY_READ, type CompiledPolicy } from './policy.ts';
import { expandHome, resolvePolicyFile, workspacePath } from './policy-file.ts';
import { covers, isInside } from './sandboxes/mounts.ts';
import { importSrt } from './sandboxes/srt.ts';
import { DEFAULT_POLICY_FILE, invalidInput, type StoredEnvironment } from './schemas.ts';

export const BASELINE_FILE = path.join(DATA_DIR, 'baseline.json');

// ---------- the file ----------

const optional = <S extends Schema.Top>(schema: S, value: S['Encoded']) => Schema.withDecodingDefaultKey<S>(Effect.succeed(value))(schema);
const listOf = <S extends Schema.Decoder<string>>(item: S) => optional(Schema.mutable(Schema.Array(item)), []);

const FilePath = Schema.String.check(
	Schema.makeFilter((p: string) => {
		if (!p.trim() || p !== p.trim()) return 'A path cannot be empty or have spaces around it';
		if (p.split('/').includes('..')) return `"${p}" must not have .. in it`;
		return !/^~[^/]/.test(p) || `"${p}": use ~/ for the home folder`;
	})
);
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
			write: listOf(FilePath),
			read: listOf(FilePath),
			hide: listOf(FilePath),
			protect: listOf(FilePath)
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
			keys: optional(
				Schema.mutable(
					Schema.Array(
						Schema.Struct({
							name: Schema.String.check(Schema.makeFilter((n: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n) || `"${n}" is not a valid environment variable name`)),
							access: KeyLevel,
							hosts: listOf(Host)
						})
					).check(
						Schema.makeFilter((keys: ReadonlyArray<{ name: string }>) => {
							const twice = keys.find((k, i) => keys.findIndex((o) => o.name === k.name) !== i);
							return !twice || `${twice.name} is listed twice`;
						})
					)
				),
				[]
			)
		}),
		{}
	)
});

const decode = Schema.decodeUnknownEffect(BaselineSchema, { errors: 'all', onExcessProperty: 'error' });

/** Read a baseline from text. Says everything that is wrong with it. */
export const parseBaseline = (text: string): Effect.Effect<Baseline, InvalidInput> =>
	Effect.try({
		try: () => JSON.parse(text) as unknown,
		catch: (e) => new InvalidInput({ message: `This is not valid JSON: ${e instanceof Error ? e.message : String(e)}` })
	}).pipe(
		Effect.flatMap((json) =>
			decode(json).pipe(
				Effect.mapError((e) => {
					const { issues = [] } = invalidInput(e, 'Baseline');
					const said = issues.map((i) => i.replace('Expected no excess property', 'there is no such setting').replace(/^version: .*/, 'version: must be 1'));
					return new InvalidInput({ message: said.length > 1 ? `${said[0]} (and ${said.length - 1} more)` : (said[0] ?? 'The baseline is not valid'), issues: said });
				})
			)
		),
		Effect.map(({ $schema: _, ...b }): Baseline => b)
	);

/** Everything closed. What a file that says nothing means. */
export const LOCKED_DOWN: Baseline = {
	version: 1,
	files: { access: 'none', elsewhere: 'none', write: [], read: [], hide: [], protect: [] },
	network: { access: 'off', allow: [], block: [], modelApi: false, packages: false, localPorts: false },
	credentials: { access: 'none', keys: [] }
};

/** The levels are always written. Exceptions only when there are any. */
export function formatBaseline(b: Baseline): string {
	const some = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v === true || (Array.isArray(v) && v.length)));
	const { access: files, elsewhere, ...paths } = b.files;
	const { access: network, ...sites } = b.network;
	return `${JSON.stringify(
		{
			version: 1,
			...(b.name ? { name: b.name } : {}),
			files: { access: files, elsewhere, ...some(paths) },
			network: { access: network, ...some(sites) },
			credentials: {
				access: b.credentials.access,
				...(b.credentials.keys.length ? { keys: b.credentials.keys.map(({ name, access, hosts }) => ({ name, access, ...(hosts.length ? { hosts } : {}) })) } : {})
			}
		},
		null,
		2
	)}\n`;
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
	let content: string;
	try {
		content = fs.readFileSync(BASELINE_FILE, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return Effect.succeed(none);
		return Effect.succeed({ ...none, error: `It cannot be read: ${e instanceof Error ? e.message : String(e)}` });
	}
	return parseBaseline(content).pipe(
		Effect.match({
			onSuccess: (baseline) => ({ ...none, content, baseline }),
			onFailure: (e) => ({ ...none, content, error: e.issues?.join('\n') ?? e.message })
		})
	);
});

/** Check and save. A file with a mistake in it is not saved. */
export const writeBaseline = Effect.fn('writeBaseline')(function* (text: string) {
	const baseline = yield* parseBaseline(text);
	const tmp = `${BASELINE_FILE}.${randomUUID().slice(0, 8)}.tmp`;
	yield* Effect.tryPromise({
		try: async () => {
			await fs.promises.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
			await fs.promises.writeFile(tmp, text.endsWith('\n') ? text : `${text}\n`, { mode: 0o600 });
			await fs.promises.rename(tmp, BASELINE_FILE);
		},
		catch: (cause) => new FileSystemError({ op: 'write', path: BASELINE_FILE, cause })
	}).pipe(Effect.tapError(() => Effect.promise(() => fs.promises.rm(tmp, { force: true }))));
	return baseline;
});

export const removeBaseline = Effect.tryPromise({
	try: () => fs.promises.rm(BASELINE_FILE, { force: true }),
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
	const open = b.files.elsewhere === 'read';
	return {
		...(b.name ? { name: b.name } : {}),
		filesystem: {
			project: b.files.access,
			reads: open ? 'open' : 'listed',
			readWrite: [...b.files.write],
			// With everything readable, the usual places for logins are hidden like in any other new environment.
			denyRead: [...new Set([...b.files.hide, ...(open ? RECOMMENDED_DENY_READ.filter((p) => !b.files.read.includes(p) && !b.files.write.includes(p)) : [])])],
			allowRead: [...b.files.read],
			denyWrite: [...b.files.protect]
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
	const portable = (list: string[]) =>
		list.flatMap((p) => {
			if (p.split('/').includes('..')) {
				left.push(`the path ${p}`);
				return [];
			}
			const abs = path.resolve(workspace, expandHome(p));
			if (abs !== workspace && isInside(abs, workspace)) return [path.relative(workspace, abs)];
			return [isInside(abs, os.homedir()) ? path.join('~', path.relative(os.homedir(), abs)) : abs];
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
				write: portable(f.readWrite),
				read: portable(f.allowRead),
				hide: portable(f.denyRead),
				protect: portable(f.denyWrite)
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

const FILE_LEVELS: FileAccess[] = ['none', 'read', 'read-write'];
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
	const reals = (list: string[]) => list.map((value) => ({ value, path: real(value) }));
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

	const may = { write: reals(b.files.write), read: reals(b.files.read), hide: reals(b.files.hide) };
	const under = (p: string, list: Array<{ path: string }>) => list.some((x) => isInside(p, x.path));
	const mayWrite = (p: string) => under(p, may.write) || (b.files.access === 'read-write' && isInside(p, workspace));
	const mayRead = (p: string) => {
		const grants = [...may.write, ...may.read, ...(b.files.access === 'none' ? [] : [{ path: workspace }]), ...(b.files.elsewhere === 'read' ? [{ path: '/' }] : [])].filter((x) => isInside(p, x.path));
		const deepest = (list: Array<{ path: string }>) => Math.max(-1, ...list.map((x) => x.path.length));
		// The more specific rule wins, like in the sandboxes.
		return deepest(grants) > deepest(may.hide.filter((x) => isInside(p, x.path)));
	};
	const writes = reals(f.readWrite);
	const reads = reals(f.allowRead);
	const denied = reals(f.denyRead);
	const locked = reals(f.denyWrite);
	const drop = (list: string[], gone: string[]) => list.filter((v) => !gone.includes(v));

	// What a sandbox shares by itself.
	const always = report.filesystem.readWrite.filter((e) => e.source === 'runtime' && e.value !== compiled.env.TMPDIR && !mayWrite(real(e.value))).map((e) => e.value);
	if (always.length) add('looser', `always:${always.join()}`, `${report.sandbox.label} always lets the agent write more folders`, { after: always.join(', ') });

	const extraWrites = writes.filter((w) => !mayWrite(w.path)).map((w) => w.value);
	if (extraWrites.length)
		add('looser', `write:${extraWrites.join()}`, 'More folders the agent can write', { after: extraWrites.join(', '), choices: choice('Do not share them', 'stricter', { filesystem: { readWrite: drop(f.readWrite, extraWrites) } }) });
	const extraReads = reads.filter((r) => !mayRead(r.path)).map((r) => r.value);
	if (extraReads.length)
		add('looser', `read:${extraReads.join()}`, 'More paths the agent can read', { after: extraReads.join(', '), choices: choice('Do not share them', 'stricter', { filesystem: { allowRead: drop(f.allowRead, extraReads) } }) });

	const granted = [...writes, ...reads, ...(f.project === 'none' ? [] : [{ path: workspace }])];
	const shown = may.hide
		.filter(({ path: p }) => {
			const depth = (list: Array<{ path: string }>) => Math.max(-1, ...list.filter((x) => isInside(p, x.path)).map((x) => x.path.length));
			const [grant, deny] = [depth(granted), depth(denied)];
			if (deny >= 0) return grant > deny;
			return grant >= 0 || f.reads !== 'listed';
		})
		.map((h) => h.value);
	if (shown.length)
		add('looser', `hide:${shown.join()}`, 'Not hidden', { before: 'hidden', after: `${shown.join(', ')} can be read`, choices: choice(shown.length === 1 ? 'Hide it' : 'Hide them', 'stricter', { filesystem: { denyRead: [...f.denyRead, ...shown] } }) });

	const writable = [...writes, ...(f.project === 'read-write' ? [{ path: workspace }] : [])];
	const unprotected = reals(b.files.protect)
		.filter(({ path: p }) => !under(p, locked) && !under(p, denied) && writable.some((w) => isInside(p, w.path) || isInside(w.path, p)))
		.map((p) => p.value);
	if (unprotected.length)
		add('looser', `protect:${unprotected.join()}`, 'Not protected', {
			before: 'read-only',
			after: `${unprotected.join(', ')} can be changed`,
			choices: choice(unprotected.length === 1 ? 'Protect it' : 'Protect them', 'stricter', { filesystem: { denyWrite: [...f.denyWrite, ...unprotected] } })
		});

	const missing = [
		...may.write.filter((w) => !writable.some((o) => isInside(w.path, o.path))).map((w) => `writing ${w.value}`),
		...may.read.filter((r) => f.reads !== 'open' && !granted.some((o) => isInside(r.path, o.path))).map((r) => `reading ${r.value}`)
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
	const { filesystem, network, credentials } = startFrom(b);
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-baseline-')));
	try {
		for (const p of [...b.files.write, ...b.files.read, ...b.files.hide, ...b.files.protect])
			if (!/^[~/]/.test(p)) {
				const at = path.join(dir, p);
				if (fs.existsSync(at)) continue;
				// Shared paths are folders. Hidden and protected ones are more often files, and may hold one another.
				if ([...b.files.write, ...b.files.read].includes(p) || p.endsWith('/') || [...b.files.hide, ...b.files.protect, ...b.files.read, ...b.files.write].some((o) => o !== p && o.startsWith(`${p}/`))) fs.mkdirSync(at, { recursive: true });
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
			if (!fit.ok) return { ...fit, reason: fit.reason?.split(dir).join('the project') };
			const compiled = compilePolicy({ ...env, sandbox: fit.id }, secrets, { id: fit.id, label: fit.label, reason: '', unavailable: null });
			const more = compareWithBaseline(env, compiled, b).find((d) => d.kind === 'looser' || d.id === 'base:reads');
			return more ? { ...fit, ok: false, reason: [more.title, more.after].filter(Boolean).join(': ') } : fit;
		});
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}
