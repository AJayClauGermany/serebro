// Sandboxes that run the agent in a small virtual machine on this computer: Docker
// Sandboxes, microsandbox, brig and NVIDIA OpenShell. The agent has a home folder of its own
// there, so keys are passed in and logins from this machine are not used.

import path from 'node:path';
import { parse as parseYaml, stringify } from 'yaml';
import type { ImportedRules } from '#lib/types.ts';
import type { SandboxPlan, SandboxPlugin, SandboxSpec } from '../plugins/api.ts';
import { line, q } from '../shell.ts';
import { tool, unsupported } from './checks.ts';
import { buildStep, chooseImage, IMAGE_OPTION } from './image.ts';
import { cannotMask, denialsThatMatter, planMounts } from './mounts.ts';
import { parsePorts } from './oci.ts';

/** Without anchors: not every reader of these files knows them. */
const yaml = (value: unknown) => stringify(value, { aliasDuplicateObjects: false });

const OWN_HOME = 'The agent has its own home folder there. Your own config and logins are not in it.';
const NOTHING_ELSE = 'Nothing else from this machine is in the virtual machine.';

/** Name used for this agent by a sandbox that ships a fixed set of them. */
function agentName(spec: SandboxSpec, id: string, label: string, known: string) {
	const name = spec.harness.sandboxNames?.[id];
	return { name: name ?? 'AGENT', blocks: name ? [] : [`${label} does not include ${spec.harness.label}. It has ${known}.`] };
}

/** Everything a sandbox can share, minus what it cannot. Folders outside the project are dropped when only one can be shared. */
function projectOnly(spec: SandboxSpec, label: string) {
	const plan = planMounts(spec, { label, hide: false, protect: false });
	const rest = plan.mounts.filter((m) => m.path !== spec.workspace);
	const values = [...spec.files.readWrite, ...spec.files.allowRead].filter((e) => rest.some((m) => m.path === spec.resolve(e.value))).map((e) => e.value);
	return {
		plan,
		dropped: [...plan.dropped, ...values],
		warnings: [...plan.warnings, ...values.map((v) => `${v} is not shared: ${label} only takes the project folder.`)]
	};
}

const record = (v: unknown) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, any>) : {});
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const others = (o: Record<string, unknown>, known: string[], prefix = '') => Object.keys(o).filter((k) => !known.includes(k)).map((k) => prefix + k);

function parseDoc(text: string): Record<string, any> {
	const doc = parseYaml(text);
	if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) throw new Error('Expected a YAML document with settings');
	return doc;
}

// ---------- Docker Sandboxes ----------

function compileSbx(spec: SandboxSpec): SandboxPlan {
	const label = 'Docker Sandboxes';
	const { name: agent, blocks } = agentName(spec, 'sbx', label, 'Claude Code, Codex, Copilot, Droid and OpenCode');
	const plan = planMounts(spec, { label, hide: false, protect: true });
	const { mode, allowed } = spec.network;
	const unenforceable = [...plan.unenforceable];
	if (mode === 'limited' && spec.options.globalDeny !== 'true')
		unenforceable.push(
			'The network cannot be limited yet: rules for one sandbox are added to the policy for the whole machine, which allows a set of common sites unless you changed it. Run `sbx policy init deny-all` (or `sbx policy reset` first), then tick "My machine-wide policy is deny-all".'
		);
	const name = spec.name;
	const warnings = [...plan.warnings];
	// The project must come first: the agent starts there.
	const mounts = [...plan.mounts].sort((a, b) => +(b.path === spec.workspace) - +(a.path === spec.workspace));
	for (const m of mounts) if (m.path.includes(':')) blocks.push(`${m.path} has a colon, which ${label} cannot take in a path.`);
	const paths = mounts.map((m) => (m.kind === 'ro' ? `${m.path}:ro` : m.path));
	const envArgs = [...Object.entries(spec.env).flatMap(([k, v]) => ['--env', `${k}=${v}`]), ...spec.credentials.direct.flatMap((n) => ['--env', n])];
	const limits = [...(spec.options.memory ? ['--memory', spec.options.memory] : []), ...(spec.options.cpus ? ['--cpus', spec.options.cpus] : [])];
	const denied = denialsThatMatter(spec.network);
	const create = line('sbx', 'create', '--name', name, ...limits, ...(mode === 'none' ? ['--deny-network', '**'] : denied.flatMap((d) => ['--deny-network', d])), agent, ...paths);
	const setup = [{ title: 'Create the sandbox (first time only)', command: `sbx ls | grep -qw ${q(name)} || ${create}` }];
	if (mode === 'open') setup.push({ title: 'Open the network', command: line('sbx', 'policy', 'allow', 'network', '--sandbox', name, '**') });
	if (mode === 'limited' && allowed.length)
		setup.push({ title: 'Allow these domains', command: line('sbx', 'policy', 'allow', 'network', '--sandbox', name, allowed.join(',')) });
	for (const m of spec.credentials.masked) {
		if (!m.hosts.length) {
			unenforceable.push(`${m.name} cannot be masked without hosts: list the hosts its real value may be sent to.`);
			continue;
		}
		setup.push({
			title: `Store ${m.name} (the agent sees a placeholder)`,
			command: `printf %s "$${m.name}" | ${line('sbx', 'secret', 'set-custom', '--sandbox', name, ...m.hosts.flatMap((h) => ['--host', h]), '--env', m.name, '--value-stdin')}`
		});
	}
	return {
		settings: { agent, shares: paths, network: mode, domains: mode === 'limited' ? allowed : undefined, denied: denied.length ? denied : undefined },
		files: [],
		unenforceable,
		blocks,
		warnings,
		dropped: plan.dropped,
		denyWrite: plan.denyWrite,
		mustBeMissing: plan.mustBeMissing,
		filesNote: `${NOTHING_ELSE} ${OWN_HOME}`,
		networkNote: mode === 'limited' ? "Everything else is blocked by your machine-wide sbx policy." : undefined,
		launch: {
			setup,
			run: line('sbx', 'run', '--name', name, ...envArgs, '--', ...spec.argv.slice(1)),
			notes: [
				`Folders and blocked domains are fixed when the sandbox is created. After changing them, remove it first: ${line('sbx', 'rm', name)}`,
				'Allowed domains are only ever added. Removing one here does not take it back from a sandbox that exists.'
			]
		}
	};
}

export const sbx: SandboxPlugin = {
	id: 'sbx',
	label: 'Docker Sandboxes',
	vendor: 'Docker',
	homepage: 'https://docs.docker.com/ai/sandboxes/',
	kind: 'microvm',
	platforms: ['linux', 'darwin', 'win32'],
	summary: 'A virtual machine per project, made for coding agents. It has its own Docker inside, so the agent can build and run containers.',
	capabilities: {
		write: { support: 'yes' },
		reads: { support: 'yes', note: 'Always' },
		hide: { support: 'no', note: 'Shares whole folders' },
		protect: { support: 'yes', note: 'Paths that exist when it is created' },
		offline: { support: 'yes' },
		domains: { support: 'partial', note: 'Needs a machine-wide deny-all policy' },
		masking: { support: 'yes', note: 'Experimental, for the hosts you list' },
		ports: { support: 'yes' },
		home: { support: 'no', note: 'Its own home folder' }
	},
	traits: { reads: 'listed', home: 'own', processes: 'hidden', project: 'live', tools: 'image' },
	options: [
		{
			id: 'globalDeny',
			label: 'My machine-wide policy is deny-all',
			type: 'boolean',
			default: '',
			help: 'Only with this can the network be limited to your domains. Set it up once with `sbx policy init deny-all`.'
		},
		{ id: 'memory', label: 'Memory limit', type: 'text', default: '', placeholder: '8g' },
		{ id: 'cpus', label: 'CPU limit', type: 'text', default: '', placeholder: '4' }
	],
	quirks: ['It ships its own copies of the agents. Agents it does not include cannot run in it.', 'Run "sbx login" once before the first use.'],
	settingsLabel: 'Docker Sandboxes settings',
	verified: 'docs',
	checks: () => [tool('sbx', 'sbx', 'Install Docker Sandboxes: https://docs.docker.com/ai/sandboxes/')],
	compile: compileSbx
};

// ---------- microsandbox ----------

function compileMicrosandbox(spec: SandboxSpec): SandboxPlan {
	const label = 'microsandbox';
	const plan = planMounts(spec, { label, hide: false, protect: false });
	const { image, dockerfile, block } = chooseImage(spec);
	const blocks = block ? [block] : [];
	const { mode, allowed } = spec.network;
	const { ports, bad } = parsePorts(spec.options.ports);
	if (bad.length) blocks.push(`Published ports must look like 3000 or 8080:3000, not ${bad.join(', ')}.`);
	const denied = denialsThatMatter(spec.network);
	const off = mode === 'none' || (mode === 'limited' && !allowed.length);
	const unenforceable = [...plan.unenforceable];
	const secrets: Record<string, unknown> = {};
	for (const m of spec.credentials.masked) {
		const hosts = m.hosts.length ? m.hosts : allowed;
		if (!hosts.length) unenforceable.push(`${m.name} cannot be masked without hosts: list the hosts its real value may be sent to.`);
		else secrets[m.name] = { value: { env: m.name }, allow: hosts };
	}
	const number = (v: string | undefined, what: string) => {
		if (!v) return undefined;
		if (/^\d+$/.test(v)) return Number(v);
		blocks.push(`${what} must be a whole number.`);
	};
	const cpus = number(spec.options.cpus, 'CPU limit');
	const file = {
		image: image || 'IMAGE',
		...(cpus ? { cpus } : {}),
		...(spec.options.memory ? { memory: spec.options.memory } : {}),
		workdir: spec.workspace,
		// ${NAME} is filled in by msb from its own environment, so the value is not written here.
		env: { ...spec.env, ...Object.fromEntries(spec.credentials.direct.map((n) => [n, `\${${n}}`])) },
		mounts: plan.mounts.map((m) => ({ bind: m.path, target: m.path, ...(m.kind === 'ro' ? { readonly: true } : {}) })),
		network: off
			? 'none'
			: {
					// `public` leaves out this machine and your local network.
					policy: 'public',
					...(mode === 'limited' ? { allow: allowed } : {}),
					...(denied.length ? { deny: denied } : {}),
					...(ports.length ? { ports: ports.map((p) => `127.0.0.1:${p.includes(':') ? p : `${p}:${p}`}`) } : {}),
					// The name in an HTTPS request can only be checked by opening it.
					...(mode === 'limited' ? { tls: { enabled: true } } : {})
				},
		...(Object.keys(secrets).length ? { secrets } : {})
	};
	const content = `# Generated by Serebro. Do not edit: it is rewritten when you prepare the sandbox.\n${yaml(file)}`;
	const settings = path.join(spec.dir, 'Sandboxfile.yaml');
	const run = (...mode: string[]) => line('msb', 'run', '--file', settings, ...mode, '--');
	return {
		settings: content,
		files: [{ name: 'Sandboxfile.yaml', content }, ...(dockerfile ? [{ name: 'Dockerfile', content: dockerfile }] : [])],
		unenforceable,
		blocks,
		warnings: plan.warnings,
		dropped: plan.dropped,
		denyWrite: plan.denyWrite,
		mustBeMissing: plan.mustBeMissing,
		filesNote: `${NOTHING_ELSE} ${OWN_HOME}`,
		networkNote: off ? 'The virtual machine has no network at all.' : 'This machine and other devices on your network cannot be reached.',
		exec: `${run('--no-tty')} /bin/sh -c`,
		launch: {
			setup: dockerfile
				? [
						buildStep('docker', image, path.join(spec.dir, 'Dockerfile')),
						{ title: 'Hand the image to microsandbox', command: `docker save ${q(image)} | msb image load` }
					]
				: [],
			run: `${run('--tty', '--name', spec.name, '--replace')} ${line(...spec.argv)}`,
			notes: dockerfile ? ['The image is built with Docker. To do without Docker, set "Image" to one that has the agent installed.'] : []
		}
	};
}

export function importMicrosandbox(text: string): ImportedRules {
	const doc = parseDoc(text);
	const readWrite: string[] = [];
	const allowRead: string[] = [];
	const ignored = others(doc, ['image', 'cpus', 'memory', 'mounts', 'network', 'secrets', 'workdir']);
	for (const m of Array.isArray(doc.mounts) ? doc.mounts : []) {
		const [source, , opts = ''] = typeof m === 'string' ? m.split(':') : [m?.bind, m?.target, m?.readonly ? 'ro' : ''];
		if (typeof source !== 'string') ignored.push(`mounts (${Object.keys(record(m))[0] ?? 'unknown'})`);
		else (opts.split(',').includes('ro') ? allowRead : readWrite).push(source);
	}
	const n = typeof doc.network === 'string' ? { policy: doc.network } : record(doc.network);
	const allowed = strings(n.allow);
	ignored.push(...others(n, ['policy', 'allow', 'deny', 'ports', 'tls'], 'network.'));
	return {
		filesystem: { reads: 'listed', readWrite, denyRead: [], allowRead, denyWrite: [] },
		network: { mode: n.policy === 'none' ? 'none' : allowed.length ? 'limited' : 'open', allowedDomains: allowed, deniedDomains: strings(n.deny), allowLocalBinding: true },
		credentials: Object.entries(record(doc.secrets)).map(([name, s]) => ({ name, mode: 'masked' as const, injectHosts: strings(record(s).allow) })),
		options: Object.fromEntries((['image', 'cpus', 'memory'] as const).flatMap((k) => (doc[k] ? [[k, String(doc[k])]] : []))),
		ignored
	};
}

export const microsandbox: SandboxPlugin = {
	id: 'microsandbox',
	label: 'microsandbox',
	vendor: 'microsandbox',
	homepage: 'https://microsandbox.dev',
	kind: 'microvm',
	platforms: ['linux', 'darwin'],
	summary: 'A virtual machine that starts in a moment, with website limits and key masking built in.',
	capabilities: {
		write: { support: 'yes' },
		reads: { support: 'yes', note: 'Always' },
		hide: { support: 'no', note: 'Shares whole folders' },
		protect: { support: 'no', note: 'Shares whole folders' },
		offline: { support: 'yes' },
		domains: { support: 'yes' },
		masking: { support: 'yes' },
		ports: { support: 'yes' },
		home: { support: 'no', note: 'Its own home folder' }
	},
	traits: { reads: 'listed', home: 'own', processes: 'hidden', lan: 'blocked', project: 'live', tools: 'image' },
	options: [
		IMAGE_OPTION,
		{ id: 'ports', label: 'Published ports', type: 'text', default: '', placeholder: '3000, 8080:80', help: 'Ports inside the sandbox to open on this machine (localhost only).' },
		{ id: 'memory', label: 'Memory limit', type: 'text', default: '', placeholder: '4G' },
		{ id: 'cpus', label: 'CPUs', type: 'text', default: '', placeholder: '2' }
	],
	quirks: ['Needs hardware virtualization (KVM on Linux, Apple silicon on a Mac).', 'To check website names in HTTPS it opens the connection with its own certificate. Clients that pin certificates refuse that.'],
	readOnlyProject: true,
	settingsLabel: 'Sandboxfile',
	verified: 'config',
	checks(platform) {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		return [tool('msb', 'msb', 'npm install -g microsandbox   # or see https://docs.microsandbox.dev')];
	},
	compile: compileMicrosandbox,
	import: { label: 'Sandboxfile (YAML)', parse: importMicrosandbox }
};

// ---------- brig ----------

function compileBrig(spec: SandboxSpec): SandboxPlan {
	const label = 'brig';
	const { name: agent, blocks } = agentName(spec, 'brig', label, 'Claude Code, Codex, Gemini, Grok, OpenCode and Pi');
	const { plan, dropped, warnings } = projectOnly(spec, label);
	const { mode, allowed } = spec.network;
	const denied = denialsThatMatter(spec.network);
	const off = mode === 'none' || (mode === 'limited' && !allowed.length);
	const usesPolicy = !off && (mode === 'limited' || denied.length > 0);
	const policy = {
		apiVersion: 'brig.sh/v1alpha1',
		kind: 'Policy',
		metadata: { name: spec.name, description: 'Generated by Serebro' },
		spec: {
			egress: {
				default: mode === 'limited' ? 'deny' : 'allow',
				...(mode === 'limited' ? { allow: allowed.map((host) => ({ host })) } : {}),
				...(denied.length ? { deny: denied.map((host) => ({ host })) } : {})
			}
		}
	};
	const { ports, bad } = parsePorts(spec.options.ports);
	if (bad.length) blocks.push(`Published ports must look like 3000 or 8080:3000, not ${bad.join(', ')}.`);
	const content = yaml(policy);
	const file = path.join(spec.dir, 'brig-policy.yaml');
	const forwarded = [...spec.credentials.direct, ...Object.keys(spec.env)];
	const ref = `${agent}@${spec.name}`;
	const args = [ref, spec.workspace, '--network', off ? 'offline' : 'isolated', ...ports.flatMap((p) => ['--publish', p])];
	if (spec.options.memory && !/^\d+$/.test(spec.options.memory)) blocks.push(`Memory must be a number of MB, like 8192, not ${spec.options.memory}.`);
	if (spec.options.memory) args.push('--mem', spec.options.memory);
	return {
		settings: usesPolicy ? content : { network: off ? 'offline' : 'isolated' },
		files: usesPolicy ? [{ name: 'brig-policy.yaml', content }] : [],
		unenforceable: [...plan.unenforceable, ...cannotMask(spec, label)],
		blocks,
		warnings,
		dropped,
		mustBeMissing: plan.mustBeMissing,
		filesNote: `Only the project folder is shared. ${OWN_HOME}`,
		launch: {
			setup: usesPolicy
				? [
						{ title: 'Save the network policy', command: `${line('brig', 'policy', 'create', spec.name, '--force')} < ${q(file)}` },
						{ title: 'Use it for this sandbox', command: line('brig', 'policy', 'attach', spec.name, agent, '-n', spec.name) }
					]
				: [],
			// Brig refuses to run when it cannot enforce an attached policy, so the rules never go missing.
			run: `${forwarded.length ? `env BRIG_FORWARD_ENV=${q(forwarded.join(' '))} BRIG_ALLOW_DENIED=1 ` : ''}${line('brig', 'run', ...args, '--', ...spec.argv.slice(1))}`,
			notes: ['Changing a network rule takes effect after `brig stop`.']
		}
	};
}

export function importBrig(text: string): ImportedRules {
	const doc = parseDoc(text);
	const e = record(record(doc.spec).egress);
	const hosts = (v: unknown) => (Array.isArray(v) ? v : []).map(record);
	const names = (v: unknown) => hosts(v).flatMap((x) => (typeof x.host === 'string' ? [x.host] : []));
	const ranges = [...hosts(e.allow), ...hosts(e.deny)].flatMap((x) => (x.cidr ? [`egress ${x.cidr}`] : []));
	return {
		filesystem: { reads: 'auto', readWrite: [], denyRead: [], allowRead: [], denyWrite: [] },
		network: {
			mode: e.default === 'allow' ? 'open' : names(e.allow).length ? 'limited' : 'none',
			allowedDomains: names(e.allow),
			deniedDomains: names(e.deny),
			allowLocalBinding: true
		},
		credentials: [],
		options: {},
		ignored: [...others(record(doc.spec), ['egress'], 'spec.'), ...ranges]
	};
}

export const brig: SandboxPlugin = {
	id: 'brig',
	label: 'brig',
	vendor: 'brig',
	homepage: 'https://github.com/brig-sh/brig',
	kind: 'microvm',
	platforms: ['linux', 'darwin'],
	summary: 'Runs an agent with only your project, in a virtual machine (macOS) or container (Linux), with a home folder per session.',
	capabilities: {
		write: { support: 'yes', note: 'Only the project folder' },
		reads: { support: 'yes', note: 'Always' },
		hide: { support: 'no', note: 'Shares the whole project' },
		protect: { support: 'no', note: 'Shares the whole project' },
		offline: { support: 'yes' },
		domains: { support: 'yes', note: 'Refuses to run where it cannot enforce them' },
		masking: { support: 'no', note: 'Not supported by Serebro yet' },
		ports: { support: 'yes' },
		home: { support: 'no', note: 'Its own home folder' }
	},
	traits: { reads: 'listed', home: 'own', processes: 'hidden', project: 'live', tools: 'image' },
	options: [
		{ id: 'ports', label: 'Published ports', type: 'text', default: '', placeholder: '3000, 8080:80' },
		{ id: 'memory', label: 'Memory (MB)', type: 'text', default: '', placeholder: '8192' }
	],
	quirks: ['By default it keeps ANTHROPIC_API_KEY out, so Claude Code uses your subscription. Serebro passes a key only if you add one.', 'Use "brig secret import" to bring a login along.'],
	settingsLabel: 'brig policy',
	verified: 'docs',
	checks(platform) {
		if (platform === 'win32') return unsupported(platform, 'brig supports Linux and macOS.');
		return [tool('brig', 'brig', 'Install it from https://github.com/brig-sh/brig')];
	},
	compile: compileBrig,
	import: { label: 'brig policy (YAML)', parse: importBrig }
};

// ---------- NVIDIA OpenShell ----------

const OPENSHELL_READ_ONLY = ['/bin', '/usr', '/lib', '/lib64', '/etc', '/opt', '/proc', '/dev/urandom', '/var/log', '/sys/fs/cgroup'];
const OPENSHELL_READ_WRITE = ['/tmp', '/dev/null'];

function compileOpenShell(spec: SandboxSpec): SandboxPlan {
	const label = 'OpenShell';
	const { plan, dropped, warnings } = projectOnly(spec, label);
	const { image, dockerfile, block } = chooseImage(spec);
	const blocks = block ? [block] : [];
	const { mode, allowed } = spec.network;
	const unenforceable = [...plan.unenforceable, ...cannotMask(spec, label)];
	if (mode === 'open') unenforceable.push('The network cannot be opened completely: OpenShell always needs a list of domains. Choose "Only these websites" under Network.');
	const denied = denialsThatMatter(spec.network);
	if (denied.length) unenforceable.push(`${denied.join(', ')} cannot be blocked inside a wider allowed domain. List the domains you want one by one instead.`);
	const broad = allowed.filter((d) => d.includes('*') && d.split('.').length < 3);
	if (mode === 'limited' && broad.length) blocks.push(`${broad.join(', ')} is too wide for OpenShell: a wildcard needs at least two fixed parts, like *.example.com.`);
	const user = spec.options.user || 'node';
	const folder = `/sandbox/${path.basename(spec.workspace) || 'project'}`;
	const policy = {
		version: 1,
		filesystem_policy: { include_workdir: true, read_only: OPENSHELL_READ_ONLY, read_write: OPENSHELL_READ_WRITE },
		landlock: { compatibility: 'best_effort' },
		process: { run_as_user: user, run_as_group: user },
		network_policies:
			mode === 'limited' && allowed.length
				? { allowed: { endpoints: allowed.map((host) => ({ host, port: 443 })), binaries: [{ path: '/**' }] } }
				: {}
	};
	const content = yaml(policy);
	const file = path.join(spec.dir, 'openshell-policy.yaml');
	const name = spec.name;
	const env = [...Object.entries(spec.env).flatMap(([k, v]) => ['--env', `${k}=${v}`]), ...spec.credentials.direct.flatMap((n) => ['--env-from', n])];
	return {
		settings: content,
		files: [{ name: 'openshell-policy.yaml', content }, ...(dockerfile ? [{ name: 'Dockerfile', content: dockerfile }] : [])],
		unenforceable,
		blocks,
		warnings: [...warnings, 'OpenShell works on a copy of your project. Your files change only when you download the result.'],
		dropped,
		mustBeMissing: plan.mustBeMissing,
		filesNote: `The project is copied in. ${OWN_HOME}`,
		networkNote: 'Allowed domains are open on port 443 (HTTPS) only.',
		launch: {
			setup: [
				...(dockerfile ? [buildStep('docker', image, path.join(spec.dir, 'Dockerfile'))] : []),
				{
					title: 'Create the sandbox and copy the project in (first time only)',
					command: `openshell sandbox get ${q(name)} >/dev/null 2>&1 || ${line('openshell', 'sandbox', 'create', '--name', name, '--from', image || 'IMAGE', '--policy', file, ...env, '--detach', '--upload', `${spec.workspace}:${folder}`)}`
				},
				{ title: 'Apply the current policy', command: line('openshell', 'policy', 'set', name, '--policy', file, '--wait') }
			],
			run: line('openshell', 'sandbox', 'exec', '-n', name, '--workdir', folder, '--', ...spec.argv),
			notes: [
				`Bring the changes back: ${line('openshell', 'sandbox', 'download', name, folder, `${spec.workspace}.from-sandbox`)}`,
				`Start over from your current files: ${line('openshell', 'sandbox', 'delete', name)}`
			]
		}
	};
}

export function importOpenShell(text: string): ImportedRules {
	const doc = parseDoc(text);
	const f = record(doc.filesystem_policy);
	const domains = new Set<string>();
	const ignored = others(doc, ['version', 'filesystem_policy', 'network_policies']);
	for (const [name, rule] of Object.entries(record(doc.network_policies))) {
		for (const e of Array.isArray(rule?.endpoints) ? rule.endpoints : []) {
			if (typeof e?.host === 'string') domains.add(e.host);
			ignored.push(...others(record(e), ['host', 'port', 'ports'], `network_policies.${name}.endpoints.`));
		}
		if (rule?.binaries) ignored.push(`network_policies.${name}.binaries`);
	}
	const mine = (list: unknown) => strings(list).filter((p) => ![...OPENSHELL_READ_ONLY, ...OPENSHELL_READ_WRITE, '/sandbox'].includes(p));
	return {
		filesystem: { reads: 'listed', readWrite: mine(f.read_write), denyRead: [], allowRead: mine(f.read_only), denyWrite: [] },
		network: { mode: domains.size ? 'limited' : 'none', allowedDomains: [...domains], deniedDomains: [], allowLocalBinding: true },
		credentials: [],
		options: {},
		ignored: [...new Set(ignored)]
	};
}

export const openshell: SandboxPlugin = {
	id: 'openshell',
	label: 'OpenShell',
	vendor: 'NVIDIA',
	homepage: 'https://github.com/NVIDIA/OpenShell',
	kind: 'microvm',
	platforms: ['linux', 'darwin'],
	summary: 'Runs agents behind a gateway with a detailed policy, on this machine or a shared one. Works on a copy of your project.',
	capabilities: {
		write: { support: 'yes', note: 'A copy of the project' },
		reads: { support: 'yes', note: 'Always' },
		hide: { support: 'no', note: 'Copies the whole project' },
		protect: { support: 'no', note: 'Your own files are never changed directly' },
		offline: { support: 'yes' },
		domains: { support: 'yes', note: 'HTTPS only' },
		masking: { support: 'no', note: "Has its own providers for this. Not supported by Serebro yet" },
		ports: { support: 'yes' },
		home: { support: 'no', note: 'Its own home folder' }
	},
	traits: { reads: 'listed', home: 'own', processes: 'hidden', project: 'copy', tools: 'image' },
	options: [IMAGE_OPTION, { id: 'user', label: 'User in the image', type: 'text', default: 'node', help: 'OpenShell refuses to run as root.' }],
	quirks: ['Needs an OpenShell gateway running.', 'Changes stay in the sandbox until you download them.'],
	// It works on a copy: your own files never change.
	readOnlyProject: true,
	settingsLabel: 'OpenShell policy',
	verified: 'docs',
	checks(platform) {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		return [tool('openshell', 'openshell', 'Install it from https://github.com/NVIDIA/OpenShell')];
	},
	compile: compileOpenShell,
	import: { label: 'OpenShell policy (YAML)', parse: importOpenShell }
};
