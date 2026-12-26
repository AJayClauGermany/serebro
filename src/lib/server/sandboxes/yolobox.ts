// yolobox: a ready-made container image with the common agents in it, started through Docker.
// https://github.com/finbarr/yolobox
//
// yolobox reads settings from the project folder (.yolobox.toml), which can mount your whole disk
// and Docker's socket. The agent can write there, so it could let itself out the next time. That
// is why it is started from an empty folder with a settings folder of its own, and the project is
// mounted like any other.

import path from 'node:path';
import type { SystemCheck } from '#lib/types.ts';
import type { GeneratedFile, SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line, q } from '../shell.ts';
import { answersTo, tool, unsupported } from './checks.ts';
import { cannotMask, onOffNetwork, planMounts } from './mounts.ts';
import { BEHIND, CERTS_INSIDE, WAY_OUT_SCRIPT, wayOutEnv, wayOutScript, wayOutSetup } from './way-out.ts';

const LABEL = 'yolobox';
const SCRIPT = 'yolobox.sh';
const EMPTY_FILE = 'empty';
/** Agents in its image. */
const AGENTS = ['claude', 'codex', 'gemini', 'opencode', 'copilot', 'pi'];

function compile(spec: SandboxSpec): SandboxPlan {
	const { options, harness, network } = spec;
	const plan = planMounts(spec, { label: LABEL, hide: true, protect: true, reopen: true });
	const wayOut = !!spec.keyProxy && network.mode === 'limited' && network.allowed.length > 0;
	const net = wayOut ? { off: false, unenforceable: [] } : onOffNetwork(spec, LABEL, true);
	const blocks: string[] = [];
	const warnings = [...plan.warnings];
	for (const m of plan.mounts) if (/[:\n]/.test(m.path)) blocks.push(`${m.path} has a character ${LABEL} cannot take in a path (a colon or a line break).`);
	if (!AGENTS.includes(harness.binary) && !options.image)
		blocks.push(`${harness.label} is not in yolobox's image. It has Claude Code, Codex, Gemini, OpenCode, Copilot and Pi. Set "Image" to one based on it that has \`${harness.binary}\`.`);
	if (spec.platform === 'linux' && process.getuid?.() === 0)
		warnings.push('Serebro runs as root, and the agent in yolobox does not. If the project belongs to root, the agent can only change it with sudo.');

	const fixed = [
		'--runtime', 'docker',
		'--no-project',
		'--no-env-passthrough',
		// Whether the agent asks first is set in Serebro.
		'--no-yolo',
		...(options.image ? ['--image', options.image] : []),
		...(options.memory ? ['--memory', options.memory] : []),
		...(options.cpus ? ['--cpus', options.cpus] : []),
		...(net.off ? ['--no-network'] : []),
		'--runtime-arg', `--workdir=${spec.workspace}`,
		'--runtime-arg', `--label=serebro=${spec.name}`,
		...plan.mounts.flatMap((m) => {
			switch (m.kind) {
				case 'rw':
					return ['--mount', `${m.path}:${m.path}`];
				case 'ro':
					return ['--mount', `${m.path}:${m.path}:ro`];
				case 'hide-dir':
					return ['--runtime-arg', `--tmpfs=${m.path}`];
				case 'hide-file':
					return ['--mount', `${path.join(spec.dir, EMPTY_FILE)}:${m.path}:ro`];
			}
		}),
		...Object.entries(spec.env).flatMap(([k, v]) => ['--env', `${k}=${v}`]),
		// By name only, so the values never show up in the process list.
		...[...new Set(['TERM', ...spec.credentials.direct, ...(spec.keyProxy?.names ?? []), ...(wayOut ? wayOutEnv() : [])])].flatMap((v) => ['--env', v])
	];
	const own = path.join(spec.dir, LABEL);
	const start = line('/bin/sh', path.join(spec.dir, SCRIPT));
	const files: GeneratedFile[] = [
		{
			name: SCRIPT,
			content: `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Starts yolobox from an empty folder, so no settings file in the project can change these.
mkdir -p ${q(own)} && cd ${q(own)} || exit 1
export XDG_CONFIG_HOME=${q(own)}
# Its user gets the number of the owner of the folder it starts in. Here that should be the project's.
owner=$(ls -nd ${q(spec.workspace)}) || exit 1
uid=$(echo "$owner" | awk '{ print $3 }')
gid=$(echo "$owner" | awk '{ print $4 }')
exec ${line('yolobox', 'run', ...fixed)} --env "YOLOBOX_HOST_UID=$uid" --env "YOLOBOX_HOST_GID=$gid" "$@"
`
		}
	];
	if (plan.mounts.some((m) => m.kind === 'hide-file')) files.push({ name: EMPTY_FILE, content: '' });
	if (wayOut)
		files.push({
			name: WAY_OUT_SCRIPT,
			content: wayOutScript({ engine: 'docker', name: spec.name, platform: spec.platform, command: `${start} --network "container:$out" --runtime-arg "--label=${BEHIND}=$out" --mount "$certs:${CERTS_INSIDE}:ro"` })
		});
	// yolobox finds out by itself whether there is a terminal, so the first argument says nothing.
	const run = wayOut ? line('/bin/sh', path.join(spec.dir, WAY_OUT_SCRIPT), '-') : start;
	return {
		settings: { arguments: fixed },
		files,
		unenforceable: [...plan.unenforceable, ...net.unenforceable, ...cannotMask(spec, LABEL)],
		blocks,
		warnings,
		dropped: plan.dropped,
		denyWrite: plan.denyWrite,
		createDirs: plan.createDirs,
		mustBeMissing: plan.mustBeMissing,
		filesNote: 'Nothing else from this machine is in the container. The agent has its own home folder there, which yolobox keeps and shares between all its boxes.',
		networkNote: wayOut
			? 'The container has no network of its own, only one way out: the credential manager. It refuses every other website, this machine and other devices on your network.'
			: net.off
				? 'The container has no network at all.'
				: 'The container can reach any website, and other devices on your network.',
		exec: `${run} /bin/sh -c`,
		launch: { setup: wayOut ? [wayOutSetup('docker')] : [], run: `${run} ${line(...spec.argv)}` }
	};
}

export const yolobox: SandboxPlugin = {
	id: 'yolobox',
	label: LABEL,
	vendor: 'Finbarr Taylor',
	homepage: 'https://github.com/finbarr/yolobox',
	kind: 'container',
	platforms: ['linux', 'darwin'],
	summary: 'A Docker container with the common agents and tools already in it. The agent can install more: it may become root inside.',
	capabilities: {
		write: { support: 'yes' },
		reads: { support: 'yes', note: 'Always' },
		hide: { support: 'yes', note: 'Paths that exist when it starts' },
		protect: { support: 'yes', note: 'Paths that exist when it starts' },
		offline: { support: 'yes' },
		domains: { support: 'no', note: 'The network is on or off. A list needs a credential manager.' },
		masking: { support: 'no', note: 'Only with a credential manager' },
		ports: { support: 'no', note: 'Ports are not opened on this machine' },
		home: { support: 'no', note: 'Its own home folder, kept between runs' }
	},
	traits: { reads: 'listed', home: 'own', processes: 'hidden', lan: 'reachable', project: 'live', tools: 'image' },
	keyProxy: 'only-way-out',
	options: [
		{ id: 'image', label: 'Image', type: 'text', default: '', placeholder: "yolobox's own", help: 'An image of your own must be based on that of yolobox.' },
		{ id: 'memory', label: 'Memory limit', type: 'text', default: '', placeholder: '8g' },
		{ id: 'cpus', label: 'CPU limit', type: 'text', default: '', placeholder: '4' }
	],
	quirks: [
		'All yolobox containers share one home folder, so an agent can leave something there for the next one, also from another project.',
		'Its settings files, your own included, are not used. Everything is set in Serebro.',
		'The image is large: 2.3 GB to download.'
	],
	readOnlyProject: true,
	settingsLabel: 'yolobox arguments',
	verified: 'run',
	checks(platform): SystemCheck[] {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		const cli = tool('yolobox', 'yolobox', 'brew install finbarr/tap/yolobox   # or see https://github.com/finbarr/yolobox');
		const docker = tool('docker', 'docker', 'Install Docker: https://docs.docker.com/get-started/get-docker/');
		return [cli, docker, ...(docker.ok ? [answersTo('Docker is running', ['docker', 'version', '--format', '{{.Server.Version}}'], 'Start Docker, and make sure your user may use it')] : [])];
	},
	compile
};
