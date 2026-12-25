// Turns an environment into (a) a plan for its sandbox and (b) a plain-language access report.
// Both come from the same function so the UI can never drift from what is enforced.
//
// This file knows Serebro's rules. Everything about one particular sandbox is in its adapter
// (sandboxes/), which gets the rules as a `SandboxSpec` and answers with a `SandboxPlan`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Effect } from 'effect';
import type { AccessEntry, AccessReport, SandboxBackendId } from '#lib/types.ts';
import { DATA_DIR } from './config.ts';
import { FileSystemError, SandboxBlocked } from './errors.ts';
import { approvalFor, getHarness, which } from './harnesses.ts';
import type { SandboxPlan, SandboxSpec } from './plugins/api.ts';
import { getSandbox, resolveBackend, type ResolvedBackend } from './sandbox-backends.ts';
import { proxyHostPort } from './sandboxes/nono-profile.ts';
import { asList, entryPath, POLICY_FILE_NOTE } from './sandboxes/srt.ts';
import type { StoredEnvironment } from './schemas.ts';
import { Store } from './store.ts';
import { expandHome, hashText, policyCandidates, resolvePolicyFile, workspacePath } from './policy-file.ts';

/** Folders that hold credentials on most machines. Pre-filled into new environments. */
export const RECOMMENDED_DENY_READ = [
	'~/.ssh',
	'~/.aws',
	'~/.gnupg',
	'~/.config/gcloud',
	'~/.azure',
	'~/.kube',
	'~/.docker',
	'~/.netrc',
	'~/.git-credentials',
	'~/.config/gh'
];

/** Files that usually hold keys inside a project. Pre-filled into new environments. */
export const RECOMMENDED_DENY_WRITE = ['.env', '.env.local'];

export const PACKAGE_MANAGER_DOMAINS = [
	'registry.npmjs.org',
	'registry.yarnpkg.com',
	'pypi.org',
	'files.pythonhosted.org',
	'crates.io',
	'index.crates.io',
	'static.crates.io',
	'proxy.golang.org',
	'sum.golang.org',
	'github.com',
	'codeload.github.com',
	'objects.githubusercontent.com',
	'raw.githubusercontent.com'
];

export interface CompiledPolicy {
	backend: SandboxBackendId;
	plan: SandboxPlan;
	report: AccessReport;
	/** Variables for every sandboxed command (includes secret values; server only). */
	env: Record<string, string>;
	/** Those that hold secrets, by name. */
	secretNames: string[];
	/** Folders on this machine to create before a run. */
	createDirs: string[];
}

function uniq(entries: AccessEntry[]): AccessEntry[] {
	const seen = new Set<string>();
	return entries.filter((e) => {
		const k = e.value.trim();
		if (!k || seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}

/** Private temp folder per environment, under the user's home (not a guessable shared /tmp path). */
export function tmpDirFor(envId: string) {
	return path.join(os.homedir(), '.cache', 'serebro', 'tmp', envId);
}

/** The policy files Serebro may read. The agent can never create or change them. */
function protectedPolicyFiles(env: StoredEnvironment): AccessEntry[] {
	return policyCandidates(env).map((c) => ({
		value: c.path,
		source: 'runtime',
		note: `${POLICY_FILE_NOTE} (${c.source}) — the agent cannot change its own rules`
	}));
}

const realpath = (p: string) => {
	try {
		return fs.realpathSync(p);
	} catch {
		return null;
	}
};

/**
 * The real location of a path that may not exist yet: follow symlinks in the part that
 * exists, then add the rest back. Rules and grants are compared in this form, so a
 * symlinked workspace and a rule written against its target are seen as the same place.
 */
export function canonicalPath(p: string): string {
	const abs = path.resolve(p);
	const rest: string[] = [];
	let cur = abs;
	for (;;) {
		const real = realpath(cur);
		if (real) return rest.length ? path.join(real, ...rest.reverse()) : real;
		const parent = path.dirname(cur);
		if (parent === cur) return abs;
		rest.push(path.basename(cur));
		cur = parent;
	}
}

const statKind: SandboxSpec['stat'] = (p) => {
	const st = fs.statSync(p, { throwIfNoEntry: false });
	return !st ? null : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other';
};

/** A name for the environment that every sandbox accepts. */
export const sandboxName = (envId: string) => `serebro-${envId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

/** Folder with an environment's generated files. The store creates it. */
export const generatedDir = (envId: string) => path.join(DATA_DIR, 'sandboxes', envId);

export const ENV_FILE = 'env.sh';

/**
 * Pure: the same environment and secrets always give the same plan and report.
 * (It does look at the disk to find policy files, installed programs and missing paths.)
 */
export function compilePolicy(
	env: StoredEnvironment,
	secrets: Record<string, string>,
	backend: ResolvedBackend = resolveBackend(env.sandbox ?? 'auto'),
	platform: NodeJS.Platform = os.platform()
): CompiledPolicy {
	const harness = getHarness(env.harness);
	const sandbox = getSandbox(backend.id);
	const warnings: string[] = [];
	const blocks: string[] = [];
	const workspace = workspacePath(env);
	const usesHostHome = sandbox.capabilities.home.support !== 'no';
	// Only a sandbox around a normal program sees this machine's temp folders.
	const tmpDir = sandbox.kind === 'process' ? tmpDirFor(env.id) : null;
	if (backend.unavailable) blocks.push(backend.unavailable);
	if (backend.limited) warnings.push(backend.limited);

	// ---- policy file ----
	const file = sandbox.policyFiles ? resolvePolicyFile(env).active : null;
	if (file && !file.validation.ok) {
		blocks.push(`Policy file ${file.path} is invalid, so the sandbox will not start:\n${file.validation.errors.join('\n')}`);
	}
	if (!sandbox.policyFiles && (env.policyFile?.mode ?? 'auto') !== 'off') {
		// Refusing (rather than ignoring the file) keeps two promises: rules are never silently
		// replaced, and a file the agent plants in the workspace can never become the policy if
		// this environment later runs on sandbox-runtime.
		blocks.push(
			`Policy files are sandbox-runtime files and ${sandbox.label} cannot use them. Set "Policy file" to Off to run this environment with ${sandbox.label}.`
		);
	}
	const fileConfig: Record<string, any> = file?.validation.config ?? {};
	const addAgent = file ? env.policyFile?.addAgentNeeds !== false : true;

	// Agent and Serebro additions, the same with and without a file.
	const agentWrites =
		addAgent && usesHostHome
			? harness.writePaths.map((v): AccessEntry => ({ value: v, source: 'agent', note: `${harness.label} config and session files` }))
			: [];
	const runtimeWrites: AccessEntry[] = tmpDir ? [{ value: tmpDir, source: 'runtime', note: 'Private temp folder (TMPDIR)' }] : [];
	const runtimeDenyRead: AccessEntry[] = [{ value: DATA_DIR, source: 'runtime', note: 'Serebro data folder (holds your stored keys)' }];
	const runtimeDenyWrite: AccessEntry[] = [
		{ value: DATA_DIR, source: 'runtime', note: 'Serebro data folder' },
		// A sandbox that never reads policy files has nothing to protect.
		...(sandbox.policyFiles ? protectedPolicyFiles(env) : [])
	];
	const mode = file ? 'limited' : (env.network.mode ?? 'limited');
	const agentDomains =
		mode === 'limited' && (file ? addAgent : env.network.harnessDefaults)
			? harness.domains.map((v): AccessEntry => ({ value: v, source: 'agent', note: `${harness.label} model API` }))
			: [];

	// ---- filesystem + network: from the file, or from the form ----
	let readWrite: AccessEntry[], denyRead: AccessEntry[], allowRead: AccessEntry[], denyWrite: AccessEntry[];
	let allowed: AccessEntry[], denied: AccessEntry[], localBinding: boolean;
	if (file) {
		const fsIn = fileConfig.filesystem ?? {};
		const netIn = fileConfig.network ?? {};
		const fromList = (v: unknown) => asList(v).map((e): AccessEntry => ({ value: entryPath(e), source: 'file' }));
		readWrite = uniq([...fromList(fsIn.allowWrite), ...agentWrites, ...runtimeWrites]);
		denyRead = uniq([...fromList(fsIn.denyRead), ...runtimeDenyRead]);
		allowRead = uniq(fromList(fsIn.allowRead));
		denyWrite = uniq([...fromList(fsIn.denyWrite), ...runtimeDenyWrite]);
		allowed = uniq([...fromList(netIn.allowedDomains), ...agentDomains]);
		denied = uniq(fromList(netIn.deniedDomains));
		localBinding = !!netIn.allowLocalBinding;
		const writable = asList(fsIn.allowWrite).map((e) => path.resolve(workspace, expandHome(entryPath(e))));
		if (!writable.some((w) => workspace === w || workspace.startsWith(w + path.sep)))
			warnings.push('The policy file does not make the workspace writable (add "." to filesystem.allowWrite). The agent will not be able to edit files.');
	} else {
		const mine = (list: string[], defaults: string[] = []) => list.map((v): AccessEntry => ({ value: v, source: defaults.includes(v) ? 'default' : 'you' }));
		readWrite = uniq([{ value: workspace, source: 'workspace', note: 'Project folder' }, ...mine(env.filesystem.readWrite), ...agentWrites, ...runtimeWrites]);
		denyRead = uniq([...mine(env.filesystem.denyRead, RECOMMENDED_DENY_READ), ...runtimeDenyRead]);
		allowRead = uniq(mine(env.filesystem.allowRead));
		denyWrite = uniq([...mine(env.filesystem.denyWrite, RECOMMENDED_DENY_WRITE), ...runtimeDenyWrite]);
		allowed =
			mode === 'limited'
				? uniq([
						...mine(env.network.allowedDomains),
						...agentDomains,
						...(env.network.packageManagers ? PACKAGE_MANAGER_DOMAINS.map((v): AccessEntry => ({ value: v, source: 'packages' })) : [])
					])
				: [];
		denied = mode === 'none' ? [] : uniq(mine(env.network.deniedDomains));
		localBinding = env.network.allowLocalBinding;
	}
	if (env.harness === 'opencode' && sandbox.chat) localBinding = true;

	// ---- credentials (always from Serebro: keys do not belong in a policy file) ----
	const plainEnv: Record<string, string> = { ...harness.env, ...(tmpDir ? { TMPDIR: tmpDir, TMP: tmpDir, TEMP: tmpDir } : {}) };
	const childEnv: Record<string, string> = { ...plainEnv };
	const direct: AccessEntry[] = [];
	const masked: AccessEntry[] = [];
	const missing: AccessEntry[] = [];
	const maskedSpec: SandboxSpec['credentials']['masked'] = [];
	for (const c of env.credentials) {
		const value = secrets[c.name];
		if (!value) {
			missing.push({ value: c.name, source: 'you', note: 'No value saved' });
			continue;
		}
		childEnv[c.name] = value;
		if (c.mode === 'masked') {
			const hosts = c.injectHosts.filter(Boolean);
			masked.push({
				value: c.name,
				source: 'you',
				note: `Agent sees a placeholder. Real value sent only to ${hosts.length ? hosts.join(', ') : 'allowed domains'}`
			});
			maskedSpec.push({ name: c.name, hosts });
			for (const h of hosts) {
				if (mode === 'limited' && !allowed.some((a) => a.value === h)) warnings.push(`${c.name} is injected for ${h}, but ${h} is not an allowed domain.`);
			}
		} else {
			direct.push({ value: c.name, source: 'you', note: 'Agent can read the real value' });
		}
	}
	for (const name of harness.credentialEnv) {
		if (!env.credentials.some((c) => c.name === name)) {
			missing.push({
				value: name,
				source: 'agent',
				note: usesHostHome ? `${harness.label} needs this, or a login on this machine` : `${harness.label} needs this, or a login inside the sandbox`
			});
		}
	}
	for (const v of asList(fileConfig.credentials?.envVars) as unknown as Array<{ name: string }>)
		masked.push({ value: v.name, source: 'file', note: 'Masked by the policy file' });

	// ---- warnings ----
	if (!fs.existsSync(workspace)) warnings.push(`Workspace folder does not exist: ${workspace}`);
	if (workspace === os.homedir() || workspace === path.parse(workspace).root)
		warnings.push(`The workspace is ${workspace}, so the agent can write almost everywhere. Pick a project folder instead.`);
	if (sandbox.kind === 'process' && !which(harness.binary))
		warnings.push(`${harness.label} is not installed (\`${harness.binary}\` not on PATH). Install: ${harness.installHint}`);
	if (mode === 'none') warnings.push(`The network is off, so ${harness.label} cannot reach its model. This only works with a model that runs inside the sandbox.`);
	else if (mode === 'limited' && !agentDomains.length && harness.domains.length && !harness.domains.every((d) => allowed.some((a) => a.value === d)))
		warnings.push(`Agent API domains are off. ${harness.label} cannot reach ${harness.domains.join(', ')} unless you add them.`);

	// ---- the sandbox's own settings ----
	const model = env.model && env.model !== 'default' ? env.model : undefined;
	const approval = approvalFor(harness, env.approval ?? 'auto');
	if (approval !== (env.approval ?? 'auto'))
		warnings.push(`${harness.label} has no such approval setting. From a terminal it will ${{ ask: 'ask before it acts', edits: 'edit freely and ask before running commands', auto: 'never ask' }[approval]}.`);
	Object.assign(plainEnv, harness.launchEnv?.({ model, approval }));
	const absolute = (p: string) => path.resolve(workspace, expandHome(p));
	const spec: SandboxSpec = {
		name: sandboxName(env.id),
		platform,
		workspace,
		home: os.homedir(),
		tmpDir: tmpDir ?? os.tmpdir(),
		dir: generatedDir(env.id),
		envFile: path.join(generatedDir(env.id), ENV_FILE),
		files: { readWrite, denyRead, allowRead, denyWrite },
		network: { mode, allowed: allowed.map((e) => e.value), denied: denied.map((e) => e.value), localPorts: localBinding },
		credentials: { direct: direct.map((e) => e.value), masked: maskedSpec },
		env: plainEnv,
		harness,
		argv: [harness.binary, ...harness.args({ model, approval })],
		options: Object.fromEntries((sandbox.options ?? []).map((o) => [o.id, env.sandboxOptions?.[o.id] || o.default])),
		...(file ? { policyFile: fileConfig } : {}),
		upstreamProxy: proxyHostPort(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy),
		resolve: (p) => canonicalPath(absolute(p)),
		locate: (p) => path.join(canonicalPath(path.dirname(absolute(p))), path.basename(absolute(p))),
		stat: statKind,
		which
	};
	let plan: SandboxPlan;
	try {
		plan = sandbox.compile(spec);
	} catch (e) {
		// A plugin's mistake must not take a page down, and must never let the environment start.
		plan = { settings: null, files: [], unenforceable: [], blocks: [`The ${sandbox.label} adapter failed: ${e instanceof Error ? e.message : String(e)}`], filesNote: '', launch: { run: 'false' } };
	}
	if (plan.blocks) blocks.push(...plan.blocks);
	if (plan.warnings) warnings.push(...plan.warnings);
	if (plan.unenforceable.length) {
		const one = plan.unenforceable.length === 1;
		const aboutData = plan.unenforceable.some((u) => u.includes(DATA_DIR));
		blocks.push(
			`${sandbox.label} cannot enforce ${one ? 'this rule' : 'these rules'}, so the sandbox will not start:\n${plan.unenforceable.join('\n')}\nChange the ${one ? 'rule' : 'rules'}, or pick another sandbox.${aboutData ? ' A rule about the Serebro data folder cannot be removed: move that folder with SEREBRO_DATA_DIR, or pick another workspace.' : ''}`
		);
	}
	const kept = (list: AccessEntry[]) => (plan.dropped?.length ? list.filter((e) => !plan.dropped!.includes(e.value)) : list);
	const blocked = blocks.length ? blocks.join('\n\n') : null;
	const { network: _n, filesystem: _f, credentials: _c, ...otherFileKeys } = fileConfig;

	const report: AccessReport = {
		sandbox: {
			id: backend.id,
			label: backend.label,
			reason: backend.reason,
			kind: sandbox.kind,
			usesHostHome,
			settingsLabel: sandbox.settingsLabel,
			chat: !!sandbox.chat && !!plan.exec,
			canProbe: !!plan.exec
		},
		filesystem: {
			readWrite: uniq([...kept(readWrite), ...(plan.readWrite ?? [])]),
			readOnly: uniq(plan.readOnly ?? []),
			readOnlyNote: plan.filesNote,
			denyRead,
			allowRead: kept(allowRead),
			denyWrite: uniq([...kept(denyWrite), ...(plan.denyWrite ?? [])])
		},
		network: {
			mode,
			allowed,
			denied,
			localBinding,
			note: plan.networkNote ?? (mode === 'limited' ? 'All other network destinations are blocked.' : '')
		},
		credentials: { direct, masked, missing },
		policy: file ? { source: file.source, path: file.path, otherKeys: Object.keys(otherFileKeys) } : { source: 'form', otherKeys: [] },
		hash: hashText(backend.id + JSON.stringify([plan.settings, plan.exec, plan.launch]) + (blocked ?? '')),
		blocked,
		rawSettings: plan.settings,
		warnings
	};
	return {
		backend: backend.id,
		plan,
		report,
		env: { ...plainEnv, ...childEnv },
		secretNames: [...direct, ...masked.filter((m) => m.source !== 'file')].map((e) => e.value),
		createDirs: [...(tmpDir ? [tmpDir] : []), ...(plan.createDirs ?? [])]
	};
}

/** Policy files are sandbox-runtime files, so a starter is always written in srt's terms. */
const SRT_FOR_STARTER: ResolvedBackend = { id: 'srt', label: 'sandbox-runtime (srt)', reason: '', unavailable: null };

/**
 * A policy file built from the environment form, as a starting point. Serebro's own
 * additions (temp folder, data folder, agent paths) are left out: they are added at run time.
 */
export function starterPolicy(env: StoredEnvironment): string {
	const formEnv: StoredEnvironment = { ...env, policyFile: { ...env.policyFile, mode: 'off' } };
	const { report } = compilePolicy(formEnv, {}, SRT_FOR_STARTER);
	const pick = (list: AccessEntry[], drop: AccessEntry['source'][] = ['runtime']) =>
		list.filter((e) => !drop.includes(e.source)).map((e) => (e.source === 'workspace' ? '.' : e.value));
	const config = {
		filesystem: {
			allowWrite: pick(report.filesystem.readWrite),
			denyRead: pick(report.filesystem.denyRead),
			allowRead: pick(report.filesystem.allowRead),
			denyWrite: pick(report.filesystem.denyWrite)
		},
		network: {
			allowedDomains: pick(report.network.allowed, ['runtime']),
			deniedDomains: pick(report.network.denied),
			allowLocalBinding: env.network.allowLocalBinding
		}
	};
	return JSON.stringify(config, null, 2) + '\n';
}

/**
 * Add the sandbox's own verdict to a compiled policy. Serebro's checks come first; when they
 * pass, a sandbox that can be asked is asked to start with these settings (its protected
 * folders, kernel support and so on are things only it knows). A refusal blocks the environment.
 */
export const checkWithSandbox = Effect.fn('checkWithSandbox')(function* (compiled: CompiledPolicy) {
	const { preflight } = getSandbox(compiled.backend);
	if (!preflight || compiled.report.blocked) return compiled;
	const refused = yield* Effect.promise(() => preflight(compiled.plan).catch((e) => `The check failed: ${e instanceof Error ? e.message : String(e)}`));
	return refused ? withRefusal(compiled, refused) : compiled;
});

/** Pure: the compiled policy, blocked with the sandbox's own reason. */
export function withRefusal(compiled: CompiledPolicy, refused: string): CompiledPolicy {
	const blocked = `${compiled.report.sandbox.label} refuses this environment, so the sandbox will not start:\n${refused}`;
	return { ...compiled, report: { ...compiled.report, blocked, hash: hashText(compiled.report.hash + blocked) } };
}

/** Compile an environment's policy, including the sandbox's own check. */
export const compileChecked = (env: StoredEnvironment, secrets: Record<string, string>) => checkWithSandbox(compilePolicy(env, secrets));

/** Load the environment's secrets and compile its policy. */
export const compileFor = (env: StoredEnvironment) =>
	Effect.gen(function* () {
		const store = yield* Store;
		return yield* compileChecked(env, yield* store.getSecrets(env.id));
	});

/**
 * Compile the policy, refuse to continue if it is blocked, and write the sandbox's files.
 * Returns the compiled policy and the folder with the files.
 */
export const prepareSandbox = Effect.fn('prepareSandbox')(function* (env: StoredEnvironment) {
	const store = yield* Store;
	const compiled = yield* compileFor(env);
	if (compiled.report.blocked) return yield* new SandboxBlocked({ message: compiled.report.blocked });
	const dir = yield* store.sandboxDir(env.id);
	const step = <A>(op: 'write' | 'mkdir', at: string, run: () => Promise<A>) =>
		Effect.tryPromise({ try: run, catch: (cause) => new FileSystemError({ op, path: at, cause }) });
	for (const f of compiled.plan.files) {
		const at = path.join(dir, path.basename(f.name));
		yield* step('write', at, () => fs.promises.writeFile(at, f.content, { mode: 0o600 }));
	}
	for (const d of compiled.createDirs) yield* step('mkdir', d, () => fs.promises.mkdir(d, { recursive: true, ...(d.startsWith('/tmp/') ? {} : { mode: 0o700 }) }));
	yield* Effect.sync(() => getSandbox(compiled.backend).beforeRun?.(dir));
	return { compiled, dir };
});
