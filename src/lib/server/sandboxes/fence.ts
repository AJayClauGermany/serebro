// Fence: bubblewrap on Linux, Seatbelt on macOS, and a filtering proxy.
// https://github.com/fencesandbox/fence
//
// On Linux it mounts one thing over another, always in this order (internal/sandbox/linux.go and
// cmd/fence/main.go in v0.1.70):
//
//   1. writable folders, in no particular order
//   2. what is read-only or hidden, each as a whole
//   3. --expose-host-path
//   4. --expose-host-path-rw
//
// So a path inside a hidden or read-only folder that the agent may use is put back with 3 or 4.
// Nothing comes after 4: in a writable folder that was put back, nothing can be hidden or
// read-only. And the agent can rename a folder in between, which takes a path out from under its
// rule. Fence has no way to stop that, so such a rule only holds directly in the writable folder.

import fs from 'node:fs';
import path from 'node:path';
import { Option } from 'effect';
import { parse as parseJsonc, printParseErrorCode, type ParseError } from 'jsonc-parser';
import type { AccessEntry, ImportedRules, SystemCheck } from '#lib/types.ts';
import { serverConfig } from '../config.ts';
import type { GeneratedFile, SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line, q, which } from '../shell.ts';
import { bwrapRefusal } from './bwrap.ts';
import { tool, unsupported } from './checks.ts';
import { cannotMask, isInside, looksLikeFile, nameOf } from './mounts.ts';
import { gitSettings, readNeeds, systemFolders } from './needs.ts';

const SETTINGS_FILE = 'fence.json';
const SCRIPT = 'fence.sh';
/** Filled in at the start: only then is the credential manager's port known. */
const KEY_PROXY = '__SEREBRO_KEY_PROXY__';

const fenceBinary = () => (Option.isSome(serverConfig.fenceBin) ? serverConfig.fenceBin.value : which('fence'));

/** Fence reads these as patterns, so a path with one would match something else. */
const PATTERN = /[*?[\]{}]/;

/**
 * Where programs keep the sockets they take orders on: Docker, systemd, the session bus. On Linux
 * Fence does not stop the agent from connecting to one, and Docker's would let it out.
 */
function socketFolders(): string[] {
	// On NixOS the programs themselves are in /run too.
	const keep = ['current-system', 'booted-system', 'opengl-driver', 'opengl-driver-32', 'wrappers'];
	try {
		const entries = fs.readdirSync('/run');
		return entries.some((e) => keep.includes(e)) ? entries.filter((e) => !keep.includes(e)).map((e) => `/run/${e}`) : ['/run'];
	} catch {
		return [];
	}
}

/** Sockets elsewhere that this machine's own settings point at. */
function socketFiles(): string[] {
	return ['DOCKER_HOST', 'CONTAINER_HOST', 'SSH_AUTH_SOCK', 'DBUS_SESSION_BUS_ADDRESS']
		.map((k) => /^(?:unix:(?:\/\/|path=))?(\/[^,;]+)/.exec(process.env[k] ?? '')?.[1])
		.filter((p): p is string => !!p && !p.startsWith('/run/') && !p.startsWith('/var/run/') && !p.startsWith('/tmp/'));
}

function compile(spec: SandboxSpec): SandboxPlan {
	const { files, network, harness } = spec;
	const linux = spec.platform === 'linux';
	const blocks: string[] = [];
	const warnings: string[] = [];
	const unenforceable: string[] = [...cannotMask(spec, 'Fence')];
	const dropped: string[] = [];
	const at = (list: AccessEntry[]) => list.map((e) => ({ e, path: spec.resolve(e.value) }));

	if (network.mode === 'open')
		unenforceable.push(
			'The network cannot be opened completely: Fence then shares this machine\'s own network, so the agent could reach services on localhost, including Serebro. Choose "Only these websites" under Network.'
		);
	for (const d of [...network.allowed, ...network.denied])
		if (d === '*' || (d.includes('*') && !/^\*\.[^*]+$/.test(d))) blocks.push(`Fence cannot use the website "${d}". Use names like api.example.com or *.example.com.`);

	// ---- what the agent may use ----
	const usable = (list: AccessEntry[], what: string) =>
		at(list).filter(({ e, path: p }) => {
			if (PATTERN.test(p)) {
				dropped.push(e.value);
				warnings.push(`${e.value} is not shared: Fence would read the ${PATTERN.exec(p)![0]} in it as a pattern.`);
				return false;
			}
			if (spec.stat(p) !== null || !linux) return true;
			// The agent's own folders are made for it.
			if (e.source === 'agent' && !looksLikeFile(p)) return true;
			dropped.push(e.value);
			warnings.push(
				e.source === 'agent'
					? `${e.value} does not exist yet, and Fence can only share paths that do. Run ${harness.label} once outside Serebro first.`
					: `${e.value} does not exist, so there is nothing to ${what}.`
			);
			return false;
		});
	const writable = usable(files.readWrite, 'share');
	const readable = usable(files.allowRead, 'share');
	const listed = files.reads === 'listed';
	// On Linux the agent gets an empty /tmp, so whatever it needs from there is put back.
	const inTmp = (p: string) => linux && isInside(p, '/tmp');
	const needs = [...(listed ? gitSettings(spec) : []), ...readNeeds(spec).filter((n) => listed || inTmp(spec.resolve(n.value)))];
	const certs = spec.keyProxy?.certDir;

	// ---- what it may not ----
	const hidden: string[] = [];
	const exact = (e: AccessEntry, p: string, what: string) => {
		if (!PATTERN.test(p)) return true;
		unenforceable.push(`${nameOf(e)} cannot be ${what}: Fence would read the ${PATTERN.exec(p)![0]} in it as a pattern.`);
		return false;
	};
	for (const { e, path: p } of at(files.denyRead)) {
		if (!exact(e, p, 'hidden')) continue;
		const same = writable.find((w) => w.path === p) ?? readable.find((r) => r.path === p);
		// The more specific rule wins, except for Serebro's own data.
		const inside = e.source === 'runtime' ? [...writable, ...readable].find((w) => isInside(w.path, p)) : undefined;
		if (same || inside) {
			unenforceable.push(`${nameOf(e)} cannot be hidden: ${same ? 'the agent is given the same path' : `${inside!.path} is inside it and the agent is given that`}.`);
			continue;
		}
		// Hidden for this run even so, but under its new name the next one would show it.
		const root = writable.filter((w) => isInside(p, w.path)).sort((a, b) => b.path.length - a.path.length)[0];
		if (linux && root && path.dirname(p) !== root.path) {
			unenforceable.push(`${nameOf(e)} cannot be hidden for good: the agent may rename the folder it is in (${path.dirname(p)}), and Fence cannot stop that. Hide a path directly in ${root.path}, or pick another sandbox.`);
			continue;
		}
		hidden.push(p);
	}
	const locked: string[] = [];
	const rootOf = (p: string) => writable.filter((w) => isInside(p, w.path)).sort((a, b) => b.path.length - a.path.length)[0]?.path;
	for (const { e, path: p } of at(files.denyWrite)) {
		if (!exact(e, p, 'made read-only')) continue;
		// On Linux a folder inside it can be put back.
		const inside = writable.find((w) => w.path === p || ((!linux || e.source === 'runtime') && isInside(w.path, p)));
		if (inside) {
			unenforceable.push(`${nameOf(e)} cannot be read-only: ${inside.path === p ? 'the agent may write the same path' : `${inside.path} is inside it and the agent may write that`}.`);
			continue;
		}
		const root = rootOf(p);
		if (!root || hidden.some((h) => isInside(p, h) && isInside(h, root))) continue; // Nothing to write there.
		const link = spec.locate(e.value);
		if (link !== p && rootOf(link)) {
			unenforceable.push(`${nameOf(e)} cannot be made read-only: it is a link, and the agent could replace the link itself. Protect ${p} instead.`);
			continue;
		}
		if (linux && spec.stat(p) === null) {
			// Seatbelt has rules for names. A mount needs something to be there.
			if (e.source === 'default') {
				dropped.push(e.value);
				warnings.push(`${e.value} does not exist, so there is nothing to protect. The agent could create it.`);
			} else unenforceable.push(`${nameOf(e)} cannot be protected: it does not exist yet, and Fence can only protect paths that do. Create it first, or remove the rule.`);
			continue;
		}
		if (linux && path.dirname(p) !== root) {
			unenforceable.push(`${nameOf(e)} cannot be protected for good: the agent may replace the folder it is in (${path.dirname(p)}), and Fence cannot stop that. Protect a path directly in ${root}, or pick another sandbox.`);
			continue;
		}
		locked.push(p);
	}
	const sockets = linux ? [...socketFolders(), ...socketFiles()] : [];

	// ---- on top, in order ----
	const flags: string[] = [];
	const shown: string[] = [];
	if (linux) {
		const covered = (p: string) => inTmp(p) || [...hidden, ...locked].some((h) => isInside(p, h));
		const add = (flag: string, list: string[]) => {
			for (const p of [...new Set(list)].filter(covered).sort((a, b) => a.length - b.length)) {
				flags.push(flag, p);
				shown.push(p);
			}
		};
		add('--expose-host-path', [...readable.map((r) => r.path), ...needs.map((n) => spec.resolve(n.value)), ...(certs ? [certs] : [])]);
		add('--expose-host-path-rw', writable.map((w) => w.path));
		for (const l of locked) {
			const over = writable.find((w) => shown.includes(w.path) && isInside(l, w.path));
			if (over) unenforceable.push(`"${l}" cannot be read-only: it is inside ${over.path}, which Fence can only share as a whole because it is in ${inTmp(over.path) ? '/tmp' : 'a hidden or read-only folder'}.`);
		}
		for (const h of hidden) {
			const over = shown.find((p) => isInside(h, p));
			if (over) unenforceable.push(`"${h}" cannot be hidden: it is inside ${over}, which Fence has to show again because of another rule.`);
		}
	} else {
		// Seatbelt hides after it shows, whatever the order.
		for (const { e, path: p } of [...writable, ...readable])
			if (hidden.some((h) => isInside(p, h))) {
				dropped.push(e.value);
				warnings.push(`${e.value} is inside a hidden folder, and on macOS Fence hides that as a whole. The agent will not have it.`);
			}
	}

	const settings = {
		network: {
			// Fence connects to allowed websites itself. Behind a credential manager nothing may go around it, so that does the allowing.
			allowedDomains: spec.keyProxy ? [] : network.allowed,
			deniedDomains: network.denied,
			...(spec.keyProxy ? { defaultAction: 'proxy', upstreamProxy: `http://${KEY_PROXY}` } : {}),
			allowLocalBinding: network.localPorts,
			// On macOS "localhost" is this machine, Serebro included.
			allowLocalOutbound: false
		},
		filesystem: {
			defaultDenyRead: listed,
			allowRead: [...new Set([...readable.map((r) => r.path), ...needs.map((n) => spec.resolve(n.value)), ...(listed ? writable.map((w) => w.path) : []), ...(certs ? [certs] : [])])],
			denyRead: [...hidden, ...sockets],
			allowWrite: writable.map((w) => w.path),
			denyWrite: locked
		},
		command: { useDefaults: spec.options.commands !== 'off' },
		allowPty: true
	};
	const text = JSON.stringify(settings, null, 2);
	const bin = fenceBinary() ?? 'fence';
	const generated: GeneratedFile[] = [{ name: SETTINGS_FILE, content: text }];
	const file = path.join(spec.dir, SETTINGS_FILE);
	let launcher = line(bin, '--settings', file, ...flags);
	if (spec.keyProxy) {
		generated.push({
			name: SCRIPT,
			content: `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Starts Fence with the credential manager as the only thing it sends requests to.
settings=$(sed "s|${KEY_PROXY}|$SEREBRO_KEY_PROXY|" ${q(file)}) || exit 1
exec ${line(bin, '--settings', '/dev/fd/3', ...flags)} "$@" 3<<END_OF_SETTINGS
$settings
END_OF_SETTINGS
`
		});
		launcher = line('/bin/sh', path.join(spec.dir, SCRIPT));
	}
	if (spec.upstreamProxy.hostPort && !spec.keyProxy && network.mode === 'limited' && network.allowed.length)
		warnings.push('This machine reaches the internet through a proxy, and Fence connects to websites directly. If that is refused, pair Fence with Varlock under Credentials: Varlock uses the proxy.');

	return {
		settings,
		files: generated,
		unenforceable,
		blocks,
		warnings,
		dropped,
		readOnly: needs,
		filesNote: `${
			listed
				? 'Apart from system folders and the usual places for programs (such as ~/.local/bin and ~/.nvm), everything else on this machine is hidden.'
				: `Everything else on this machine is read-only, except the paths listed under "Cannot read"${sockets.length ? ' and the sockets of system services (/run)' : ''}.`
		} Writes anywhere else are blocked. ${linux ? 'Shell startup files and Git hooks cannot be changed in place, but the agent could replace the whole .git folder. /tmp is empty and private.' : 'Shell startup files and Git hooks are always protected.'}`,
		networkNote: 'All other network destinations are blocked. Traffic goes through a filtering proxy.',
		createDirs: writable.filter(({ e, path: p }) => e.source === 'agent' && !looksLikeFile(p)).map((w) => w.path),
		exec: `${launcher} -c`,
		launch: { run: `${launcher} -- ${line(...spec.argv)}` }
	};
}

function checks(platform: NodeJS.Platform): SystemCheck[] {
	if (platform !== 'linux' && platform !== 'darwin') return unsupported(platform, 'Fence supports Linux, macOS and WSL2.');
	const bin = fenceBinary();
	const own: SystemCheck = {
		name: 'fence',
		ok: !!bin,
		detail: bin ?? 'not found',
		fix: 'brew install fencesandbox/tap/fence   # or see https://github.com/fencesandbox/fence#install, or set SEREBRO_FENCE_BIN'
	};
	if (platform === 'darwin') return [own, tool('sandbox-exec', 'sandbox-exec (Seatbelt)', 'Built into macOS')];
	const apt = (pkg: string) => `sudo apt-get install ${pkg}   # or your distro's equivalent`;
	const tools = [tool('bwrap', 'bwrap (filesystem and process isolation)', apt('bubblewrap')), tool('socat', 'socat (network proxy bridge)', apt('socat'))];
	if (tools[0].ok) {
		// Without its own network namespace Fence starts anyway, and the agent could go around the filter.
		const refusal = bwrapRefusal(tools[0].detail, true);
		tools.push({ name: 'bubblewrap can start a sandbox', ok: refusal === null, detail: refusal ?? 'yes', fix: 'Allow unprivileged user namespaces on this machine, or install nono and use that' });
	}
	return [own, ...tools];
}

/** Reads a fence.json or fence.jsonc into Serebro's own rules. */
export function importFence(text: string): ImportedRules {
	const errors: ParseError[] = [];
	const doc = parseJsonc(text, errors, { allowTrailingComma: true });
	if (errors.length) throw new Error(`This is not valid JSON: ${printParseErrorCode(errors[0].error)} at character ${errors[0].offset}`);
	if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) throw new Error('Expected an object with Fence settings');
	const { network: n = {}, filesystem: f = {}, extends: base, $schema: _s, allowPty: _p, ...rest } = doc as Record<string, any>;
	const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
	const known = { n: ['allowedDomains', 'deniedDomains', 'allowLocalBinding', 'allowLocalOutbound', 'defaultAction'], f: ['defaultDenyRead', 'allowRead', 'allowExecute', 'denyRead', 'allowWrite', 'denyWrite'] };
	const relaxed = list(n.allowedDomains).includes('*');
	const listed = !!f.defaultDenyRead || !!f.strictDenyRead;
	const system = new Set([...systemFolders('linux'), ...systemFolders('darwin')]);
	return {
		filesystem: {
			reads: listed ? 'listed' : 'open',
			readWrite: list(f.allowWrite).filter((p) => p !== '.'),
			denyRead: list(f.denyRead),
			// With reads open, naming a readable path changes nothing in Fence.
			allowRead: listed ? [...new Set([...list(f.allowRead), ...list(f.allowExecute)])].filter((p) => p !== '.' && !system.has(p)) : [],
			denyWrite: list(f.denyWrite)
		},
		network: { mode: relaxed ? 'open' : 'limited', allowedDomains: list(n.allowedDomains).filter((d) => d !== '*'), deniedDomains: list(n.deniedDomains), allowLocalBinding: !!n.allowLocalBinding },
		credentials: [],
		options: (rest.command as { useDefaults?: boolean } | undefined)?.useDefaults === false ? { commands: 'off' } : {},
		ignored: [
			...(base ? [`extends (${base}): the rules it adds are not in this file. Paste the output of \`fence config show\` instead.`] : []),
			...Object.keys(rest).filter((k) => k !== 'command'),
			...Object.keys((rest.command as object) ?? {}).filter((k) => k !== 'useDefaults').map((k) => `command.${k}`),
			...Object.keys(n).filter((k) => !known.n.includes(k)).map((k) => `network.${k}`),
			...Object.keys(f).filter((k) => !known.f.includes(k)).map((k) => `filesystem.${k}`)
		]
	};
}

export const fence: SandboxPlugin = {
	id: 'fence',
	label: 'Fence',
	vendor: 'Fence',
	homepage: 'https://github.com/fencesandbox/fence',
	kind: 'process',
	platforms: ['linux', 'darwin'],
	summary: 'Much like sandbox-runtime, as one small program: it wraps the agent on this machine, with rules for files, websites and commands.',
	capabilities: {
		write: { support: 'yes' },
		reads: { support: 'yes', note: 'Off unless you ask for it. Folders with programs, such as ~/.local/bin and ~/.nvm, stay readable.' },
		hide: { support: 'partial', note: 'On Linux not deep inside a folder the agent may write' },
		protect: { support: 'yes', note: 'On Linux, only paths directly in a folder the agent may write, that exist when it starts' },
		offline: { support: 'yes' },
		domains: { support: 'yes' },
		masking: { support: 'no', note: 'Only with a credential manager' },
		ports: { support: 'yes' },
		home: { support: 'yes' }
	},
	traits: (platform) => ({ reads: 'open', home: 'host', lan: 'blocked', project: 'live', tools: 'host', ...(platform === 'linux' ? { processes: 'hidden' as const } : {}) }),
	// It has a filter of its own, but that lets allowed websites through directly. So the manager does the filtering.
	keyProxy: 'only-way-out',
	options: [
		{
			id: 'commands',
			label: "Fence's own list of blocked commands",
			type: 'select',
			default: 'on',
			help: 'Fence refuses to start commands such as shutdown, mkfs, chroot and docker run --privileged.',
			choices: [
				{ value: 'on', label: 'On' },
				{ value: 'off', label: 'Off' }
			]
		}
	],
	quirks: [
		'The agent can read your whole machine except the paths you hide, unless you choose "Hide them" under Files.',
		"It does not use this machine's own proxy, if it has one. Paired with Varlock it does.",
		'On Linux it does not block Unix sockets. Serebro hides /run, where Docker and other services have theirs. Hide any you keep elsewhere.'
	],
	readOnlyProject: true,
	settingsLabel: 'Fence settings',
	verified: 'run',
	chat: true,
	checks,
	compile,
	import: { label: 'Fence settings (fence.json)', parse: importFence }
};
