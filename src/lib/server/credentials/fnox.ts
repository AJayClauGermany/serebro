// fnox: keeps keys out of the agent with a proxy on this machine that swaps placeholders for real
// values, and looks keys up through a fnox.toml: encrypted in the file, or in a vault.
// https://fnox.jdx.dev/guide/proxy
//
// The order at run time is: keys.sh → fnox → sandbox → agent, as with Varlock. fnox's proxy asks
// for a password, which most sandboxes cannot pass on, so a relay in between adds it.

import * as toml from '@decimalturn/toml-patch';
import path from 'node:path';
import { Option } from 'effect';
import { serverConfig } from '../config.ts';
import type { CredentialManagerPlugin, CredentialPlan, CredentialSpec } from '../plugins/api.ts';
import { answersTo, tool, unsupported } from '../sandboxes/checks.ts';
import { covers } from '../sandboxes/mounts.ts';
import { line, q, which } from '../shell.ts';
import { allowedOnly, certFolder, HOST, ownFile, placeholderFor, TRUST } from './shared.ts';

const CONFIG_FILE = 'keys.fnox.toml';
const SCRIPT = 'keys.sh';
/** Where fnox keeps its settings, its encryption key and what it remembers. */
const OWN_FOLDERS = ['~/.config/fnox', '~/.local/state/fnox', '~/.local/share/fnox'];
/** fnox does not start without a rule, so there is one that matches nothing. */
const NOTHING = 'SEREBRO_NO_KEY';
/** fnox fills a key in only in the headers it is told about. These are the usual ones. */
const HEADERS = ['authorization', 'x-api-key', 'api-key', 'x-goog-api-key', 'x-auth-token', 'private-token'];
const MAX_BODY = 64 * 1024 * 1024;

const fnoxBinary = () => (Option.isSome(serverConfig.fnoxBin) ? serverConfig.fnoxBin.value : which('fnox'));
const words = (s: string | undefined) => (s ?? '').split(/[\s,]+/).filter(Boolean);

/** Networks of your own only. Never this machine or the address where cloud machines hand out keys. */
const OWN_NETWORK = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[?f[cd][0-9a-f]{2}:)/i;
const ownNetwork = (n: string) => {
	const bits = /\/(\d+)$/.exec(n);
	const v6 = /^\[?f/i.test(n);
	// A wide block would take in more than the start of the address says.
	const least = v6 ? 7 : n.startsWith('10.') ? 8 : n.startsWith('192.') ? 16 : n.startsWith('172.') ? 12 : 10;
	return OWN_NETWORK.test(n) && /^[0-9a-f.:[\]/]+$/i.test(n) && (!bits || Number(bits[1]) >= least);
};

/** Adds the password to what comes in, and passes it on. Ends with the program that started it. */
const RELAY = `const net = require("node:net"), fs = require("node:fs");
const to = new URL(process.env.HTTPS_PROXY), parent = process.ppid;
const pass = "Proxy-Authorization: Basic " + Buffer.from(decodeURIComponent(to.username) + ":" + decodeURIComponent(to.password)).toString("base64") + "\\r\\n";
const server = net.createServer({ allowHalfOpen: true }, (from) => {
	const on = net.connect({ port: +to.port, host: to.hostname, allowHalfOpen: true });
	const end = () => { from.destroy(); on.destroy(); };
	from.on("error", end); on.on("error", end);
	let head = Buffer.alloc(0);
	from.on("data", function first(part) {
		head = Buffer.concat([head, part]);
		const line = head.indexOf("\\r\\n");
		if (line < 0) { if (head.length > 16384) end(); return; }
		from.off("data", first); from.pause();
		on.write(head.subarray(0, line + 2)); on.write(pass); on.write(head.subarray(line + 2));
		from.pipe(on); on.pipe(from);
	});
});
server.listen(0, "127.0.0.1", () => { fs.writeFileSync(process.argv[1] + ".new", String(server.address().port)); fs.renameSync(process.argv[1] + ".new", process.argv[1]); });
setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 500);`;

/** fnox takes *.example.com as one name in front of example.com, never two. */
const matches = (pattern: string, host: string) =>
	pattern === host || (pattern.startsWith('*.') && host.endsWith(pattern.slice(1)) && !host.slice(0, -pattern.length + 1).includes('.'));

function compile(spec: CredentialSpec): CredentialPlan {
	const blocks: string[] = [];
	const warnings: string[] = [];
	const filter = spec.network;
	const bad = [...(filter?.allowed ?? []), ...(filter?.denied ?? [])].filter((h) => !HOST.test(h));
	if (bad.length) blocks.push(`fnox limits websites here, and cannot do that with ${bad.join(', ')}. Use host names like api.example.com or *.example.com.`);

	/** fnox has no list of blocked websites, so a blocked one must not be on the list at all. */
	const without = (hosts: string[]) => hosts.filter((h) => !filter?.denied.some((d) => covers(d, h)));
	const allowed = without(filter?.allowed ?? []);
	const stuck = (filter?.denied ?? []).filter((d) => allowed.some((a) => a !== d && matches(a, d)));
	if (stuck.length)
		blocks.push(`fnox cannot block ${stuck.join(', ')}: it has no list of blocked websites, and an allowed one covers it. Allow the names you need instead of a wildcard, or let Varlock mask the keys.`);

	const extra = words(spec.options.headers).map((h) => h.toLowerCase());
	const odd = extra.filter((h) => !/^[a-z0-9-]+$/.test(h));
	if (odd.length) blocks.push(`Not a header name: ${odd.join(', ')}.`);
	const headers = [...new Set([...HEADERS, ...extra])];

	const networks = words(spec.options.networks);
	const refused = networks.filter((n) => !ownNetwork(n));
	if (refused.length) blocks.push(`fnox may only be let into private networks, such as 10.1.0.0/16 or 192.168.1.20, not ${refused.join(', ')}.`);

	const rules: Array<{ secret: string; domain: string; header: string; placeholder: string }> = [];
	const wild = new Set(allowed.filter((h) => h.startsWith('*.')));
	for (const k of spec.keys) {
		const wrong = k.hosts.filter((h) => !HOST.test(h));
		if (wrong.length) blocks.push(`${k.name} cannot be sent to ${wrong.join(', ')} with fnox. Use host names like api.example.com or *.example.com.`);
		const hosts = filter ? without(allowedOnly(k.hosts, allowed)) : k.hosts;
		if (filter?.allowed.length && !hosts.length) blocks.push(`${k.name} has nowhere to go: none of its hosts (${k.hosts.join(', ')}) is an allowed website.`);
		for (const h of hosts) if (h.startsWith('*.')) wild.add(h);
		for (const domain of hosts.length ? hosts : ['none.invalid']) for (const header of headers) rules.push({ secret: k.name, domain, header, placeholder: placeholderFor(k.name) });
	}
	if (!rules.length) rules.push({ secret: NOTHING, domain: 'none.invalid', header: 'authorization', placeholder: placeholderFor(NOTHING) });
	if (wild.size) warnings.push(`fnox takes ${[...wild].join(', ')} as one name in front, so a.b.example.com does not match *.example.com. Add longer names yourself.`);
	if (spec.behindProxy) warnings.push('This machine reaches the internet through a proxy, and fnox connects to websites directly. If that is refused, let Varlock mask the keys: it uses the proxy.');

	const config = {
		root: true,
		// The agent can ask fnox for things over MCP. It gets nothing that way.
		mcp: { tools: [], secrets: [] },
		proxy: {
			egress: filter ? 'strict' : 'permissive',
			audit: false,
			max_body_bytes: MAX_BODY,
			allow_domains: allowed,
			allow_private: refused.length ? [] : networks,
			rules
		},
		// No value here: keys.sh hands them over.
		secrets: Object.fromEntries([...new Set(rules.map((r) => r.secret))].map((n) => [n, { if_missing: 'error' }]))
	};

	const bin = fnoxBinary() ?? 'fnox';
	const file = path.join(spec.dir, CONFIG_FILE);
	const value = (k: CredentialSpec['keys'][number]) => (k.file ? line('cat', k.file) : line('/bin/sh', k.lookUp!, k.name));
	const script = `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Runs the command it is given with fnox in front: keys are placeholders, and requests go through fnox.
set -eu
umask 077
${certFolder(spec.certDir)}
if [ -s "$certs/machine.pem" ]; then
	# fnox trusts either the usual certificates or a file. Make one with both.
	for f in /etc/ssl/certs/ca-certificates.crt /etc/pki/tls/certs/ca-bundle.crt /etc/ssl/ca-bundle.pem /etc/ssl/cert.pem; do
		if [ -f "$f" ]; then cat "$f" >> "$certs/machine.pem"; break; fi
	done
	export SSL_CERT_FILE="$certs/machine.pem"
fi
# Only the file below counts, not the settings of a fnox of your own.
unset FNOX_PROFILE FNOX_NO_DEFAULTS FNOX_IF_MISSING FNOX_FORWARD_SOCK FNOX_WALK_UP
# It warns that it does not sandbox the command. Serebro's sandbox does that.
export RUST_LOG=error
export FNOX_CONFIG_DIR=${q(path.join(spec.dir, 'fnox-none'))}
# fnox takes some variables away from the command, AWS_PROFILE for one. Those the agent is meant to have come back below.
${spec.direct.map((n) => `if [ -n "\${${n}+x}" ]; then export SEREBRO_KEEP_${n}="$${n}"; fi`).join('\n') || ':'}
${spec.keys.map((k) => `${k.name}=$(${value(k)}) && [ -n "$${k.name}" ] || { echo "serebro: there is no value for ${k.name}" >&2; exit 1; }\nexport ${k.name}`).join('\n') || `export ${NOTHING}=none`}
exec ${line(bin, '--config', file, '--non-interactive', '--no-daemon', 'proxy', 'run')} -- /bin/sh -c '
all=$1/all.pem
cat "$SSL_CERT_FILE" > "$all"
${TRUST}
unset ${NOTHING} FNOX_CONFIG_DIR RUST_LOG
${spec.direct.map((n) => `if [ -n "\${SEREBRO_KEEP_${n}+x}" ]; then export ${n}="$SEREBRO_KEEP_${n}"; unset SEREBRO_KEEP_${n}; fi`).join('\n') || ':'}
"$2" -e "$3" "$1/port" </dev/null >/dev/null 2>&1 &
tries=0
until [ -s "$1/port" ]; do
	tries=$((tries + 1))
	[ $tries -lt 100 ] || { echo "serebro: the relay to fnox did not start" >&2; exit 1; }
	sleep 0.05
done
export SEREBRO_KEY_PROXY="127.0.0.1:$(cat "$1/port")"
for v in HTTPS_PROXY HTTP_PROXY ALL_PROXY https_proxy http_proxy all_proxy; do export "$v=http://$SEREBRO_KEY_PROXY"; done
shift 3
exec "$@"' sh "$certs" ${q(process.execPath)} ${RELAY_TEXT} "$@"
`;

	return {
		files: [
			{ name: CONFIG_FILE, content: `# Made by Serebro. Do not edit: it is written again before every run.\n${toml.stringify(config)}` },
			{ name: SCRIPT, content: script }
		],
		blocks,
		warnings,
		wrap: line('/bin/sh', path.join(spec.dir, SCRIPT)),
		denyRead: OWN_FOLDERS.filter((p) => spec.stat(spec.resolve(p)) !== null).map((value) => ({ value, source: 'runtime', note: "fnox's own files" })),
		note: `${filter ? "fnox is the agent's only way out: it lets requests to the allowed websites through and refuses the rest. " : ''}${
			spec.keys.length ? 'fnox swaps the placeholder for the real key outside the sandbox, only in HTTPS requests to the hosts of that key, and only in a header.' : ''
		}`.trim()
	};
}

const RELAY_TEXT = `'${RELAY.replace(/'/g, `'\\''`)}'`;

export const fnox: CredentialManagerPlugin = {
	id: 'fnox',
	label: 'fnox',
	vendor: 'jdx',
	homepage: 'https://fnox.jdx.dev/guide/proxy',
	summary: 'Gives the agent placeholders and fills in the real keys on the way out. It can also look keys up: encrypted in a fnox.toml, or in 1Password, AWS, Google Cloud, Azure and other vaults.',
	options: [
		{ id: 'headers', label: 'More headers a key may be in', type: 'text', default: '', placeholder: 'x-custom-key', help: `It fills keys in only in these headers: ${HEADERS.join(', ')}.` },
		{ id: 'networks', label: 'Private networks it may connect to', type: 'text', default: '', placeholder: '10.1.0.0/16, 192.168.1.20', help: 'It refuses addresses of your own network unless you list them, also for an allowed website.' }
	],
	quirks: [
		'With sandbox-runtime and nono, the sandbox limits the websites and fnox fills in the keys. With the others it is the only way out and does both, so they can limit websites too.',
		'It fills a key in only when the header holds the placeholder as it is. Git over HTTPS encodes it, so that does not work with a masked key.',
		'It cannot block a website that a wildcard allows, it connects to websites directly (not through a company proxy), and it refuses requests over 64 MB.',
		'The hosts of a key are opened with its own certificate. Clients that pin certificates refuse that.'
	],
	verified: 'run',
	filters: true,
	checks(platform) {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		const fix = 'mise use -g fnox   # or see https://fnox.jdx.dev/guide/installation, or set SEREBRO_FNOX_BIN';
		const bin = fnoxBinary();
		if (!bin) return [tool('fnox', 'fnox', fix)];
		return [{ name: 'fnox', ok: true, detail: bin }, answersTo('fnox has the credential proxy', [bin, 'proxy', 'run', '--help'], `Update fnox: ${fix}`)];
	},
	compile,
	source: {
		summary: 'looks keys up through a fnox.toml of your own: encrypted in the file, or in one of many vaults.',
		options: [
			{ id: 'config', label: 'Your fnox.toml', type: 'text', default: '', placeholder: '~/keys/fnox.toml', help: 'Only the values are used. Which hosts get a key is set here, not by the proxy rules in the file.' },
			{ id: 'profile', label: 'Profile', type: 'text', default: '', placeholder: 'default' }
		],
		compile(spec) {
			const found = ownFile({
				spec,
				label: 'fnox',
				what: 'config',
				given: spec.options.config,
				inFolder: 'fnox.toml',
				includes: (text) => {
					const given = (toml.parse(text) as { import?: unknown }).import;
					return Array.isArray(given) ? given.map(String) : [];
				},
				folders: OWN_FOLDERS
			});
			const file = found.file ?? '';
			const profile = spec.options.profile;
			if (profile?.startsWith('-')) found.blocks.push(`fnox cannot use the profile "${profile}": it starts with a dash.`);
			return {
				print: `cd ${q(path.dirname(file))} || exit 1\nexec ${line(fnoxBinary() ?? 'fnox', '--config', file, '--non-interactive', '--if-missing', 'error', ...(profile ? ['--profile', profile] : []), 'get')} -- "$1"`,
				blocks: found.blocks,
				denyRead: found.denyRead
			};
		}
	}
};
