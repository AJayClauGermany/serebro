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
import { covers } from '../sandboxes/mounts.ts';
import { line, q, which } from '../shell.ts';
import { allowedOnly, certFolder, HOST, ownFile, placeholderFor, TRUST } from './shared.ts';

const SCHEMA_FILE = 'keys.env.schema';
const SCRIPT = 'keys.sh';
/** Where Varlock keeps its own settings and running sessions. */
const OWN_FOLDERS = ['~/.config/varlock', '~/.varlock'];

const varlockBinary = () => (Option.isSome(serverConfig.varlockBin) ? serverConfig.varlockBin.value : which('varlock'));

/** Paths and names end up inside exec(`...`), where Varlock and then a shell read them. */
const oddPath = (p: string) => /[`$'"\\\n\r]/.test(p);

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
	if (oddPath(spec.dir)) blocks.push(`Varlock cannot take this path, because of a quote, backquote, backslash or $ in it: ${spec.dir}`);

	const items = spec.keys.map((k) => {
		const bad = k.hosts.filter((h) => !HOST.test(h));
		if (bad.length) blocks.push(`${k.name} cannot be sent to ${bad.join(', ')} with Varlock. Use host names like api.example.com or *.example.com.`);
		const hosts = spec.network ? allowedOnly(k.hosts, spec.network.allowed) : k.hosts;
		// With the network off there is nothing to send it to, and Varlock still wants a host.
		if (spec.network?.allowed.length && !hosts.length)
			blocks.push(`${k.name} has nowhere to go: none of its hosts (${k.hosts.join(', ')}) is an allowed website.`);
		const value = k.file ? `cat '${k.file}'` : `/bin/sh '${k.lookUp}' ${k.name}`;
		return [
			'# @sensitive',
			`# @proxy(domain=[${(hosts.length ? hosts : ['none.invalid']).map((h) => `"${h}"`).join(', ')}])`,
			`# @placeholder=${placeholderFor(k.name)}`,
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
${certFolder(spec.certDir)}
if [ -s "$certs/machine.pem" ]; then export NODE_EXTRA_CA_CERTS="$certs/machine.pem"; fi
exec ${line(bin, 'proxy', 'run', '--new', '--no-allow-reload', '--inject', 'vars', '--path', path.join(spec.dir, SCHEMA_FILE))} --cert-dir "$certs" -- /bin/sh -c '
at=\${HTTPS_PROXY#*://}
export SEREBRO_KEY_PROXY="\${at%/}"
# Varlock replaces the list of trusted certificates with its own. Put both together.
all=$1/all.pem
cat "$1/combined-ca.pem" "$1/machine.pem" > "$all"
${TRUST}
shift
exec "$@"' sh "$certs" "$@"
`;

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
			spec.keys.length ? 'Varlock swaps the placeholder for the real key outside the sandbox, only in HTTPS requests to the hosts of that key.' : ''
		}`.trim()
	};
}

export const varlock: CredentialManagerPlugin = {
	id: 'varlock',
	label: 'Varlock',
	vendor: 'DMNO',
	homepage: 'https://varlock.dev/sandboxes/overview/',
	summary: 'Gives the agent placeholders and fills in the real keys on the way out. It can also look keys up in 1Password, AWS, Google Cloud, Azure and other vaults.',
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
	compile,
	source: {
		summary: 'looks keys up through a Varlock schema of your own, which can get them from many vaults.',
		options: [
			{
				id: 'schema',
				label: 'Your Varlock schema',
				type: 'text',
				default: '',
				placeholder: '~/keys/.env.schema',
				help: 'Only the values are used. Which hosts get a key is set here, not by @proxy rules in the file.'
			}
		],
		compile(spec) {
			const { file, blocks, denyRead } = ownFile({
				spec,
				label: 'Varlock',
				what: 'schema',
				given: spec.options.schema,
				inFolder: '.env.schema',
				// Others, such as plugins and vaults, are not files the agent could change.
				includes: (text) => [...text.matchAll(/@import\(\s*["']?((?:\.{1,2}|~)?\/[^"',)\s]*)/g)].map((m) => m[1]),
				folders: OWN_FOLDERS
			});
			return { print: `exec ${line(varlockBinary() ?? 'varlock', 'printenv', '--path', file ?? '')} "$1"`, blocks, denyRead };
		}
	}
};
