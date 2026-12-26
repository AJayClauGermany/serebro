// Containers: Docker, Podman and Apple's `container`. All three take nearly the same
// command line, so one compiler serves them and each entry only states what differs.
//
// The project and the agent's config folder are mounted at the paths they have on this
// machine, so logins, project settings and absolute paths keep working inside.

import path from 'node:path';
import type { SystemCheck, Traits } from '#lib/types.ts';
import type { GeneratedFile, SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line } from '../shell.ts';
import { answersTo, tool, unsupported } from './checks.ts';
import { buildStep, chooseImage, IMAGE_OPTION } from './image.ts';
import { cannotMask, isInside, onOffNetwork, planMounts, type Mount } from './mounts.ts';
import { BEHIND, CERTS_INSIDE, WAY_OUT_SCRIPT, wayOutEnv, wayOutScript, wayOutSetup } from './way-out.ts';

interface Engine {
	bin: 'docker' | 'podman' | 'container';
	label: string;
	/** Turn the network off with `--network none`. */
	canCutNetwork: boolean;
}

const EMPTY_FILE = 'empty';

function mountArgs(m: Mount, dir: string): string[] {
	switch (m.kind) {
		case 'rw':
			return ['--mount', `type=bind,source=${m.path},target=${m.path}`];
		case 'ro':
			return ['--mount', `type=bind,source=${m.path},target=${m.path},readonly`];
		case 'hide-dir':
			return ['--tmpfs', m.path];
		case 'hide-file':
			return ['--mount', `type=bind,source=${path.join(dir, EMPTY_FILE)},target=${m.path},readonly`];
	}
}

export function parsePorts(text: string | undefined): { ports: string[]; bad: string[] } {
	const parts = (text ?? '').split(/[\s,]+/).filter(Boolean);
	const ok = (p: string) => /^\d{1,5}(:\d{1,5})?$/.test(p) && p.split(':').every((n) => +n > 0 && +n < 65536);
	return { ports: parts.filter(ok), bad: parts.filter((p) => !ok(p)) };
}

function compile(engine: Engine, spec: SandboxSpec): SandboxPlan {
	const { label, bin } = engine;
	const { options } = spec;
	// Behind a credential manager the container has no network, and one way out that filters.
	const online = spec.network.mode !== 'none' && (spec.network.mode === 'open' || spec.network.allowed.length > 0);
	const wayOut = !!spec.keyProxy && online && bin !== 'container';
	const net = wayOut ? { off: false, unenforceable: [] } : onOffNetwork(spec, label, bin !== 'container');
	const plan = planMounts(spec, { label, hide: true, protect: true, reopen: true });
	const { image, dockerfile, block } = chooseImage(spec);
	const blocks = block ? [block] : [];
	const warnings = [...plan.warnings];
	const unenforceable = [...plan.unenforceable, ...net.unenforceable, ...cannotMask(spec, label)];
	if (net.off && !net.unenforceable.length && !engine.canCutNetwork)
		unenforceable.push(`The network cannot be turned off: ${label} has no documented way to do that.`);

	// `--mount` separates its parts with commas and has no way to escape one.
	for (const m of plan.mounts) if (/[,"\n]/.test(m.path)) blocks.push(`${m.path} has a character ${label} cannot take in a path (a comma, a quote or a line break).`);

	const { ports, bad } = parsePorts(options.ports);
	if (bad.length) blocks.push(`Published ports must look like 3000 or 8080:3000, not ${bad.join(', ')}.`);
	if (ports.length && net.off) warnings.push('Published ports do nothing while the network is off.');
	if (ports.length && wayOut) warnings.push('Published ports are not opened: behind a credential manager the container has no network of its own.');
	if (wayOut && options.runtime) blocks.push('gVisor and Kata keep the network to themselves, so the agent could not reach the credential manager. Use the default runtime, or let the sandbox handle the keys.');

	const uid = process.getuid?.() ?? 0;
	const gid = process.getgid?.() ?? 0;
	const linux = spec.platform === 'linux';
	const files: GeneratedFile[] = [];
	const args: string[] = ['--init', '--workdir', spec.workspace];
	if (bin !== 'container') {
		if (!wayOut) args.push('--hostname', 'sandbox');
		args.push('--label', `serebro=${spec.name}`, '--security-opt', 'no-new-privileges');
		if (options.runtime) args.push('--runtime', options.runtime);
	}
	args.push('--cap-drop', 'ALL');
	if (bin === 'podman') {
		// Files on an SELinux machine keep their labels: relabelling a home folder breaks other programs.
		args.push('--security-opt', 'label=disable');
		if (uid !== 0) args.push('--userns', 'keep-id');
	} else if (linux) {
		args.push('--user', `${uid}:${gid}`);
	} else {
		// Desktop virtual machines map file ownership themselves. 1000 is the image's own user.
		args.push('--user', '1000:1000');
	}
	if (net.off) {
		if (engine.canCutNetwork) args.push('--network', 'none');
	} else if (!wayOut) for (const p of ports) args.push('--publish', `127.0.0.1:${p.includes(':') ? p : `${p}:${p}`}`);
	if (options.memory) args.push('--memory', options.memory);
	if (options.cpus) args.push('--cpus', options.cpus);

	// An empty, private home folder with the granted parts of the real one mounted inside.
	if (!plan.mounts.some((m) => isInside(spec.home, m.path))) args.push('--tmpfs', bin === 'container' ? spec.home : `${spec.home}:exec,mode=1777`);
	if (bin === 'docker' && linux && uid !== 0 && uid !== 1000) {
		// Many programs refuse to run as a user the image has never heard of.
		const passwd = 'passwd';
		files.push({
			name: passwd,
			content: `root:x:0:0:root:/root:/bin/bash\nuser:x:${uid}:${gid}:user:${spec.home}:/bin/bash\n`
		});
		args.push('--mount', `type=bind,source=${path.join(spec.dir, passwd)},target=/etc/passwd,readonly`);
	}
	for (const m of plan.mounts) args.push(...mountArgs(m, spec.dir));
	if (plan.mounts.some((m) => m.kind === 'hide-file')) files.push({ name: EMPTY_FILE, content: '' });

	const env: Record<string, string> = { ...spec.env, HOME: spec.home };
	for (const [k, v] of Object.entries(env)) args.push('--env', `${k}=${v}`);
	// By name only, so the values never show up in the process list.
	args.push('--env', 'TERM', ...[...new Set([...spec.credentials.direct, ...(spec.keyProxy?.names ?? []), ...(wayOut ? wayOutEnv() : [])])].flatMap((v) => ['--env', v]));

	if (!net.off && spec.platform === 'darwin' && bin !== 'container')
		warnings.push("With the network open, the agent can also reach services on this machine's localhost through host.docker.internal, including Serebro itself.");
	if (dockerfile) files.unshift({ name: 'Dockerfile', content: dockerfile });
	const direct = (mode: string) => line(bin, 'run', '--rm', mode, ...args, image || 'IMAGE');
	if (wayOut)
		files.push({
			name: WAY_OUT_SCRIPT,
			content: wayOutScript({
				engine: bin,
				name: spec.name,
				platform: spec.platform,
				command: `${bin} run --rm "$mode" --network "container:$out" --label "${BEHIND}=$out" --mount "type=bind,source=$certs,target=${CERTS_INSIDE},readonly" ${line(...args, image || 'IMAGE')}`
			})
		});
	const run = wayOut ? (mode: string) => line('/bin/sh', path.join(spec.dir, WAY_OUT_SCRIPT), mode) : direct;
	return {
		settings: { image: image || null, ...(dockerfile ? { dockerfile: dockerfile.trimEnd().split('\n') } : {}), arguments: pairs(args) },
		files,
		unenforceable,
		blocks,
		warnings,
		dropped: plan.dropped,
		denyWrite: plan.denyWrite,
		createDirs: plan.createDirs,
		mustBeMissing: plan.mustBeMissing,
		filesNote: `Nothing else from this machine is in the container. The rest of what the agent sees comes from the image, and its changes there are thrown away when it stops.`,
		networkNote: wayOut
			? 'The container has no network of its own, only one way out: the credential manager. It refuses every other website, this machine and other devices on your network.'
			: net.off
			? 'The container has no network at all.'
			: 'The container can reach any website, and other devices on your network.',
		exec: `${run('-i')} /bin/sh -c`,
		launch: {
			setup: [...(dockerfile ? [buildStep(bin, image, path.join(spec.dir, 'Dockerfile'))] : []), ...(wayOut ? [wayOutSetup(bin)] : [])],
			run: `${run('-it')} ${line(...spec.argv)}`
		}
	};
}

/** `['--a', 'x', '--b']` as `['--a x', '--b']`, for reading. */
function pairs(args: string[]) {
	const out: string[] = [];
	for (const a of args) {
		if (a.startsWith('--') || !out.length || out[out.length - 1].includes(' ')) out.push(a);
		else out[out.length - 1] += ` ${a}`;
	}
	return out;
}

const LIMIT_OPTIONS = [
	{ id: 'ports', label: 'Published ports', type: 'text' as const, default: '', placeholder: '3000, 8080:80', help: 'Ports inside the sandbox to open on this machine (localhost only).' },
	{ id: 'memory', label: 'Memory limit', type: 'text' as const, default: '', placeholder: '4g' },
	{ id: 'cpus', label: 'CPU limit', type: 'text' as const, default: '', placeholder: '2' }
];

const capabilities = (over: Partial<SandboxPlugin['capabilities']> = {}): SandboxPlugin['capabilities'] => ({
	write: { support: 'yes' },
	reads: { support: 'yes', note: 'Always' },
	hide: { support: 'yes', note: 'Paths that exist when it starts' },
	protect: { support: 'yes', note: 'Paths that exist when it starts.' },
	offline: { support: 'yes' },
	domains: { support: 'no', note: 'The network is on or off. A list needs a credential manager.' },
	masking: { support: 'no', note: 'Only with a credential manager' },
	ports: { support: 'yes', note: 'Not together with a credential manager' },
	home: { support: 'yes', note: 'Logins kept in files. A login in the macOS keychain does not carry over.' },
	...over
});

const TRAITS_OF_A_CONTAINER: Traits = { reads: 'listed', home: 'host', processes: 'hidden', lan: 'reachable', project: 'live', tools: 'image' };

const quirks = [
	'The agent runs from an image, so tools installed on this machine are not there. Add them with an image of your own.',
	'File rules are read when you prepare the sandbox. Prepare it again after adding a file you want hidden.'
];

export const docker: SandboxPlugin = {
	id: 'docker',
	label: 'Docker',
	vendor: 'Docker',
	homepage: 'https://docs.docker.com/engine/',
	kind: 'container',
	platforms: ['linux', 'darwin'],
	summary: 'The agent runs in a container that has only the folders you grant. Add gVisor or Kata as the runtime for a stronger wall.',
	capabilities: capabilities(),
	traits: TRAITS_OF_A_CONTAINER,
	keyProxy: 'only-way-out',
	options: [
		IMAGE_OPTION,
		{
			id: 'runtime',
			label: 'Runtime',
			type: 'select',
			default: '',
			help: 'gVisor and Kata put a second kernel between the agent and this machine. They must already be set up in Docker.',
			choices: [
				{ value: '', label: "Docker's default" },
				{ value: 'runsc', label: 'gVisor (runsc)' },
				{ value: 'kata-runtime', label: 'Kata Containers (kata-runtime)' }
			]
		},
		...LIMIT_OPTIONS
	],
	quirks,
	readOnlyProject: true,
	settingsLabel: 'docker run arguments',
	verified: 'run',
	checks(platform): SystemCheck[] {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		const cli = tool('docker', 'docker', 'Install Docker: https://docs.docker.com/get-started/get-docker/');
		if (!cli.ok) return [cli];
		return [cli, answersTo('Docker is running', ['docker', 'version', '--format', '{{.Server.Version}}'], 'Start Docker, and make sure your user may use it')];
	},
	compile: (spec) => compile({ bin: 'docker', label: 'Docker', canCutNetwork: true }, spec)
};

export const podman: SandboxPlugin = {
	id: 'podman',
	label: 'Podman',
	vendor: 'Red Hat',
	homepage: 'https://podman.io',
	kind: 'container',
	platforms: ['linux', 'darwin'],
	summary: 'Like Docker, without a background service and without root.',
	capabilities: capabilities(),
	traits: TRAITS_OF_A_CONTAINER,
	keyProxy: 'only-way-out',
	options: [IMAGE_OPTION, ...LIMIT_OPTIONS],
	quirks: [...quirks, 'On SELinux machines its label separation is turned off for this container, because relabelling your home folder would break other programs.'],
	readOnlyProject: true,
	settingsLabel: 'podman run arguments',
	verified: 'run',
	checks(platform) {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		const cli = tool('podman', 'podman', 'Install Podman: https://podman.io/docs/installation');
		return cli.ok ? [cli, answersTo('Podman works', ['podman', 'version', '--format', '{{.Client.Version}}'], 'Run `podman info` to see what is wrong')] : [cli];
	},
	compile: (spec) => compile({ bin: 'podman', label: 'Podman', canCutNetwork: true }, spec)
};

export const appleContainer: SandboxPlugin = {
	id: 'apple-container',
	label: 'Apple container',
	vendor: 'Apple',
	homepage: 'https://github.com/apple/container',
	kind: 'microvm',
	platforms: ['darwin'],
	summary: "Apple's own container tool. Each container gets its own small virtual machine.",
	capabilities: capabilities({
		offline: { support: 'no', note: 'No documented way to turn it off' },
		domains: { support: 'no', note: 'The network cannot be limited' },
		masking: { support: 'no' },
		ports: { support: 'yes' }
	}),
	traits: TRAITS_OF_A_CONTAINER,
	options: [IMAGE_OPTION, ...LIMIT_OPTIONS],
	quirks: [...quirks, 'Needs a Mac with Apple silicon and macOS 26.'],
	readOnlyProject: true,
	settingsLabel: 'container run arguments',
	verified: 'docs',
	checks(platform) {
		if (platform !== 'darwin') return unsupported(platform, 'Apple container runs on macOS only.');
		const cli = tool('container', 'container', 'Install it from https://github.com/apple/container/releases');
		return cli.ok ? [cli, answersTo('The container service is running', ['container', 'system', 'status'], 'container system start')] : [cli];
	},
	compile: (spec) => compile({ bin: 'container', label: 'Apple container', canCutNetwork: false }, spec)
};
