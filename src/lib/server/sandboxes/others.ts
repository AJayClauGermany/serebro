// asb (a thin wrapper around Docker, Podman or native sandboxing) and Vercel Sandbox (cloud).

import path from 'node:path';
import type { ImportedRules } from '#lib/types.ts';
import type { SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line, q } from '../shell.ts';
import { tool, unsupported } from './checks.ts';
import { cannotMask, denialsThatMatter, isInside, onOffNetwork, planMounts } from './mounts.ts';

const npmPackages = (spec: SandboxSpec) => (spec.harness.install && 'npm' in spec.harness.install ? spec.harness.install.npm : null);

// ---------- asb ----------

/** Folders asb always shares from your home, whatever you ask for. */
const ASB_HOME = ['.config', '.claude', '.codex', '.gemini', '.grok'];

function compileAsb(spec: SandboxSpec): SandboxPlan {
	const label = 'asb';
	const plan = planMounts(spec, { label, hide: false, protect: false });
	const net = onOffNetwork(spec, label);
	const pkg = npmPackages(spec);
	const blocks = pkg ? [] : [`asb starts agents with npx, and ${spec.harness.label} is not an npm package.`];
	if (spec.credentials.direct.length)
		blocks.push(`asb cannot be given keys (${spec.credentials.direct.join(', ')}). It shares the agent's own config folder instead: log in once outside, then remove the key here.`);
	const always = ASB_HOME.map((d) => path.join(spec.home, d));
	const exposed = spec.files.denyRead.filter((e) => {
		const p = spec.resolve(e.value);
		return spec.stat(p) !== null && always.some((d) => isInside(p, d));
	});
	const mounts = plan.mounts.filter((m) => m.path !== spec.workspace && !always.includes(m.path) && m.path !== path.join(spec.home, '.claude.json'));
	const args = [
		'--mode',
		spec.options.mode || 'docker',
		'--directory',
		spec.workspace,
		// Off, or asb would hand the project's .env to the agent as variables.
		'--load-env=false',
		...(net.off ? ['--no-network'] : []),
		...mounts.flatMap((m) => [m.kind === 'ro' ? '--mount-ro' : '--mount-rw', m.path]),
		...(spec.options.image ? ['--custom-docker-image', spec.options.image] : [])
	];
	return {
		settings: { arguments: args },
		files: [],
		unenforceable: [
			...plan.unenforceable,
			...exposed.map((e) => `"${e.value}" cannot be hidden: asb always shares ${always.find((d) => isInside(spec.resolve(e.value), d))} with the agent.`),
			...net.unenforceable,
			...cannotMask(spec, label)
		],
		blocks,
		warnings: [...plan.warnings, ...(net.off ? ['npx needs the network to download the agent the first time. Start it once with the network open.'] : [])],
		dropped: plan.dropped,
		denyWrite: plan.denyWrite,
		readWrite: always.map((value) => ({ value, source: 'runtime' as const, note: 'Always shared by asb' })),
		mustBeMissing: plan.mustBeMissing,
		filesNote: 'Nothing else from this machine is in the container.',
		launch: { run: `asb ${line(...args, 'npx', pkg?.at(-1) ?? 'PACKAGE', ...spec.argv.slice(1))}` }
	};
}

export const asb: SandboxPlugin = {
	id: 'asb',
	label: 'asb (amazing-sandbox)',
	vendor: 'Ashish Bhatia',
	homepage: 'https://github.com/ashishb/amazing-sandbox',
	kind: 'container',
	platforms: ['linux', 'darwin'],
	summary: 'A one-word wrapper that runs an npm-based agent in Docker or Podman, with your existing login.',
	capabilities: {
		write: { support: 'yes', note: 'Always shares ~/.config too' },
		reads: { support: 'yes', note: 'Always, but shares ~/.config' },
		hide: { support: 'no', note: 'Shares whole folders' },
		protect: { support: 'no', note: 'Shares whole folders' },
		offline: { support: 'yes' },
		domains: { support: 'no', note: 'The network is on or off' },
		masking: { support: 'no' },
		ports: { support: 'no', note: 'Ports are not opened on this machine' },
		home: { support: 'yes' }
	},
	traits: { reads: 'listed', home: 'host', processes: 'hidden', lan: 'reachable', project: 'live', tools: 'image' },
	options: [
		{ id: 'mode', label: 'Runs on', type: 'select', default: 'docker', choices: [{ value: 'docker', label: 'Docker' }, { value: 'podman', label: 'Podman' }] },
		{ id: 'image', label: 'Image', type: 'text', default: '', placeholder: "asb's own" }
	],
	quirks: ['It shares all of ~/.config with the agent, including logins of other tools. Hidden paths in there stop it from starting.', 'It cannot be given keys. Log the agent in outside the sandbox first.'],
	settingsLabel: 'asb arguments',
	verified: 'docs',
	checks(platform) {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		return [tool('asb', 'asb', 'Install it from https://github.com/ashishb/amazing-sandbox')];
	},
	compile: compileAsb
};

// ---------- Vercel Sandbox ----------

const VERCEL_HOME = '/vercel/sandbox';

function compileVercel(spec: SandboxSpec): SandboxPlan {
	const label = 'Vercel Sandbox';
	const plan = planMounts(spec, { label, hide: false, protect: false });
	const rest = plan.mounts.filter((m) => m.path !== spec.workspace);
	const extra = [...spec.files.readWrite, ...spec.files.allowRead].filter((e) => rest.some((m) => m.path === spec.resolve(e.value))).map((e) => e.value);
	const pkg = npmPackages(spec);
	const { mode, allowed } = spec.network;
	const denied = denialsThatMatter(spec.network);
	const policy = mode === 'open' ? 'allow-all' : mode === 'none' || !allowed.length ? 'deny-all' : { allow: allowed };
	const content = JSON.stringify(policy, null, 2);
	const file = path.join(spec.dir, 'network-policy.json');
	const name = spec.name;
	const folder = `${VERCEL_HOME}/${path.basename(spec.workspace) || 'project'}`;
	const variables = '/tmp/.serebro-env';
	return {
		settings: { networkPolicy: policy, folder },
		files: [{ name: 'network-policy.json', content }],
		unenforceable: [
			...plan.unenforceable,
			...(denied.length ? [`${denied.join(', ')} cannot be blocked: Vercel Sandbox has no list of blocked domains.`] : []),
			...cannotMask(spec, label)
		],
		blocks: pkg ? [] : [`${spec.harness.label} is not an npm package, so Serebro does not know how to install it in Vercel Sandbox.`],
		warnings: [...plan.warnings, ...extra.map((v) => `${v} is not shared: only the project is copied.`), 'Your project is copied to Vercel. Your files change only when you copy the result back.'],
		dropped: [...plan.dropped, ...extra],
		mustBeMissing: plan.mustBeMissing,
		filesNote: "The project is copied to a virtual machine in Vercel's cloud. Nothing else from this machine is there.",
		networkNote: mode === 'open' ? undefined : 'All other network destinations are blocked, by name.',
		launch: {
			setup: [
				{
					title: 'Create the sandbox, install the agent and copy the project (first time only)',
					command: [
						`sandbox ls | grep -qw ${q(name)} || {`,
						`  ${line('sandbox', 'create', '--name', name, '--network-policy', 'allow-all', '--timeout', spec.options.timeout || '1h', ...(spec.options.vcpus ? ['--vcpus', spec.options.vcpus] : []))}`,
						`  ${line('sandbox', 'exec', '--sudo', name, 'npm', 'install', '-g', ...(pkg ?? ['PACKAGE']))}`,
						`  ${line('sandbox', 'cp', '-r', spec.workspace, `${name}:${VERCEL_HOME}`)}`,
						'}'
					].join('\n')
				},
				{ title: 'Apply the network rules', command: line('sandbox', 'config', 'network-policy', name, ...(typeof policy === 'string' ? ['--network-policy', policy] : ['--network-policy-file', file])) },
				// The CLI only takes variables as arguments, where other programs can see them. They go in through a file instead.
				{ title: 'Hand over the variables', command: `${line('sandbox', 'write', '--mode', '600', name, variables)} < ${q(spec.envFile)}` }
			],
			run: line('sandbox', 'exec', '--interactive', '--workdir', folder, name, 'sh', '-c', `. ${variables}; exec "$@"`, 'sh', ...spec.argv),
			notes: [
				`Bring the changes back: ${line('sandbox', 'cp', '-r', `${name}:${folder}`, `${spec.workspace}.from-sandbox`)}`,
				'Vercel charges for running time. The sandbox stops by itself after its time limit.'
			]
		}
	};
}

export function importVercel(text: string): ImportedRules {
	const p = JSON.parse(text) as unknown;
	const none = { reads: 'auto' as const, readWrite: [], denyRead: [], allowRead: [], denyWrite: [] };
	const rules = (mode: 'open' | 'none' | 'limited', allowedDomains: string[], ignored: string[]): ImportedRules => ({
		filesystem: none,
		network: { mode, allowedDomains, deniedDomains: [], allowLocalBinding: true },
		credentials: [],
		options: {},
		ignored
	});
	if (p === 'allow-all') return rules('open', [], []);
	if (p === 'deny-all') return rules('none', [], []);
	if (typeof p !== 'object' || p === null || Array.isArray(p)) throw new Error('Expected "allow-all", "deny-all" or an object with "allow"');
	const { allow, ...rest } = p as Record<string, unknown>;
	const map = typeof allow === 'object' && allow !== null && !Array.isArray(allow) ? (allow as Record<string, unknown[]>) : null;
	const domains = map ? Object.keys(map) : Array.isArray(allow) ? allow.filter((x): x is string => typeof x === 'string') : [];
	const ignored = [...Object.keys(rest), ...Object.entries(map ?? {}).flatMap(([d, r]) => (Array.isArray(r) && r.length ? [`rules for ${d}`] : []))];
	return domains.includes('*') ? rules('open', [], ignored) : rules(domains.length ? 'limited' : 'none', domains, ignored);
}

export const vercel: SandboxPlugin = {
	id: 'vercel',
	label: 'Vercel Sandbox',
	vendor: 'Vercel',
	homepage: 'https://vercel.com/docs/vercel-sandbox',
	kind: 'cloud',
	platforms: ['linux', 'darwin', 'win32'],
	summary: "A virtual machine in Vercel's cloud, working on a copy of your project. Nothing runs on this machine.",
	capabilities: {
		write: { support: 'yes', note: 'A copy of the project' },
		reads: { support: 'yes', note: 'Always' },
		hide: { support: 'no', note: 'Copies the whole project' },
		protect: { support: 'no', note: 'Your own files are never changed directly' },
		offline: { support: 'yes' },
		domains: { support: 'yes' },
		masking: { support: 'no', note: 'Has header rules for this. Not supported by Serebro yet' },
		ports: { support: 'yes', note: 'Inside the sandbox' },
		home: { support: 'no', note: 'Its own home folder' }
	},
	traits: { reads: 'listed', home: 'own', processes: 'hidden', lan: 'blocked', project: 'copy', tools: 'image' },
	options: [
		{ id: 'timeout', label: 'Time limit', type: 'text', default: '1h', placeholder: '1h' },
		{ id: 'vcpus', label: 'CPUs', type: 'text', default: '', placeholder: '4' }
	],
	quirks: ['Needs a Vercel account: run "sandbox login" once.', 'The whole project is uploaded, including files git ignores.'],
	// It works on a copy: your own files never change.
	readOnlyProject: true,
	settingsLabel: 'Vercel Sandbox settings',
	verified: 'docs',
	checks: () => [tool('sandbox', 'sandbox (Vercel Sandbox CLI)', 'npm install -g sandbox')],
	compile: compileVercel,
	import: { label: 'Vercel network policy (JSON)', parse: importVercel }
};
