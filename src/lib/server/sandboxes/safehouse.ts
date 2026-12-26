// Agent Safehouse: a script that writes a Seatbelt profile for a coding agent and starts it in it.
// macOS only. https://github.com/eugene1g/agent-safehouse
//
// Its own profile shares the project, the agent's settings and the usual tool folders, hides the
// rest and leaves the network open. Serebro's stricter rules go in a profile of their own that is
// appended to it. In Seatbelt the last rule that matches wins, so they come out on top.

import path from 'node:path';
import type { AccessEntry } from '#lib/types.ts';
import type { GeneratedFile, SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line, q } from '../shell.ts';
import { tool, unsupported } from './checks.ts';
import { cannotMask, isInside, looksLikeFile, nameOf, onOffNetwork } from './mounts.ts';

const LABEL = 'Agent Safehouse';
const PROFILE = 'serebro.sb';
const SCRIPT = 'safehouse.sh';

/** The best known of the folders it always lets the agent write, so that installs work. Its profiles name about 190. */
const ALWAYS = ['/private/tmp', '~/.npm', '~/.npmrc', '~/.nvm', '~/.cargo', '~/.rustup', '~/.pyenv', '~/go', '~/.m2', '~/.gradle', '~/.config/gh'];

/** To open a path, the folders above it must be there to look up. Their contents stay hidden. */
const parents = (p: string) => {
	const out: string[] = [];
	for (let d = path.dirname(p); d !== path.dirname(d); d = path.dirname(d)) out.push(`(literal ${str(d)})`);
	return out.join(' ');
};
const str = (p: string) => `"${p.replace(/[\\"]/g, '\\$&')}"`;

function compile(spec: SandboxSpec): SandboxPlan {
	const { files, network } = spec;
	const { mode } = network;
	const online = mode === 'open' || (mode === 'limited' && network.allowed.length > 0);
	const wayOut = !!spec.keyProxy && online;
	const net = wayOut ? { off: false, unenforceable: [] } : onOffNetwork(spec, LABEL, true);
	const unenforceable = [...net.unenforceable, ...cannotMask(spec, LABEL)];
	const blocks: string[] = [];
	const warnings: string[] = [];
	const dropped: string[] = [];
	const at = (list: AccessEntry[]) => list.map((e) => ({ e, path: spec.resolve(e.value) }));

	const there = (list: AccessEntry[]) =>
		at(list).filter(({ e, path: p }) => {
			if (/[:\n]/.test(p)) {
				blocks.push(`${p} has a character ${LABEL} cannot take in a path (a colon or a line break).`);
				return false;
			}
			if (spec.stat(p) !== null || ((e.source === 'agent' || e.source === 'runtime') && !looksLikeFile(p))) return true;
			dropped.push(e.value);
			// Safehouse knows the settings files of the common agents itself.
			if (e.source !== 'agent') warnings.push(`${e.value} does not exist, and ${LABEL} can only share paths that do. The agent will not have it.`);
			return false;
		});
	const writable = there(files.readWrite);
	const readable = there(files.allowRead);
	if (spec.keyProxy) readable.push({ e: { value: spec.keyProxy.certDir, source: 'runtime' }, path: spec.keyProxy.certDir });

	// ---- hidden, with the more specific rule on top ----
	const rules: Array<{ path: string; text: string }> = [];
	for (const { e, path: p } of at(files.denyRead)) {
		const same = [...writable, ...readable].find((w) => w.path === p);
		const inside = e.source === 'runtime' ? [...writable, ...readable].find((w) => isInside(w.path, p)) : undefined;
		if (same || inside) {
			unenforceable.push(`${nameOf(e)} cannot be hidden: ${same ? 'the agent is given the same path' : `${inside!.path} is inside it and the agent is given that`}.`);
			continue;
		}
		// A wildcard does not undo an earlier rule about one kind of read, so those are named as well.
		rules.push({ path: p, text: `(deny file-read* file-read-data file-read-metadata file-write* (subpath ${str(p)}))` });
	}
	const hidden = rules.map((r) => r.path);
	for (const w of [...readable.map((r) => ({ ...r, ops: 'file-read*' })), ...writable.map((r) => ({ ...r, ops: 'file-read* file-write*' }))])
		if (hidden.some((h) => isInside(w.path, h)))
			rules.push({ path: w.path, text: `(allow file-read-metadata ${parents(w.path)})\n(allow ${w.ops} file-read-data file-read-metadata (subpath ${str(w.path)}))` });
	rules.sort((a, b) => a.path.length - b.path.length);

	// ---- read-only ----
	const hooks = path.join(spec.workspace, '.git', 'hooks');
	const kept: string[] = [];
	for (const { e, path: p } of at(files.denyWrite)) {
		const inside = writable.find((w) => isInside(w.path, p));
		if (inside) {
			unenforceable.push(`${nameOf(e)} cannot be read-only: ${inside.path === p ? 'the agent may write the same path' : `${inside.path} is inside it and the agent may write that`}.`);
			continue;
		}
		// A link is protected too, or the agent could put another in its place.
		kept.push(p, spec.locate(e.value));
	}
	kept.push(hooks);
	// Safehouse always lets the agent write where it starts. The rule for a folder in there comes after it.
	const readOnlyStart = !writable.some((w) => isInside(spec.workspace, w.path));
	const locked = [...new Set(kept)];
	// Renaming a folder above a hidden or protected path would take the path out from under its rule.
	const above = new Set<string>();
	for (const p of [...hidden, ...locked]) {
		const root = writable.filter((w) => isInside(p, w.path)).sort((a, b) => a.path.length - b.path.length)[0]?.path;
		if (root) for (let d = path.dirname(p); isInside(d, root); d = path.dirname(d)) above.add(d);
	}

	const list = (paths: Iterable<string>, how: string) => [...paths].map((p) => `\t(${how} ${str(p)})`).join('\n');
	const profile = [
		';; Made by Serebro. Do not edit: it is written again before every run.',
		...(rules.length ? ['', ';; Hidden paths, and what is shared inside them.', ...rules.map((r) => r.text)] : []),
		...(readOnlyStart
			? [
					'',
					';; The project is read-only.',
					`(deny file-write* (subpath ${str(spec.workspace)}))`,
					...writable.filter((w) => isInside(w.path, spec.workspace)).map((w) => `(allow file-write* (subpath ${str(w.path)}))`)
				]
			: []),
		'',
		';; Read-only, and the folders around them may not be renamed.',
		`(deny file-write*\n${list(locked, 'subpath')})`,
		...(above.size ? [`(deny file-write-unlink\n${list(above, 'literal')})`] : []),
		'',
		...(mode === 'open' && !wayOut
			? [";; Any website, but not this machine's own services. Serebro is one of them.", '(deny network-outbound (remote ip "localhost:*"))']
			: [
					';; No connections at all, not even to look up a name.',
					'(deny network-outbound)',
					'(deny network-bind)',
					'(deny network-inbound)',
					...(network.localPorts ? ['(allow network-bind (local ip "localhost:*"))', '(allow network-inbound (local ip "localhost:*"))'] : [])
				]),
		''
	].join('\n');

	const names = [
		...Object.keys(spec.env),
		...spec.credentials.direct,
		...(spec.keyProxy ? [...spec.keyProxy.names, 'NODE_USE_ENV_PROXY', 'SSL_CERT_FILE', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE', 'GIT_SSL_CAINFO', 'CARGO_HTTP_CAINFO', 'DENO_CERT'] : [])
	];
	const args = [
		`--workdir=${spec.workspace}`,
		// The agent can write that file. It is off by default, but you may have said "always" for this folder.
		'--trust-workdir-config=false',
		...(writable.length ? [`--add-dirs=${writable.map((w) => w.path).join(':')}`] : []),
		...(readable.length ? [`--add-dirs-ro=${readable.map((r) => r.path).join(':')}`] : []),
		...(names.length ? [`--env-pass=${[...new Set(names)].join(',')}`] : []),
		`--append-profile=${path.join(spec.dir, PROFILE)}`
	];
	const generated: GeneratedFile[] = [{ name: PROFILE, content: profile }];
	let launcher = line('safehouse', ...args, '--');
	if (wayOut) {
		generated.push({
			name: SCRIPT,
			content: `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Opens one port on this machine for the agent: that of the credential manager. It is only known now.
set -eu
port=\${SEREBRO_KEY_PROXY##*:}
case $port in ''|*[!0-9]*) echo 'serebro: the credential manager has no port' >&2; exit 1 ;; esac
door=\${SSL_CERT_FILE%/*}/way-out.sb
printf '(allow network-outbound (remote ip "localhost:%s"))\\n' "$port" > "$door"
exec ${line('safehouse', ...args)} --append-profile="$door" -- "$@"
`
		});
		launcher = line('/bin/sh', path.join(spec.dir, SCRIPT));
	}
	return {
		settings: profile,
		files: generated,
		unenforceable,
		blocks,
		warnings,
		dropped,
		readWrite: ALWAYS.filter((p) => !hidden.some((h) => isInside(spec.resolve(p), h))).map((value): AccessEntry => ({ value, source: 'runtime', note: `Tool folder ${LABEL} always shares, wholly or in part. There are more` })),
		denyWrite: [{ value: hooks, source: 'runtime', note: 'Git hooks: they would run on your machine, outside the sandbox' }],
		filesNote: `Apart from system folders, tools and their caches, everything else on this machine is hidden. Writes anywhere else are blocked.`,
		networkNote: wayOut
			? 'The agent can connect to one port on this machine and nothing else: the credential manager. It refuses every website that is not listed.'
			: net.off
				? 'The agent cannot connect to anything.'
				: "The agent can reach any website, and other devices on your network, but not this machine's localhost.",
		createDirs: writable.filter(({ e, path: p }) => (e.source === 'agent' || e.source === 'runtime') && !looksLikeFile(p)).map((w) => w.path),
		exec: `${launcher} /bin/sh -c`,
		launch: { run: `${launcher} ${line(...spec.argv)}` }
	};
}

export const safehouse: SandboxPlugin = {
	id: 'safehouse',
	label: LABEL,
	vendor: 'eugene1g',
	homepage: 'https://agent-safehouse.dev',
	kind: 'process',
	platforms: ['darwin'],
	summary: "Wraps the agent with macOS's own sandbox. Its rules are made for the common agents and tools, and hide everything else from the start.",
	capabilities: {
		write: { support: 'yes', note: 'Always shares the folders of common tools too' },
		reads: { support: 'yes', note: 'Always, except the folders of common tools' },
		hide: { support: 'yes' },
		protect: { support: 'yes' },
		offline: { support: 'yes' },
		domains: { support: 'no', note: 'The network is on or off. A list needs a credential manager.' },
		masking: { support: 'no', note: 'Only with a credential manager' },
		ports: { support: 'yes' },
		home: { support: 'yes' }
	},
	traits: { reads: 'listed', home: 'host', lan: 'reachable', project: 'live', tools: 'host' },
	keyProxy: 'only-way-out',
	quirks: ['macOS only.', 'It lets the agent write to the folders of common tools, such as ~/.npm and ~/.cargo, so a program there can be changed by it. Hide the ones you do not want it to touch.'],
	readOnlyProject: true,
	settingsLabel: 'Seatbelt rules added to Safehouse',
	verified: 'docs',
	checks(platform) {
		if (platform !== 'darwin') return unsupported(platform, 'Agent Safehouse runs on macOS only.');
		return [tool('safehouse', 'safehouse', 'brew install eugene1g/safehouse/agent-safehouse   # or see https://agent-safehouse.dev'), tool('sandbox-exec', 'sandbox-exec (Seatbelt)', 'Built into macOS')];
	},
	compile
};
