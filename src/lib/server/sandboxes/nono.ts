// nono: Landlock on Linux, Seatbelt on macOS, and a filtering proxy.
// https://github.com/nolabs-ai/nono

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Option } from 'effect';
import type { AccessEntry, ImportedRules } from '#lib/types.ts';
import { serverConfig } from '../config.ts';
import type { SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line, shellQuote, which } from '../shell.ts';
import { unsupported } from './checks.ts';
import { looksLikeFile } from './mounts.ts';
import { compileNonoProfile } from './nono-profile.ts';

const SETTINGS_FILE = 'nono-profile.json';
const STATE_DIR = 'nono-state';

export function nonoBinary(): string | null {
	return Option.isSome(serverConfig.nonoBin) ? serverConfig.nonoBin.value : which('nono');
}

/** The nono launcher, up to (not including) the command to run. */
export function nonoLauncher(bin: string, profile: string, stateDir: string) {
	// --silent: no banner and no prompts.
	// No --allow-cwd: the profile grants the workspace by path, never by where a command starts.
	// Audit and rollback are nono's own session records; Serebro keeps the transcript.
	// XDG_STATE_HOME is for nono itself; the profile removes it from the agent's environment.
	return `env XDG_STATE_HOME=${shellQuote(stateDir)} ${shellQuote(bin)} --silent run --no-audit --no-rollback --profile ${shellQuote(profile)} --`;
}

const SYSTEM_GIT_CONFIG = ['/etc/gitconfig', '/opt/homebrew/etc/gitconfig', '/usr/local/etc/gitconfig'];

/**
 * What an agent must be able to read to start at all, where reads are an allow-list: its own
 * program files, the Node.js install it runs on, and the machine's CA bundle when a corporate
 * proxy is in use. Each grant is as narrow as it can be: a program that does not sit in an
 * install folder of its own is granted as a single file, never as the folder around it (which
 * could be ~/.local or ~/bin).
 */
function readNeeds(spec: SandboxSpec): AccessEntry[] {
	const out: AccessEntry[] = [];
	const add = (value: string, note: string) => {
		if (!out.some((e) => e.value === value)) out.push({ value, source: 'runtime', note });
	};
	const real = (p: string | null) => (p && spec.stat(p) !== null ? spec.resolve(p) : null);
	const node = real(spec.which('node') ?? process.execPath);
	if (node) {
		// <prefix>/bin/node with <prefix>/lib/node_modules next to it is a Node.js install folder.
		const prefix = path.dirname(path.dirname(node));
		const isPrefix = path.basename(path.dirname(node)) === 'bin' && spec.stat(path.join(prefix, 'lib', 'node_modules')) === 'dir';
		if (isPrefix && path.dirname(prefix) !== prefix) add(prefix, 'Node.js install (agents run on it)');
		else add(node, 'Node.js program');
	}
	const { harness } = spec;
	for (const name of new Set([harness.binary, harness.chat?.binary ?? harness.binary])) {
		const bin = real(spec.which(name));
		if (!bin) continue;
		const dir = path.dirname(bin);
		// A program inside a "bin" folder shares it with unrelated files: grant only the program.
		if (path.basename(dir) === 'bin' || dir === spec.home || path.dirname(dir) === dir) add(bin, `${harness.label} program`);
		else add(dir, `${harness.label} program files`);
	}
	// The machine-wide git settings. Without them git warns on every command and refuses to commit.
	// (nono's git_config group covers the user's own files.)
	for (const f of SYSTEM_GIT_CONFIG) if (spec.stat(f) !== null) add(f, 'System git settings');
	for (const k of ['SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_DIR']) {
		const v = process.env[k];
		if (v) add(v, `CA certificates from ${k}`);
	}
	return out;
}

function compile(spec: SandboxSpec): SandboxPlan {
	const { files, network, harness } = spec;
	const readOnly = readNeeds(spec);
	const warnings: string[] = [];
	const unenforceable: string[] = [];
	if (spec.upstreamProxy.hasCredentials)
		warnings.push("This machine's proxy needs a username and password, which nono cannot pass on. Allowed domains may be unreachable.");
	if (network.mode === 'open')
		unenforceable.push(
			'The network cannot be opened completely: nono shares this machine\'s own network, so the agent could reach services on localhost, including Serebro. Choose "Only these websites" under Network.'
		);
	const compiled = compileNonoProfile({
		name: spec.name,
		platform: spec.platform,
		readWrite: files.readWrite.map((e) => e.value),
		readOnly: readOnly.map((e) => e.value),
		denyRead: files.denyRead,
		denyWrite: files.denyWrite,
		allowRead: files.allowRead.map((e) => e.value),
		allowedDomains: network.allowed,
		deniedDomains: network.denied,
		localBinding: network.localPorts,
		upstreamProxy: spec.upstreamProxy.hostPort,
		maskedCredentials: spec.credentials.masked.map((m) => m.name),
		resolve: spec.resolve,
		isFile: (p) => spec.stat(p) === 'file'
	});
	unenforceable.push(...compiled.unenforceable);

	// nono can only grant paths that exist. Serebro creates the agent's folders before a run, nothing else.
	const agent = files.readWrite.filter((e) => e.source === 'agent');
	const missing = (list: AccessEntry[]) => list.map((e) => e.value).filter((v) => spec.stat(spec.resolve(v)) === null);
	const absent = missing(files.readWrite.filter((e) => e.source === 'you' || e.source === 'workspace'));
	const them = (list: string[]) => (list.length === 1 ? 'it' : 'them');
	if (absent.length)
		warnings.push(
			`${absent.join(', ')} ${absent.length === 1 ? 'does' : 'do'} not exist. nono can only grant paths that exist, so the agent will not be able to create ${them(absent)}.`
		);
	const absentFiles = missing(agent).filter(looksLikeFile);
	if (absentFiles.length)
		warnings.push(
			`${absentFiles.join(', ')} ${absentFiles.length === 1 ? 'does' : 'do'} not exist yet, and nono cannot let the agent create ${them(absentFiles)}. Run ${harness.label} once outside Serebro first.`
		);

	const launcher = nonoLauncher(nonoBinary() ?? 'nono', path.join(spec.dir, SETTINGS_FILE), path.join(spec.dir, STATE_DIR));
	return {
		settings: compiled.profile,
		files: [{ name: SETTINGS_FILE, content: JSON.stringify(compiled.profile, null, 2) }],
		unenforceable,
		warnings,
		readOnly,
		filesNote:
			'Apart from these paths the agent can read only system folders (programs, libraries, certificates); the contents of your home folder and the rest of this machine are hidden, and writing, deleting or renaming anywhere else is blocked. nono does not hide other running programs (their names and command lines are visible, and their environment too when Serebro runs as root), and it does not stop permission changes (chmod) on files you own.',
		networkNote: 'All other network destinations are blocked. Traffic goes through a filtering proxy.',
		createDirs: agent.map((e) => spec.resolve(e.value)).filter((p) => !looksLikeFile(p)),
		exec: `${launcher} /bin/sh -c`,
		launch: { run: `${launcher} ${line(...spec.argv)}` }
	};
}

/** Best effort: delete files in `dir` last changed more than `ms` ago. */
function pruneOlderThan(dir: string, ms: number) {
	try {
		for (const name of fs.readdirSync(dir)) {
			const file = path.join(dir, name);
			if (Date.now() - fs.statSync(file).mtimeMs > ms) fs.rmSync(file, { recursive: true, force: true });
		}
	} catch {
		// Nothing recorded yet.
	}
}

interface Preflight {
	at: number;
	result: Promise<string | null>;
	failed?: boolean;
}
const preflights = new Map<string, Preflight>();
/** A pass is trusted for a while. A refusal can depend on the machine, so it is asked again soon. */
const PREFLIGHT_OK_MS = 5 * 60 * 1000;
const PREFLIGHT_REFUSED_MS = 15 * 1000;

/** Exported for tests. */
export async function runPreflight(bin: string, text: string): Promise<string | null> {
	let dir: string | undefined;
	try {
		dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'serebro-nono-'));
		const file = path.join(dir, 'profile.json');
		await fs.promises.writeFile(file, text, { mode: 0o600 });
		const command = `${nonoLauncher(bin, file, path.join(dir, 'state'))} /bin/sh -c true`;
		return await new Promise<string | null>((resolve) => {
			execFile(
				'/bin/sh',
				['-c', command],
				{ cwd: dir, timeout: 15000, env: { PATH: process.env.PATH ?? '', HOME: os.homedir() } },
				(err, stdout, stderr) => {
					if (!err) return resolve(null);
					resolve(`${stdout}${stderr}`.trim().slice(-1500) || `nono did not start (${err.message})`);
				}
			);
		});
	} catch (e) {
		// A problem of the check itself (no temp folder, no shell) is a refusal like any other:
		// it blocks this environment, expires quickly, and never takes a page down.
		return `nono could not be checked: ${e instanceof Error ? e.message : String(e)}`;
	} finally {
		if (dir) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
	}
}

/**
 * Ask nono itself whether it accepts a profile, by starting a sandbox that runs nothing. nono
 * has checks Serebro does not repeat (its own protected folders, kernel support for what the
 * profile asks). Running it here puts a refusal in the access panel instead of in the middle
 * of a chat.
 */
async function preflight(plan: SandboxPlan): Promise<string | null> {
	const bin = nonoBinary();
	if (!bin) return null; // Reported as "cannot run on this machine" by the caller.
	const text = JSON.stringify(plan.settings);
	const key = `${bin}\n${text}`;
	const cached = preflights.get(key);
	if (cached && Date.now() - cached.at < (cached.failed ? PREFLIGHT_REFUSED_MS : PREFLIGHT_OK_MS)) return cached.result;
	if (preflights.size > 200) preflights.clear();
	const entry: Preflight = { at: Date.now(), result: runPreflight(bin, text) };
	preflights.set(key, entry);
	const result = await entry.result;
	entry.failed = result !== null;
	return result;
}

export function importNono(text: string): ImportedRules {
	const p = JSON.parse(text) as Record<string, any>;
	if (typeof p !== 'object' || p === null || Array.isArray(p)) throw new Error('A nono profile is a JSON object');
	const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
	const { filesystem: f = {}, network: n = {}, ...rest } = p;
	const known = { f: ['allow', 'allow_file', 'read', 'read_file', 'deny'], n: ['block', 'allow_domain', 'deny_domain'] };
	const allowed = list(n.allow_domain);
	return {
		filesystem: {
			readWrite: [...list(f.allow), ...list(f.allow_file)].filter((x) => !/^\/(dev|proc)(\/|$)/.test(x)),
			denyRead: list(f.deny),
			allowRead: [...list(f.read), ...list(f.read_file)],
			denyWrite: []
		},
		network: {
			mode: n.block === true ? 'none' : allowed.length ? 'limited' : 'open',
			allowedDomains: allowed,
			deniedDomains: list(n.deny_domain),
			allowLocalBinding: false
		},
		credentials: [],
		options: {},
		ignored: [
			...Object.keys(rest).filter((k) => k !== 'meta'),
			...Object.keys(f).filter((k) => !known.f.includes(k)).map((k) => `filesystem.${k}`),
			...Object.keys(n).filter((k) => !known.n.includes(k)).map((k) => `network.${k}`)
		]
	};
}

export const nono: SandboxPlugin = {
	id: 'nono',
	label: 'nono',
	vendor: 'nono',
	homepage: 'https://github.com/nolabs-ai/nono',
	kind: 'process',
	platforms: ['linux', 'darwin'],
	summary: 'One small program that also works where bubblewrap cannot, such as inside a container. The agent sees only the folders you grant.',
	capabilities: {
		write: { support: 'yes' },
		hide: { support: 'partial', note: 'Not inside a folder the agent may use on Linux' },
		protect: { support: 'no', note: 'Writable folders are writable as a whole' },
		offline: { support: 'yes' },
		domains: { support: 'yes' },
		masking: { support: 'no', note: 'Not supported by Serebro yet' },
		ports: { support: 'partial', note: 'Linux with user namespaces' },
		home: { support: 'yes' }
	},
	quirks: [
		'Other running programs stay visible to the agent, and it can change permissions (chmod) on files you own.',
		'It can only grant paths that already exist.',
		'Shared memory (/dev/shm) is not available, so Python multiprocessing locks fail.'
	],
	settingsLabel: 'nono profile',
	verified: 'run',
	chat: true,
	checks(platform) {
		if (platform !== 'linux' && platform !== 'darwin') return unsupported(platform, 'nono supports Linux, macOS and WSL2.');
		const at = nonoBinary();
		return [
			{
				name: 'nono (Landlock or Seatbelt sandbox)',
				ok: !!at,
				detail: at ?? 'not found',
				fix: 'brew install nono   # or see https://nono.sh/docs/cli/getting_started/installation, or set SEREBRO_NONO_BIN'
			}
		];
	},
	compile,
	preflight,
	beforeRun: (dir) => pruneOlderThan(path.join(dir, STATE_DIR, 'nono', 'sessions'), 24 * 60 * 60 * 1000),
	import: { label: 'nono profile (JSON)', parse: importNono }
};
