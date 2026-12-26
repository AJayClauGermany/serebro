// Anthropic's sandbox-runtime (srt): bubblewrap on Linux, Seatbelt on macOS, and a
// filtering proxy. https://github.com/anthropic-experimental/sandbox-runtime

import { createRequire } from 'node:module';
import path from 'node:path';
import { Option } from 'effect';
import type { AccessEntry, ImportedRules, SystemCheck } from '#lib/types.ts';
import { serverConfig } from '../config.ts';
import { validatePolicy } from '../policy-file.ts';
import type { SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line, q } from '../shell.ts';
import { isInside, looksLikeFile } from './mounts.ts';
import { bwrapRefusal } from './bwrap.ts';
import { tool, unsupported } from './checks.ts';
import { gitSettings, readNeeds, systemFolders } from './needs.ts';

const require = createRequire(import.meta.url);

const srtFolder = () => path.dirname(require.resolve('@anthropic-ai/sandbox-runtime/package.json'));

function srtBinary(): string {
	if (Option.isSome(serverConfig.srtBin)) return serverConfig.srtBin.value;
	return path.join(srtFolder(), 'dist', 'cli.js');
}

/**
 * sandbox-runtime lets the agent read everything except a deny-list. To hide what is not
 * listed, everything is denied ("/") and these paths are let through again.
 */
function listedReads(spec: SandboxSpec): AccessEntry[] {
	const system = systemFolders(spec.platform)
		.filter((p) => spec.stat(p) !== null)
		.map((value): AccessEntry => ({ value, source: 'runtime', note: 'System folder' }));
	// The small program srt starts the command with. srt always takes it from its own package.
	const own = Option.isSome(serverConfig.srtBin) ? path.dirname(path.dirname(spec.resolve(serverConfig.srtBin.value))) : spec.resolve(srtFolder());
	const vendor = path.join(own, 'vendor');
	const needs = [...gitSettings(spec), ...readNeeds(spec)].filter((n) => !system.some((s) => isInside(spec.resolve(n.value), s.value)));
	return [...system, ...needs, ...(spec.stat(vendor) === null ? [] : [{ value: vendor, source: 'runtime' as const, note: 'sandbox-runtime program files' }])];
}

const SETTINGS_FILE = 'srt-settings.json';

/**
 * Folders the agent may write inside ones it may only read. sandbox-runtime has no "the more
 * specific rule wins" for these: what is read-only, or shown again, covers everything in it.
 *
 * On Linux it does undo a hidden folder level by level, outermost first. So there both the
 * read-only folder and the writable one in it are hidden and at once given back, each with its
 * own access. (Tried for every nesting up to four deep: nesting.live.test.ts.)
 *
 * On macOS the later rule wins, and sandbox-runtime writes the denials last.
 */
function nested(spec: SandboxSpec) {
	const at = (list: AccessEntry[]) => list.map((e) => ({ e, value: e.value, path: spec.resolve(e.value) }));
	const [writes, reads, hidden, locked] = [at(spec.files.readWrite), at(spec.files.allowRead), at(spec.files.denyRead), at(spec.files.denyWrite)];
	const within = (p: string, list: Array<{ path: string }>) => list.some((o) => o.path !== p && isInside(p, o.path));
	const values = (list: Array<{ value: string }>) => list.map((x) => x.value);
	const lost: Array<{ value: string; why: string }> = [];
	if (spec.platform === 'linux') {
		const inside = writes.filter((w) => within(w.path, [...reads, ...locked]));
		// Only a folder can be given back. The agent's own ones are made before the start.
		const islands = inside.filter((w) => spec.stat(w.path) === 'dir' || (spec.stat(w.path) === null && w.e.source === 'agent' && !looksLikeFile(w.path)));
		for (const w of inside) if (!islands.includes(w)) lost.push({ value: w.value, why: 'is in a folder that is read-only, and sandbox-runtime can only make existing folders writable in there' });
		const around = locked.filter((l) => l.e.source !== 'runtime' && islands.some((i) => within(i.path, [l])));
		return { hide: [...values(around), ...values(islands)], show: values(around), unlock: new Set(values(around)), lost };
	}
	const shown = [...reads, ...(spec.files.reads === 'listed' ? writes : [])];
	for (const w of writes) if (within(w.path, locked)) lost.push({ value: w.value, why: 'is in a folder that is read-only, and on macOS sandbox-runtime protects that as a whole' });
	for (const s of [...reads, ...writes])
		if (!lost.some((l) => l.value === s.value) && hidden.some((h) => h.path !== s.path && isInside(s.path, h.path) && within(h.path, shown)))
			lost.push({ value: s.value, why: 'is in a hidden folder that is itself in a shared one, and on macOS sandbox-runtime hides that as a whole' });
	return { hide: [], show: [], unlock: new Set<string>(), lost };
}

type FsEntry = string | { path: string; literal: true };
export const entryPath = (e: unknown) => (typeof e === 'string' ? e : ((e as { path?: string })?.path ?? ''));
export const asList = (v: unknown): FsEntry[] => (Array.isArray(v) ? (v as FsEntry[]) : []);

export const POLICY_FILE_NOTE = 'Sandbox policy file';

function compile(spec: SandboxSpec): SandboxPlan {
	const fromFile = !!spec.policyFile;
	const { network: netIn = {}, filesystem: fsIn = {}, credentials: fileCreds = {}, ...otherKeys } = spec.policyFile ?? {};
	const blocks: string[] = [];
	if (spec.network.mode === 'open')
		blocks.push('sandbox-runtime cannot open the whole network: it always needs a list of domains. Choose "Only these websites" under Network, or pick another sandbox.');
	// srt puts `claude-socks-<16 letters>.sock` there, and Linux limits a socket's path to 107 bytes.
	if (spec.platform === 'linux' && Buffer.byteLength(spec.tmpDir) > 72)
		blocks.push(`The temp folder path is too long for sandbox-runtime: ${spec.tmpDir}. It is in your home folder, so this user needs a shorter home path, or pick another sandbox.`);

	// Paths keep the file's original form (including { path, literal } entries); additions are appended.
	const keepOrAdd = (orig: unknown, values: string[]): FsEntry[] => {
		const out = fromFile ? [...asList(orig)] : [];
		const have = new Set(out.map(entryPath));
		for (const v of values) if (!have.has(v)) out.push(v);
		return out;
	};
	const paths = (list: AccessEntry[]) => list.map((e) => e.value);
	const policyFiles = new Set(paths(spec.files.denyWrite.filter((e) => e.source === 'runtime' && e.note?.startsWith(POLICY_FILE_NOTE))));
	const masked = spec.credentials.masked.map(({ name, hosts }) => ({ name, mode: 'mask', ...(hosts.length ? { injectHosts: hosts } : {}) }));
	const fileMasked = asList(fileCreds.envVars) as unknown[];

	const listed = spec.files.reads === 'listed';
	const readOnly = listed ? listedReads(spec) : [];
	const nest = fromFile ? null : nested(spec);
	const allowRead = [
		...paths(spec.files.allowRead),
		...paths(readOnly),
		...(nest?.show ?? []),
		// Seatbelt does not let a writable path be read when a folder around it is hidden. bubblewrap does.
		...(listed && spec.platform === 'darwin' ? paths(spec.files.readWrite) : []),
		...(spec.keyProxy && !listed ? [spec.keyProxy.certDir] : [])
	];
	if (spec.keyProxy && netIn.parentProxy)
		blocks.push('The policy file sends traffic to a proxy of its own (network.parentProxy), so requests would miss the credential manager. Remove that setting, or let the sandbox handle the keys.');

	const settings = {
		...otherKeys,
		network: {
			...netIn,
			allowedDomains: keepOrAdd(netIn.allowedDomains, spec.network.allowed),
			deniedDomains: keepOrAdd(netIn.deniedDomains, spec.network.denied),
			allowLocalBinding: spec.network.localPorts,
			...(masked.length && !netIn.tlsTerminate ? { tlsTerminate: {} } : {})
		},
		filesystem: {
			...fsIn,
			denyRead: keepOrAdd(fsIn.denyRead, [...(listed ? ['/'] : []), ...paths(spec.files.denyRead), ...(nest?.hide ?? [])]),
			allowRead: keepOrAdd(fsIn.allowRead, allowRead),
			allowWrite: keepOrAdd(fsIn.allowWrite, paths(spec.files.readWrite)),
			denyWrite: keepOrAdd(fsIn.denyWrite, paths(spec.files.denyWrite).filter((p) => !nest?.unlock.has(p))).map((e) =>
				typeof e === 'string' && policyFiles.has(e) ? { path: e, literal: true as const } : e
			)
		},
		...(masked.length || fileMasked.length ? { credentials: { ...fileCreds, envVars: [...fileMasked, ...masked] } } : {})
	};

	const launcher = `${q(process.execPath)} ${q(srtBinary())} --settings ${q(path.join(spec.dir, SETTINGS_FILE))}`;
	return {
		settings,
		files: [{ name: SETTINGS_FILE, content: JSON.stringify(settings, null, 2) }],
		unenforceable: [],
		blocks,
		warnings: [
			...(spec.harness.id === 'opencode' && spec.platform === 'linux'
				? ['Chatting with OpenCode in the browser needs host-to-sandbox networking, which the Linux sandbox does not provide yet. Starting it from a terminal works.']
				: []),
			...(nest?.lost ?? []).map((l) => `${l.value} ${l.why}. The agent will not have it.`)
		],
		dropped: (nest?.lost ?? []).map((l) => l.value),
		readOnly,
		filesNote: `${
			listed ? 'Everything else on this machine is hidden.' : 'Everything else on this machine is read-only, except the paths listed under "Cannot read".'
		} Writes anywhere else are blocked. Shell startup files and .git/hooks are always protected.`,
		networkNote: 'All other network destinations are blocked. Traffic goes through a filtering proxy.',
		// sandbox-runtime always allows writes to /tmp/claude but only binds it if it exists.
		createDirs: ['/tmp/claude'],
		exec: `${launcher} -c`,
		// "--": without it srt takes options meant for the agent, such as -c, --debug and --version.
		launch: { run: `${launcher} -- ${line(...spec.argv)}` }
	};
}

function checks(platform: NodeJS.Platform): SystemCheck[] {
	if (platform === 'linux') {
		const apt = (pkg: string) => `sudo apt-get install ${pkg}   # or your distro's equivalent`;
		const tools = [
			tool('bwrap', 'bwrap (filesystem and process isolation)', apt('bubblewrap')),
			tool('socat', 'socat (network proxy bridge)', apt('socat')),
			tool('rg', 'rg (scanning for protected files)', apt('ripgrep'))
		];
		if (tools[0].ok) {
			const refusal = bwrapRefusal(tools[0].detail, false);
			tools.push({
				name: 'bubblewrap can start a sandbox',
				ok: refusal === null,
				detail: refusal ?? 'yes',
				fix: 'Allow unprivileged user namespaces on this machine, or install nono and use that'
			});
		}
		return tools;
	}
	if (platform === 'darwin') return [tool('sandbox-exec', 'sandbox-exec (Seatbelt)', 'Built into macOS'), tool('rg', 'rg (ripgrep)', 'brew install ripgrep')];
	return unsupported(platform, 'sandbox-runtime supports Linux and macOS.');
}

/** Reads a .srt-settings.json into Serebro's own rules. (To keep using the file itself, see "Policy file".) */
export function importSrt(text: string): ImportedRules {
	const v = validatePolicy(text);
	if (!v.ok) throw new Error(v.errors.join('\n'));
	const { filesystem: f = {}, network: n = {}, credentials: c = {}, ...rest } = v.config as Record<string, any>;
	const list = (x: unknown) => asList(x).map(entryPath).filter(Boolean);
	const known = { f: ['denyRead', 'allowRead', 'allowWrite', 'denyWrite'], n: ['allowedDomains', 'deniedDomains', 'allowLocalBinding'] };
	const hidesAll = list(f.denyRead).includes('/');
	const system = new Set([...systemFolders('linux'), ...systemFolders('darwin')]);
	return {
		filesystem: {
			reads: hidesAll ? 'listed' : 'open',
			readWrite: list(f.allowWrite).filter((p) => p !== '.'),
			denyRead: list(f.denyRead).filter((p) => p !== '/'),
			// With everything hidden, system folders are let through again. "listed" already means that.
			allowRead: list(f.allowRead).filter((p) => p !== '.' && !(hidesAll && system.has(p))),
			denyWrite: list(f.denyWrite)
		},
		network: { mode: 'limited', allowedDomains: list(n.allowedDomains), deniedDomains: list(n.deniedDomains), allowLocalBinding: !!n.allowLocalBinding },
		credentials: asList(c.envVars).map((e) => {
			const x = e as unknown as { name: string; mode?: string; injectHosts?: string[] };
			return { name: x.name, mode: 'masked' as const, injectHosts: x.injectHosts ?? [] };
		}),
		options: {},
		ignored: [
			...Object.keys(rest),
			...Object.keys(f).filter((k) => !known.f.includes(k)).map((k) => `filesystem.${k}`),
			...Object.keys(n).filter((k) => !known.n.includes(k)).map((k) => `network.${k}`),
			...Object.keys(c).filter((k) => k !== 'envVars').map((k) => `credentials.${k}`)
		]
	};
}

export const srt: SandboxPlugin = {
	id: 'srt',
	label: 'sandbox-runtime (srt)',
	vendor: 'Anthropic',
	homepage: 'https://github.com/anthropic-experimental/sandbox-runtime',
	kind: 'process',
	platforms: ['linux', 'darwin'],
	summary: 'Wraps the agent on this machine, with rules for files and websites. Nothing to download, and your own tools keep working.',
	capabilities: {
		write: { support: 'yes' },
		reads: { support: 'yes', note: 'Off unless you ask for it' },
		hide: { support: 'yes' },
		protect: { support: 'yes' },
		offline: { support: 'yes' },
		domains: { support: 'yes' },
		masking: { support: 'yes', note: 'Experimental. Clients that pin certificates refuse it.' },
		ports: { support: 'yes' },
		home: { support: 'yes' }
	},
	traits: (platform) => ({ reads: 'open', home: 'host', lan: 'blocked', project: 'live', tools: 'host', ...(platform === 'linux' ? { processes: 'hidden' as const } : {}) }),
	// It sends what it lets through on to HTTPS_PROXY by itself.
	keyProxy: 'own-filter',
	quirks: [
		'The agent can read your whole machine except the paths you hide, unless you choose "Hide them" under Files.',
		'The network always needs a list of domains. It cannot be opened completely.',
		'Already have a .srt-settings.json? Serebro can use it as it is (see "Policy file").'
	],
	readOnlyProject: true,
	settingsLabel: 'sandbox-runtime settings',
	verified: 'run',
	policyFiles: true,
	chat: true,
	checks,
	limit(platform, list) {
		if (platform !== 'linux' || !list.every((c) => c.ok)) return undefined;
		const refusal = bwrapRefusal(list[0].detail, true);
		return refusal === null
			? undefined
			: `bubblewrap cannot mount /proc on this machine (${refusal}). sandbox-runtime only works here with a policy file that sets enableWeakerNestedSandbox.`;
	},
	compile,
	import: { label: 'sandbox-runtime settings (.srt-settings.json)', parse: importSrt }
};
