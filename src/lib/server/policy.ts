// Turns an environment into (a) a plan for its sandbox and (b) a plain-language access report.
// Both come from the same function so the UI can never drift from what is enforced.
//
// This file knows Serebro's rules. Everything about one particular sandbox is in its adapter
// (sandboxes/), which gets the rules as a `SandboxSpec` and answers with a `SandboxPlan`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Effect } from 'effect';
import type { AccessEntry, AccessReport, ApprovalMode, FileAccess, SandboxBackendId } from '#lib/types.ts';
import { DATA_DIR } from './config.ts';
import { lookUpScripts } from './credentials/shared.ts';
import { FileSystemError, SandboxBlocked } from './errors.ts';
import { approvalFor, getHarness, which } from './harnesses.ts';
import type { CredentialPlan, SandboxPlan, SandboxSpec } from './plugins/api.ts';
import { findCredentialManager } from './plugins/registry.ts';
import { getSandbox, resolveBackend, traitsOf, type ResolvedBackend } from './sandbox-backends.ts';
import { isInside } from './sandboxes/mounts.ts';
import { systemFolders } from './sandboxes/needs.ts';
import { proxyHostPort } from './sandboxes/nono-profile.ts';
import { asList, entryPath, POLICY_FILE_NOTE } from './sandboxes/srt.ts';
import type { StoredEnvironment } from './schemas.ts';
import { shellQuote } from './shell.ts';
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
	/** Folder the agent starts in: the project, or an empty one when the project is not shared. */
	workDir: string;
	report: AccessReport;
	/** Variables for every sandboxed command (includes secret values; server only). */
	env: Record<string, string>;
	/** Those that hold secrets, by name. */
	secretNames: string[];
	/** Folders on this machine to create before a run. */
	createDirs: string[];
	/** Every reason it cannot start, one by one. Empty when it can. */
	problems: string[];
	/** Keys handed to the credential manager in a file, so no variable holds them. Written with the sandbox's files. */
	secretFiles: Array<{ name: string; content: string }>;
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

/** Certificates of a credential manager. The agent can read them. */
export const certDirFor = (envId: string) => path.join(os.homedir(), '.cache', 'serebro', 'certs', envId);

/** Where the agent starts when the project is not shared with it. */
export const emptyDirFor = (envId: string) => path.join(os.homedir(), '.cache', 'serebro', 'empty', envId);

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
/** Start of the names of files that hold one key each. */
export const KEY_FILE = 'key-';

const noSuchApproval = (label: string, mode: ApprovalMode) =>
	`${label} ${NO_SUCH_APPROVAL} From a terminal it will ${{ ask: 'ask before it acts', edits: 'edit freely and ask before running commands', auto: 'never ask' }[mode]}.`;
export const NO_SUCH_APPROVAL = 'has no such approval setting.';

/** For an environment that lets the agent read everything, on a sandbox that never does. */
export const showsLess = (label: string) =>
	`${label} only shows the agent system folders and the paths you list, although this environment lets it read everything. Add what it needs under "Extra readable folders".`;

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
	const traits = traitsOf(sandbox, platform);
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
	const readMode = file ? 'auto' : (env.filesystem.reads ?? 'auto');
	let listed = readMode === 'listed';
	let project: FileAccess = file ? 'read-write' : (env.filesystem.project ?? 'read-write');
	const emptyDir = project === 'none' ? emptyDirFor(env.id) : null;
	if (file) {
		const fsIn = fileConfig.filesystem ?? {};
		const netIn = fileConfig.network ?? {};
		const fromList = (v: unknown) => asList(v).map((e): AccessEntry => ({ value: entryPath(e), source: 'file' }));
		readWrite = uniq([...fromList(fsIn.allowWrite), ...agentWrites, ...runtimeWrites]);
		denyRead = uniq([...fromList(fsIn.denyRead), ...runtimeDenyRead]);
		allowRead = uniq(fromList(fsIn.allowRead));
		denyWrite = uniq([...fromList(fsIn.denyWrite), ...runtimeDenyWrite]);
		// A file that hides everything means the same. What the agent needs to start is let through, like its other needs.
		listed = addAgent && denyRead.some((e) => e.value === '/');
		allowed = uniq([...fromList(netIn.allowedDomains), ...agentDomains]);
		denied = uniq(fromList(netIn.deniedDomains));
		localBinding = !!netIn.allowLocalBinding;
		const writable = asList(fsIn.allowWrite).map((e) => path.resolve(workspace, expandHome(entryPath(e))));
		if (!writable.some((w) => isInside(workspace, w))) {
			project = 'read';
			warnings.push('The policy file does not make the workspace writable (add "." to filesystem.allowWrite). The agent will not be able to edit files.');
		}
	} else {
		// A sandbox may read a relative path from the folder it starts in. It is about the project.
		const place = (v: string) => (emptyDir && !/^[~/]/.test(v) ? path.join(workspace, v) : v);
		const mine = (list: string[], defaults: string[] = []) => list.map((v): AccessEntry => ({ value: place(v), source: defaults.includes(v) ? 'default' : 'you' }));
		const start: AccessEntry[] =
			project === 'read-write'
				? [{ value: workspace, source: 'workspace', note: 'Project folder' }]
				: emptyDir
					? [{ value: emptyDir, source: 'agent', note: 'An empty folder to start in, because the project is not shared' }]
					: [];
		readWrite = uniq([...start, ...mine(env.filesystem.readWrite), ...agentWrites, ...runtimeWrites]);
		denyRead = uniq([...(project === 'none' ? [{ value: workspace, source: 'workspace' as const, note: 'Project folder: not shared' }] : []), ...mine(env.filesystem.denyRead, RECOMMENDED_DENY_READ), ...runtimeDenyRead]);
		allowRead = uniq([...(project === 'read' ? [{ value: workspace, source: 'workspace' as const, note: 'Project folder, read-only' }] : []), ...mine(env.filesystem.allowRead)]);
		denyWrite = uniq([...mine(env.filesystem.denyWrite, RECOMMENDED_DENY_WRITE), ...runtimeDenyWrite]);
		const sites = (list: string[]) => list.map((value): AccessEntry => ({ value, source: 'you' }));
		allowed =
			mode === 'limited'
				? uniq([
						...sites(env.network.allowedDomains),
						...agentDomains,
						...(env.network.packageManagers ? PACKAGE_MANAGER_DOMAINS.map((v): AccessEntry => ({ value: v, source: 'packages' })) : [])
					])
				: [];
		denied = mode === 'none' ? [] : uniq(sites(env.network.deniedDomains));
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
	const managerId = env.credentialManager ?? 'sandbox';
	const manager = managerId === 'sandbox' ? undefined : findCredentialManager(managerId);
	if (managerId !== 'sandbox' && !manager?.compile)
		blocks.push(
			manager
				? `${manager.label} only looks keys up. Pick something else to mask them.`
				: `Serebro does not know a credential manager called "${managerId}". Put back the plugin that adds it, or let the sandbox handle the keys.`
		);
	const managerOptions = Object.fromEntries((manager?.options ?? []).map((o) => [o.id, env.credentialManagerOptions?.[o.id] || o.default]));
	/** Keys the manager masks. The sandbox only passes on the placeholder. */
	const managed: Array<{ name: string; hosts: string[]; found: boolean }> = [];
	const sourceId = env.credentialSource ?? 'none';
	const sourcePlugin = sourceId === 'none' ? undefined : findCredentialManager(sourceId);
	const source = sourcePlugin?.source;
	if (sourceId !== 'none' && !source) blocks.push(`Serebro cannot look keys up with "${sourceId}". Put back the plugin that adds it, or save the values in Serebro.`);
	/** Keys to look up that are not masked by the manager. They are put in the environment. */
	const fetched: string[] = [];
	const secretFiles: CompiledPolicy['secretFiles'] = [];
	for (const c of env.credentials) {
		const value = secrets[c.name];
		const lookUp = !value && !!source;
		if (!value && !lookUp) {
			missing.push({ value: c.name, source: 'you', note: 'No value saved' });
			continue;
		}
		const from = lookUp ? `. Looked up with ${sourcePlugin!.label} at the start` : '';
		if (manager && c.mode === 'masked') {
			const own = c.injectHosts.filter(Boolean);
			const hosts = own.length ? own : allowed.map((a) => a.value).filter((h) => h !== '*');
			if (!hosts.length) blocks.push(`${c.name} cannot be masked without hosts: list the hosts its real value may be sent to.`);
			managed.push({ name: c.name, hosts, found: lookUp });
			if (value) secretFiles.push({ name: `${KEY_FILE}${c.name}`, content: value });
			masked.push({ value: c.name, source: 'you', note: `Agent sees a placeholder. Real value sent only to ${own.length ? own.join(', ') : 'allowed domains'}${from}` });
			for (const h of own) if (mode === 'limited' && !allowed.some((a) => a.value === h)) warnings.push(`${c.name} is injected for ${h}, but ${h} is not an allowed domain.`);
			continue;
		}
		if (lookUp) fetched.push(c.name);
		else childEnv[c.name] = value;
		if (c.mode === 'masked') {
			const hosts = c.injectHosts.filter(Boolean);
			masked.push({
				value: c.name,
				source: 'you',
				note: `Agent sees a placeholder. Real value sent only to ${hosts.length ? hosts.join(', ') : 'allowed domains'}${from}`
			});
			maskedSpec.push({ name: c.name, hosts });
			for (const h of hosts) {
				if (mode === 'limited' && !allowed.some((a) => a.value === h)) warnings.push(`${c.name} is injected for ${h}, but ${h} is not an allowed domain.`);
			}
		} else {
			direct.push({ value: c.name, source: 'you', note: `Agent can read the real value${from}` });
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
	if (project === 'read-write' && (workspace === os.homedir() || workspace === path.parse(workspace).root))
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
		warnings.push(noSuchApproval(harness.label, approval));
	Object.assign(plainEnv, harness.launchEnv?.({ model, approval }));
	const absolute = (p: string) => path.resolve(workspace, expandHome(p));
	const resolve = (p: string) => canonicalPath(absolute(p));
	if (listed && sandbox.capabilities.reads.support === 'no')
		blocks.push(`${sandbox.label} cannot hide the files you did not list. Choose "Whatever ${sandbox.label} does" under Files, or pick another sandbox.`);
	if (readMode === 'open' && traits.reads === 'listed')
		warnings.push(showsLess(sandbox.label));
	if (!file && project !== 'read-write') {
		if (project === 'read' && !sandbox.readOnlyProject)
			blocks.push(`${sandbox.label} cannot share the project read-only. Choose another setting for the project folder under Files, or pick another sandbox.`);
		// The project would come along with a folder around it.
		const at = resolve(workspace);
		const around = [...readWrite, ...(project === 'none' ? allowRead : [])].find((e) => e.source !== 'workspace' && isInside(at, resolve(e.value)));
		if (around)
			blocks.push(`The project folder is set to ${project === 'read' ? 'read-only' : 'not shared'}, but the agent is given ${around.value}, which has the project in it. Remove one of the two under Files.`);
	}

	const certDir = certDirFor(env.id);
	const generated = generatedDir(env.id);
	const writable = readWrite.map((e) => resolve(e.value));
	let lookUps: ReturnType<typeof lookUpScripts> | null = null;
	const found = [...managed.filter((k) => k.found).map((k) => k.name), ...fetched];
	if (source && sourcePlugin && found.length) {
		const failed = sourcePlugin.checks(platform).filter((c) => !c.ok);
		if (failed.length)
			blocks.push(`${sourcePlugin.label} cannot run on this machine:\n${failed.map((c) => `${c.name}: ${c.detail}${c.fix ? ` (${c.fix})` : ''}`).join('\n')}`);
		try {
			const how = source.compile({
				options: Object.fromEntries((source.options ?? []).map((o) => [o.id, env.credentialSourceOptions?.[o.id] || o.default])),
				writable,
				resolve,
				stat: statKind
			});
			blocks.push(...(how.blocks ?? []));
			warnings.push(...(how.warnings ?? []));
			denyRead = uniq([...denyRead, ...(how.denyRead ?? [])]);
			lookUps = lookUpScripts({ dir: generated, label: sourcePlugin.label, print: how.print, names: found, fetched });
		} catch (e) {
			blocks.push(`The ${sourcePlugin.label} adapter failed: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	let keys: CredentialPlan | null = null;
	const upstreamProxy = proxyHostPort(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);
	// Behind some sandboxes the manager also decides which sites can be reached. That is worth having without any key.
	const managerFilters = !!manager?.filters && sandbox.keyProxy === 'only-way-out';
	const filterOnly = managerFilters && sandbox.capabilities.domains.support === 'no' && mode === 'limited' && allowed.length > 0;
	if (manager?.compile && (managed.length || filterOnly)) {
		if (!sandbox.keyProxy)
			blocks.push(
				sandbox.capabilities.masking.support !== 'no'
					? `${sandbox.label} cannot be paired with ${manager.label}. It can mask keys itself: choose "The sandbox" under Credentials.`
					: `${sandbox.label} cannot be paired with ${manager.label}: it has no way to make ${manager.label} the agent's only way out. Pick a sandbox that can, or make the keys Direct and choose "The sandbox" under Credentials.`
			);
		else if (sandbox.keyProxy === 'only-way-out' && !manager.filters)
			blocks.push(`${sandbox.label} cannot be paired with ${manager.label}: the agent would reach services on this machine through it, because ${manager.label} cannot limit websites. Pick a sandbox with a filtering proxy of its own.`);
		else if (managerFilters && mode === 'open')
			blocks.push(
				`The network cannot be open with ${sandbox.label} and ${manager.label} together: ${manager.label} runs on this machine, so the agent could reach services on localhost through it, including Serebro. Choose "Only these websites" under Network.`
			);
		else {
			const failed = manager.checks(platform).filter((c) => !c.ok);
			if (failed.length)
				blocks.push(`${manager.label} cannot run on this machine:\n${failed.map((c) => `${c.name}: ${c.detail}${c.fix ? ` (${c.fix})` : ''}`).join('\n')}`);
			try {
				keys = manager.compile({
					dir: generated,
					certDir,
					keys: managed.map(({ name, hosts, found }) => ({ name, hosts, ...(found ? { lookUp: lookUps?.script ?? 'false' } : { file: path.join(generated, KEY_FILE + name) }) })),
					direct: direct.map((e) => e.value),
					options: managerOptions,
					...(managerFilters ? { network: { allowed: mode === 'limited' ? allowed.map((e) => e.value) : [], denied: denied.map((e) => e.value) } } : {}),
					behindProxy: !!upstreamProxy.hostPort,
					writable,
					resolve,
					stat: statKind,
					which
				});
				blocks.push(...(keys.blocks ?? []));
				warnings.push(...(keys.warnings ?? []));
				denyRead = uniq([...denyRead, ...(keys.denyRead ?? [])]);
			} catch (e) {
				blocks.push(`The ${manager.label} adapter failed: ${e instanceof Error ? e.message : String(e)}`);
			}
		}
	}

	const spec: SandboxSpec = {
		name: sandboxName(env.id),
		platform,
		workspace: emptyDir ?? workspace,
		home: os.homedir(),
		tmpDir: tmpDir ?? os.tmpdir(),
		dir: generated,
		envFile: path.join(generated, ENV_FILE),
		files: { reads: listed ? 'listed' : 'default', readWrite, denyRead, allowRead, denyWrite },
		network: { mode, allowed: allowed.map((e) => e.value), denied: denied.map((e) => e.value), localPorts: localBinding },
		credentials: { direct: direct.map((e) => e.value), masked: maskedSpec },
		env: plainEnv,
		harness,
		argv: [harness.binary, ...harness.args({ model, approval })],
		options: Object.fromEntries((sandbox.options ?? []).map((o) => [o.id, env.sandboxOptions?.[o.id] || o.default])),
		...(file ? { policyFile: fileConfig } : {}),
		...(keys ? { keyProxy: { certDir, names: managed.map((k) => k.name) } } : {}),
		upstreamProxy,
		resolve,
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
	if (fetched.length) {
		// Only the last command gets looked-up values. A step before it that needs one would find nothing.
		const early = fetched.filter((n) => plan.launch.setup?.some((s) => s.command.includes(spec.envFile) || new RegExp(`\\b${n}\\b`).test(s.command)));
		if (early.length) blocks.push(`${sandbox.label} needs ${early.join(', ')} before the agent starts, so it cannot be looked up. Save the value in Serebro, or pick another sandbox.`);
	}
	const wrap = [lookUps?.wrap, keys?.wrap].filter(Boolean).join(' ');
	if (lookUps) plan = { ...plan, files: [...plan.files, ...lookUps.files] };
	if (wrap) {
		// These start the sandbox. The inner shell is there because the sandbox's command may use variables they set.
		const behind = (command: string) => `${wrap} /bin/sh -c ${shellQuote(`${command} "$@"`)} sh`;
		plan = {
			...plan,
			files: [...plan.files, ...(keys?.files ?? [])],
			...(plan.exec ? { exec: behind(plan.exec) } : {}),
			launch: { ...plan.launch, run: behind(plan.launch.run) },
			...(keys ? { createDirs: [...(plan.createDirs ?? []), certDir] } : {})
		};
	}
	if (plan.blocks) blocks.push(...plan.blocks);
	const problems = [...blocks, ...plan.unenforceable];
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
			project,
			reads: listed ? 'listed' : (traits.reads ?? 'unknown'),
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
		credentials: { direct, masked, missing, ...(manager && keys ? { manager: { id: manager.id, label: manager.label, note: keys.note } } : {}) },
		policy: file ? { source: file.source, path: file.path, otherKeys: Object.keys(otherFileKeys) } : { source: 'form', otherKeys: [] },
		hash: hashText(backend.id + JSON.stringify([plan.settings, plan.exec, plan.launch, ...(keys ? [keys.files] : []), ...(lookUps ? [lookUps.files] : [])]) + (blocked ?? '')),
		blocked,
		rawSettings: plan.settings,
		warnings
	};
	return {
		backend: backend.id,
		plan,
		workDir: emptyDir ?? workspace,
		report,
		env: { ...plainEnv, ...childEnv },
		secretNames: [...direct, ...masked.filter((m) => m.source !== 'file')].map((e) => e.value),
		problems,
		secretFiles,
		createDirs: [...(tmpDir ? [tmpDir] : []), ...(emptyDir ? [emptyDir] : []), ...(plan.createDirs ?? [])]
	};
}

/** Delete the files that hold a key, except those named in `keep`. */
export async function removeKeyFiles(dir: string, keep: string[] = []) {
	const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
	for (const n of names) if (n.startsWith(KEY_FILE) && !keep.includes(n)) await fs.promises.rm(path.join(dir, n), { force: true });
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
	const listed = report.filesystem.reads === 'listed';
	const pick = (list: AccessEntry[], drop: AccessEntry['source'][] = ['runtime']) =>
		list.filter((e) => !drop.includes(e.source) && e.value !== emptyDirFor(env.id)).map((e) => (e.source === 'workspace' ? '.' : e.value));
	const config = {
		filesystem: {
			allowWrite: pick(report.filesystem.readWrite),
			denyRead: [...(listed ? ['/'] : []), ...pick(report.filesystem.denyRead)],
			allowRead: [...pick(report.filesystem.allowRead), ...(listed ? systemFolders(os.platform()).filter((p) => fs.existsSync(p)) : [])],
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
	return { ...compiled, problems: [...compiled.problems, blocked], report: { ...compiled.report, blocked, hash: hashText(compiled.report.hash + blocked) } };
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
	const step = <A>(op: 'write' | 'mkdir' | 'remove', at: string, run: () => Promise<A>) =>
		Effect.tryPromise({ try: run, catch: (cause) => new FileSystemError({ op, path: at, cause }) });
	// Keys that are no longer used must not stay behind.
	yield* step('remove', dir, () => removeKeyFiles(dir, compiled.secretFiles.map((f) => f.name)));
	for (const f of [...compiled.plan.files, ...compiled.secretFiles]) {
		const at = path.join(dir, path.basename(f.name));
		yield* step('write', at, () => fs.promises.writeFile(at, f.content, { mode: 0o600 }));
	}
	for (const d of compiled.createDirs) yield* step('mkdir', d, () => fs.promises.mkdir(d, { recursive: true, ...(d.startsWith('/tmp/') ? {} : { mode: 0o700 }) }));
	yield* Effect.sync(() => getSandbox(compiled.backend).beforeRun?.(dir));
	return { compiled, dir };
});
