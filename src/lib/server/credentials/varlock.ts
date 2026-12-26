// Varlock: keeps keys out of the agent with a proxy on this machine that swaps placeholders for
// real values, and can fetch those values from a password manager or vault.
// https://varlock.dev/sandboxes/overview/
//
// The order at run time is: keys.sh → varlock → sandbox → agent. Varlock itself is outside the
// sandbox. Either the sandbox's own proxy decides what may leave and Varlock only fills in the
// keys, or (`spec.network`) Varlock's proxy is the agent's only way out and does both.

import path from 'node:path';
import { Option } from 'effect';
import { serverConfig } from '../config.ts';
import type { CredentialManagerPlugin, CredentialPlan, CredentialSpec } from '../plugins/api.ts';
import { answersTo, tool, unsupported } from '../sandboxes/checks.ts';
import { covers, isInside } from '../sandboxes/mounts.ts';
import { line, q, which } from '../shell.ts';

const SCHEMA_FILE = 'keys.env.schema';
const SCRIPT = 'keys.sh';
/** Where Varlock keeps its own settings and running sessions. */
const OWN_FOLDERS = ['~/.config/varlock', '~/.varlock'];

const varlockBinary = () => (Option.isSome(serverConfig.varlockBin) ? serverConfig.varlockBin.value : which('varlock'));

/** Some agents check what a key looks like before they use it. */
const SHAPES: Array<[RegExp, string]> = [
	[/ANTHROPIC/, 'sk-ant-api03-'],
	[/OPENAI|CODEX/, 'sk-proj-'],
	[/GEMINI|GOOGLE/, 'AIza'],
	[/XAI|GROK/, 'xai-'],
	[/^(GH|GITHUB)_/, 'ghp_']
];

/** Varlock recognises a key by its placeholder, so none may be part of another. The name and the fixed end see to that. */
export function placeholderFor(name: string) {
	const shape = SHAPES.find(([re]) => re.test(name))?.[1] ?? '';
	return `${shape}serebro-placeholder-${name.toLowerCase().replace(/_/g, '-')}-0000`;
}

/** Paths and names end up inside exec(`...`), where Varlock and then a shell read them. */
const oddPath = (p: string) => /[`$'"\\\n\r]/.test(p);
const HOST = /^(\*\.)?[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;

/** The hosts a key goes to that are also allowed websites. In Varlock, naming a host in a key's rule opens it. */
const allowedOnly = (hosts: string[], allowed: string[]) => [
	...new Set(hosts.flatMap((h) => allowed.flatMap((a) => (covers(a, h) ? [h] : covers(h, a) ? [a] : []))))
];

/** Header lines that make Varlock refuse everything that is not listed. */
function filterRules({ allowed, denied }: NonNullable<CredentialSpec['network']>, blocks: string[], warnings: string[]) {
	const odd = [...allowed, ...denied].filter((h) => !HOST.test(h));
	if (odd.length) blocks.push(`Varlock limits websites here, and cannot do that with ${odd.join(', ')}. Use host names like api.example.com or *.example.com.`);
	const list = (hosts: string[]) => `[${hosts.map((h) => `"${h}"`).join(', ')}]`;
	// Varlock takes *.example.com to include example.com itself. Serebro does not.
	const bare = (h: string) => (h.startsWith('*.') ? [h.slice(2)] : []);
	const alsoOpened = allowed.flatMap(bare).filter((h) => !allowed.some((a) => covers(a, h)));
	const alsoShut = denied.flatMap(bare).filter((h) => !denied.includes(h) && allowed.some((a) => covers(a, h)));
	if (alsoShut.length) warnings.push(`${alsoShut.join(', ')} is blocked too: Varlock takes *.example.com to include example.com itself.`);
	const shut = [...new Set([...denied, ...alsoOpened])];
	return [
		'# Only these websites can be reached. Everything else, this machine included, is refused.',
		'# @proxyConfig={egress="strict"}',
		...(allowed.length ? [`# @proxy(domain=${list(allowed)})`] : []),
		...(shut.length ? [`# @proxy(domain=${list(shut)}, block=true)`] : [])
	];
}

function compile(spec: CredentialSpec): CredentialPlan {
	const blocks: string[] = [];
	const warnings: string[] = [];
	const bin = varlockBinary() ?? 'varlock';
	const own = spec.options.schema?.trim() ? spec.resolve(spec.options.schema.trim()) : null;

	if (own) {
		const kind = spec.stat(own);
		const folder = kind === 'dir' ? own : path.dirname(own);
		if (kind === null) blocks.push(`Varlock cannot find your schema: ${spec.options.schema}`);
		// Varlock runs the commands it finds there, outside the sandbox.
		else if (spec.writable.some((w) => isInside(folder, w) || w === own))
			blocks.push(
				`Your Varlock schema (${spec.options.schema}) is in a folder the agent can write. Varlock runs the commands in it on this machine, so the agent could use it to get out of the sandbox. Keep a copy outside the project and point Serebro at that.`
			);
	}
	for (const p of [spec.dir, bin, ...(own ? [own] : [])]) if (oddPath(p)) blocks.push(`Varlock cannot take this path, because of a quote, backquote, backslash or $ in it: ${p}`);

	const items = spec.keys.map((k) => {
		const bad = k.hosts.filter((h) => !HOST.test(h));
		if (bad.length) blocks.push(`${k.name} cannot be sent to ${bad.join(', ')} with Varlock. Use host names like api.example.com or *.example.com.`);
		const hosts = spec.network ? allowedOnly(k.hosts, spec.network.allowed) : k.hosts;
		// With the network off there is nothing to send it to, and Varlock still wants a host.
		if (spec.network?.allowed.length && k.mode === 'masked' && !hosts.length)
			blocks.push(`${k.name} has nowhere to go: none of its hosts (${k.hosts.join(', ')}) is an allowed website.`);
		const value = k.file ? `cat '${k.file}'` : `'${bin}' printenv --path '${own}' ${k.name}`;
		return [
			'# @sensitive',
			...(k.mode === 'masked'
				? [`# @proxy(domain=[${(hosts.length ? hosts : ['none.invalid']).map((h) => `"${h}"`).join(', ')}])`, `# @placeholder=${placeholderFor(k.name)}`]
				: ['# @proxy=passthrough']),
			`${k.name}=exec(\`${value}\`)`
		].join('\n');
	});
	// Varlock does not start without a single entry.
	if (!items.length) items.push('SEREBRO_KEYS=none');
	const schema = [
		'# Made by Serebro. Do not edit: it is written again before every run.',
		...(spec.network ? filterRules(spec.network, blocks, warnings) : ['# The sandbox decides which sites can be reached. Varlock only fills in keys.', '# @proxyConfig={egress="permissive"}']),
		'# ---',
		'',
		`${items.join('\n\n')}\n`
	].join('\n');

	const script = `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Runs the command it is given with Varlock in front: keys are placeholders, and requests go through Varlock.
set -eu
umask 077
root=${q(spec.certDir)}
# Each run has a folder named after its process. Clear away those of runs that are over.
for old in "$root"/*; do
	pid=\${old##*/}
	case $pid in *[!0-9]*) continue ;; esac
	kill -0 "$pid" 2>/dev/null || { rm -f "$old"/*.pem "$old"/*.sb; rmdir "$old" 2>/dev/null || :; }
done
certs=$root/$$
mkdir -p "$certs"
# Certificates this machine trusts on top of the usual ones, for example those of a company proxy.
for f in "\${SSL_CERT_FILE:-}" "\${NODE_EXTRA_CA_CERTS:-}"; do
	if [ -f "$f" ]; then cat "$f"; echo; fi
done > "$certs/machine.pem"
if [ -s "$certs/machine.pem" ]; then export NODE_EXTRA_CA_CERTS="$certs/machine.pem"; fi
exec ${line(bin, 'proxy', 'run', '--new', '--no-allow-reload', '--inject', 'vars', '--path', path.join(spec.dir, SCHEMA_FILE))} --cert-dir "$certs" -- /bin/sh -c '
at=\${HTTPS_PROXY#*://}
export SEREBRO_KEY_PROXY="\${at%/}"
# Varlock replaces the list of trusted certificates with its own. Put both together.
all=$1/all.pem
cat "$1/combined-ca.pem" "$1/machine.pem" > "$all"
# Nothing here is secret, and in a container the agent can be another user.
chmod a+rx "$1" && chmod a+r "$all"
export SSL_CERT_FILE="$all" CURL_CA_BUNDLE="$all" REQUESTS_CA_BUNDLE="$all" GIT_SSL_CAINFO="$all" CARGO_HTTP_CAINFO="$all" DENO_CERT="$all" NODE_EXTRA_CA_CERTS="$all"
shift
exec "$@"' sh "$certs" "$@"
`;

	const fetched = spec.keys.filter((k) => !k.file).map((k) => k.name);
	return {
		files: [
			{ name: SCHEMA_FILE, content: schema },
			{ name: SCRIPT, content: script }
		],
		blocks,
		warnings,
		wrap: line('/bin/sh', path.join(spec.dir, SCRIPT)),
		denyRead: OWN_FOLDERS.filter((p) => spec.stat(spec.resolve(p)) !== null).map((value) => ({ value, source: 'runtime', note: "Varlock's own files" })),
		note: `${spec.network ? "Varlock is the agent's only way out: it lets requests to the allowed websites through and refuses the rest. " : ''}${
			spec.keys.some((k) => k.mode === 'masked') ? 'Varlock swaps the placeholder for the real key outside the sandbox, only in HTTPS requests to the hosts of that key.' : ''
		}${
			fetched.length ? ` It gets ${fetched.join(', ')} from your schema at every start.` : ''
		}`.trim()
	};
}

export const varlock: CredentialManagerPlugin = {
	id: 'varlock',
	label: 'Varlock',
	vendor: 'DMNO',
	homepage: 'https://varlock.dev/sandboxes/overview/',
	summary: 'Gives the agent placeholders and fills in the real keys on the way out. It can also fetch keys from 1Password, AWS, Google Cloud, Azure and other vaults.',
	options: [
		{
			id: 'schema',
			label: 'Your Varlock schema (optional)',
			type: 'text',
			default: '',
			placeholder: '~/keys/.env.schema',
			help: 'Keys without a value here are looked up in this file each time the agent starts. Only the values are used: which hosts get a key is set here, not by @proxy rules in the file.'
		}
	],
	quirks: [
		'With sandbox-runtime and nono, the sandbox limits the websites and Varlock fills in the keys. With the others it is the only way out and does both, so they can limit websites too.',
		'It opens HTTPS connections with its own certificate: those to the hosts of a key, or all of them when it is the only way out. Clients that pin certificates refuse that.',
		"Its credential proxy is new and may still change. Varlock also sends anonymous usage data: turn that off with 'varlock telemetry disable'."
	],
	verified: 'run',
	filters: true,
	checks(platform) {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		const fix = 'npm install -g varlock   # or see https://varlock.dev/getting-started/installation/, or set SEREBRO_VARLOCK_BIN';
		const bin = varlockBinary();
		if (!bin) return [tool('varlock', 'varlock', fix)];
		return [{ name: 'varlock', ok: true, detail: bin }, answersTo('Varlock has the credential proxy', [bin, 'proxy', 'run', '--help'], `Update Varlock: ${fix}`)];
	},
	fetches: (options) => !!options.schema?.trim(),
	compile
};
