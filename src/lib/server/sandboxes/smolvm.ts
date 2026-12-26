// smolvm: a small virtual machine per run (libkrun). https://github.com/smol-machines/smolvm
//
// Paired with a credential manager the machine gets no network at all, only one Unix socket from
// this machine. A relay on this side takes that to the manager. One inside gives it a port, because
// that is what programs know how to use. Both are a few lines of Node.js.

import path from 'node:path';
import type { GeneratedFile, SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line, q } from '../shell.ts';
import { tool, unsupported } from './checks.ts';
import { buildStep, chooseImage, IMAGE_OPTION } from './image.ts';
import { cannotMask, denialsThatMatter, planMounts } from './mounts.ts';
import { parsePorts } from './oci.ts';
import { CERTS_INSIDE, WAY_OUT_SCRIPT, wayOutEnv, WAY_OUT_PORT } from './way-out.ts';

const LABEL = 'smolvm';
const ARCHIVE = 'image.tar';
const SOCKET_INSIDE = '/run/serebro.sock';
/** Listens on the first argument and connects to the second. Each is a port on 127.0.0.1 or the path of a socket. */
export const RELAY =
	"const n=require('net'),[l,c]=process.argv.slice(1),o=a=>/^\\d+$/.test(a)?{host:'127.0.0.1',port:+a}:{path:a};" +
	"n.createServer(a=>{const b=n.connect(o(c)),e=()=>{a.destroy();b.destroy()};a.pipe(b);b.pipe(a);a.on('error',e);b.on('error',e)}).listen(o(l),()=>console.log('ready'))";

/** Runs in the machine: opens the port, waits until it is there, then becomes the agent. */
const INSIDE = `r=$(mktemp) || exit 1
NODE_NO_WARNINGS=1 node -e ${q(RELAY)} ${WAY_OUT_PORT} ${SOCKET_INSIDE} >"$r" &
t=0
until [ -s "$r" ]; do t=$((t + 1)); [ $t -lt 100 ] || { echo "serebro: the way out did not open. The image needs Node.js for it." >&2; exit 1; }; sleep 0.1; done
rm -f "$r"
exec "$@"`;

function compile(spec: SandboxSpec): SandboxPlan {
	const { network, options } = spec;
	const plan = planMounts(spec, { label: LABEL, hide: false, protect: false });
	const { image, dockerfile, block } = chooseImage(spec);
	const blocks = block ? [block] : [];
	const unenforceable = [...plan.unenforceable, ...cannotMask(spec, LABEL)];
	const online = network.mode === 'open' || (network.mode === 'limited' && network.allowed.length > 0);
	const wayOut = !!spec.keyProxy && online;
	const { ports, bad } = parsePorts(options.ports);
	if (bad.length) blocks.push(`Published ports must look like 3000 or 8080:3000, not ${bad.join(', ')}.`);
	const warnings = [...plan.warnings];
	if (ports.length && (wayOut || !online)) warnings.push('Published ports are not opened: the machine has no network of its own.');
	for (const m of plan.mounts) {
		if (/[:\n]/.test(m.path)) blocks.push(`${m.path} has a character ${LABEL} cannot take in a path (a colon or a line break).`);
		else if (spec.stat(m.path) === 'file') blocks.push(`${m.path} is a file, and ${LABEL} can only share folders. Share the folder it is in, or remove it.`);
	}
	const number = (v: string | undefined, what: string) => {
		if (!v) return [];
		if (!/^\d+$/.test(v)) blocks.push(`${what} must be a whole number.`);
		return [v];
	};
	const denied = online && !wayOut ? denialsThatMatter(network) : [];
	if (denied.length) unenforceable.push(`${denied.join(', ')} cannot be blocked: ${LABEL} has no list of blocked websites.`);

	const net =
		!online || wayOut
			? []
			: [
					'--net',
					// Without it the machine can reach this one's localhost, Serebro included, and your network.
					'--block-private',
					...(network.mode === 'limited'
						? // Also by the name in each request: many sites share one address.
							['--enforce-sni', ...network.allowed.flatMap((h) => ['--allow-host-pattern', h])]
						: []),
					...ports.flatMap((p) => ['--port', `127.0.0.1:${p.includes(':') ? p : `${p}:${p}`}`])
				];
	const args = [
		'--image',
		dockerfile ? path.join(spec.dir, ARCHIVE) : image || 'IMAGE',
		'--workdir',
		spec.workspace,
		...plan.mounts.flatMap((m) => ['--volume', `${m.path}:${m.path}${m.kind === 'ro' ? ':ro' : ''}`]),
		...number(options.cpus, 'CPU limit').flatMap((v) => ['--cpus', v]),
		...number(options.memory, 'Memory limit').flatMap((v) => ['--mem', v]),
		...Object.entries({ ...spec.env, ...(wayOut ? Object.fromEntries(wayOutEnv().map((v) => v.split(/=(.*)/s).slice(0, 2))) : {}) }).flatMap(([k, v]) => ['--env', `${k}=${v}`]),
		// By name only, so the values never show up in the process list.
		...[...new Set([...spec.credentials.direct, ...(spec.keyProxy?.names ?? [])])].flatMap((n) => ['--secret-env', `${n}=${n}`]),
		...net
	];
	const files: GeneratedFile[] = dockerfile ? [{ name: 'Dockerfile', content: dockerfile }] : [];
	if (wayOut)
		files.push({
			name: WAY_OUT_SCRIPT,
			content: `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Starts a machine without a network. A socket to the credential manager is its only connection.
set -u
mode=$1
shift
certs=\${SSL_CERT_FILE%/*}
# In the system's temp folder: the path of a socket can only be about 100 characters long.
dir=$(mktemp -d /tmp/serebro-XXXXXX) || exit 1
relay=
trap '[ -n "$relay" ] && kill "$relay" 2>/dev/null; rm -f "$dir/s"; rmdir "$dir"' EXIT
trap 'exit 143' TERM HUP INT
NODE_NO_WARNINGS=1 ${line(process.execPath, '-e', RELAY)} "$dir/s" "\${SEREBRO_KEY_PROXY##*:}" >/dev/null &
relay=$!
tries=0
until [ -S "$dir/s" ]; do
	tries=$((tries + 1))
	[ $tries -lt 100 ] || { echo 'serebro: the way out did not open' >&2; exit 1; }
	sleep 0.05
done
smolvm machine run "$mode" --mount-socket "$dir/s:${SOCKET_INSIDE}" --volume "$certs:${CERTS_INSIDE}:ro" ${line(...args)} -- /bin/sh -c ${q(INSIDE)} sh "$@"
`
		});
	const run = (mode: string) => (wayOut ? line('/bin/sh', path.join(spec.dir, WAY_OUT_SCRIPT), mode) : line('smolvm', 'machine', 'run', mode, ...args, '--'));
	return {
		settings: { arguments: args },
		files,
		unenforceable,
		blocks,
		warnings,
		dropped: plan.dropped,
		denyWrite: plan.denyWrite,
		createDirs: plan.createDirs,
		mustBeMissing: plan.mustBeMissing,
		filesNote: 'Nothing else from this machine is in the virtual machine. The agent has its own home folder there. Your own config and logins are not in it.',
		networkNote: wayOut
			? 'The virtual machine has no network, only one way out: the credential manager. It refuses every other website, this machine and other devices on your network.'
			: online
				? 'This machine and other devices on your network cannot be reached.'
				: 'The virtual machine has no network at all.',
		exec: `${run('-i')} /bin/sh -c`,
		launch: {
			setup: dockerfile
				? [
						buildStep('docker', image, path.join(spec.dir, 'Dockerfile')),
						{ title: 'Hand the image to smolvm', command: `docker save -o ${q(path.join(spec.dir, ARCHIVE))} ${q(image)}` }
					]
				: [],
			run: `${run('-it')} ${line(...spec.argv)}`,
			notes: [
				...(dockerfile ? ['The image is built with Docker. To do without Docker, set "Image" to one that has the agent installed.'] : []),
				...(wayOut && !dockerfile ? ['An image of your own must have Node.js: the way out runs on it.'] : [])
			]
		}
	};
}

export const smolvm: SandboxPlugin = {
	id: 'smolvm',
	label: LABEL,
	vendor: 'smol machines',
	homepage: 'https://github.com/smol-machines/smolvm',
	kind: 'microvm',
	platforms: ['linux', 'darwin'],
	summary: 'A small virtual machine with its own kernel, thrown away after each run. It starts in under a second and has no network unless you allow it.',
	capabilities: {
		write: { support: 'yes' },
		reads: { support: 'yes', note: 'Always' },
		hide: { support: 'no', note: 'Shares whole folders' },
		protect: { support: 'no', note: 'Shares whole folders' },
		offline: { support: 'yes' },
		domains: { support: 'yes', note: 'No list of blocked ones without a credential manager' },
		masking: { support: 'no', note: 'Only with a credential manager. Its own way is not set up by Serebro.' },
		ports: { support: 'yes', note: 'Not together with a credential manager' },
		home: { support: 'no', note: 'Its own home folder' }
	},
	traits: { reads: 'listed', home: 'own', processes: 'hidden', lan: 'blocked', project: 'live', tools: 'image' },
	keyProxy: 'only-way-out',
	options: [
		IMAGE_OPTION,
		{ id: 'ports', label: 'Published ports', type: 'text', default: '', placeholder: '3000, 8080:80', help: 'Ports inside the sandbox to open on this machine (localhost only).' },
		{ id: 'memory', label: 'Memory limit (MiB)', type: 'text', default: '', placeholder: '4096' },
		{ id: 'cpus', label: 'CPU limit', type: 'text', default: '', placeholder: '4' }
	],
	quirks: ['It cannot share a single file, or protect one inside a folder it shares.', 'On Linux it needs KVM, which most cloud machines do not have.'],
	readOnlyProject: true,
	settingsLabel: 'smolvm arguments',
	verified: 'docs',
	checks(platform) {
		if (platform !== 'linux' && platform !== 'darwin') return unsupported(platform, 'Run Serebro inside WSL2.');
		return [tool('smolvm', 'smolvm', 'Install it from https://github.com/smol-machines/smolvm')];
	},
	compile
};
