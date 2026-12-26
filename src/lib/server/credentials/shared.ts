// What the credential managers have in common.

import fs from 'node:fs';
import path from 'node:path';
import type { AccessEntry } from '#lib/types.ts';
import type { GeneratedFile, KeySourceSpec } from '../plugins/api.ts';
import { covers, isInside } from '../sandboxes/mounts.ts';
import { line, q } from '../shell.ts';

export const HOST = /^(\*\.)?[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;

/** Some agents check what a key looks like before they use it. */
const SHAPES: Array<[RegExp, string]> = [
	[/ANTHROPIC/, 'sk-ant-api03-'],
	[/OPENAI|CODEX/, 'sk-proj-'],
	[/GEMINI|GOOGLE/, 'AIza'],
	[/XAI|GROK/, 'xai-'],
	[/^(GH|GITHUB)_/, 'ghp_']
];

/** A key is recognised by its placeholder, so none may be part of another. The name and the fixed end see to that. */
export function placeholderFor(name: string, end = '0000') {
	const shape = SHAPES.find(([re]) => re.test(name))?.[1] ?? '';
	return `${shape}serebro-placeholder-${name.toLowerCase().replace(/_/g, '-')}-${end}`;
}

/** The hosts a key goes to that are also allowed websites. Naming a host in a key's rule opens it. */
export const allowedOnly = (hosts: string[], allowed: string[]) => [
	...new Set(hosts.flatMap((h) => allowed.flatMap((a) => (covers(a, h) ? [h] : covers(h, a) ? [a] : []))))
];

/** Shell commands that make `$certs`, a folder for this run, with `machine.pem`: certificates trusted on top of the usual ones. */
export const certFolder = (certDir: string) => `root=${q(certDir)}
# Each run has a folder named after its process. Clear away those of runs that are over.
for old in "$root"/*; do
	pid=\${old##*/}
	case $pid in *[!0-9]*) continue ;; esac
	kill -0 "$pid" 2>/dev/null || { rm -f "$old"/*.pem "$old"/*.sb "$old"/*.toml "$old"/port; rmdir "$old" 2>/dev/null || :; }
done
certs=$root/$$
mkdir -p "$certs"
# Certificates this machine trusts on top of the usual ones, for example those of a company proxy.
for f in "\${SSL_CERT_FILE:-}" "\${NODE_EXTRA_CA_CERTS:-}"; do
	if [ -f "$f" ]; then cat "$f"; echo; fi
done > "$certs/machine.pem"`;

/** Shell commands that make every program trust the certificates in `$all`. */
export const TRUST = `# Nothing here is secret, and in a container the agent can be another user.
chmod a+rx "\${all%/*}" && chmod a+r "$all"
export SSL_CERT_FILE="$all" CURL_CA_BUNDLE="$all" REQUESTS_CA_BUNDLE="$all" GIT_SSL_CAINFO="$all" CARGO_HTTP_CAINFO="$all" DENO_CERT="$all" NODE_EXTRA_CA_CERTS="$all"`;

/**
 * A file of your own that says where keys come from. Tools run commands they find in such files,
 * or let them pick another secret, and they do that outside the sandbox. So the agent must not be
 * able to change it, nor any file it includes.
 */
export function ownFile(o: {
	spec: KeySourceSpec;
	/** The tool. */
	label: string;
	/** What the file is called, e.g. "schema". */
	what: string;
	given: string | undefined;
	/** Name of the file in a folder, when a folder is given. */
	inFolder: string;
	/** Other files the text of one includes, as written there. */
	includes(text: string): string[];
	/** The tool's own folders. */
	folders: string[];
}): { file: string | null; blocks: string[]; denyRead: AccessEntry[] } {
	const { spec, label, what } = o;
	const blocks: string[] = [];
	const denyRead: AccessEntry[] = [];
	const theirs = (p: string) => spec.writable.some((w) => isInside(p, w));
	const seen = new Set<string>();
	const visit = (p: string, name: string) => {
		const file = spec.stat(p) === 'dir' ? path.join(p, o.inFolder) : p;
		if (seen.has(file)) return;
		seen.add(file);
		if (spec.stat(file) !== 'file') {
			blocks.push(`${label} cannot find ${seen.size === 1 ? `your ${what}` : 'a file it includes'}: ${name}`);
			return;
		}
		const real = spec.resolve(file);
		if (theirs(path.dirname(real)) || theirs(real) || theirs(path.dirname(file))) {
			blocks.push(
				`${seen.size === 1 ? `Your ${label} ${what} (${name})` : `${name}, which your ${label} ${what} includes,`} is in a folder the agent can write. ${label} follows it on this machine, so the agent could use it to get at other secrets or out of the sandbox. Keep a copy outside the project and point Serebro at that.`
			);
			return;
		}
		denyRead.push({ value: real, source: 'runtime', note: `Your ${label} ${what}` });
		let text: string;
		try {
			text = fs.readFileSync(real, 'utf8');
		} catch (e) {
			blocks.push(`${label}'s ${what} cannot be read: ${e instanceof Error ? e.message : String(e)}`);
			return;
		}
		try {
			for (const other of o.includes(text)) visit(other.startsWith('~') ? spec.resolve(other) : path.resolve(path.dirname(real), other), other);
		} catch (e) {
			blocks.push(`${name} cannot be read as a ${label} ${what}: ${e instanceof Error ? e.message : String(e)}`);
		}
	};
	const given = o.given?.trim();
	if (!given) blocks.push(`Choose your ${label} ${what} under Credentials. Serebro does not look for one in the project, because the agent can write there.`);
	else visit(spec.resolve(given), given);
	for (const f of o.folders) {
		const at = spec.resolve(f);
		if (spec.stat(at) !== null) denyRead.push({ value: f, source: 'runtime', note: `${label}'s own files` });
		else if (theirs(at)) blocks.push(`The agent can create ${f}, where ${label} keeps its settings. Take the folder around it off the writable list.`);
	}
	return { file: [...seen][0] ?? null, blocks, denyRead };
}

const LOOK_UP = 'look-up.sh';
const FETCH = 'fetch.sh';

/** The scripts that get keys from a source. `fetched` are put in the environment, `names` are all that may be asked for. */
export function lookUpScripts(o: { dir: string; label: string; print: string; names: string[]; fetched: string[] }) {
	const script = path.join(o.dir, LOOK_UP);
	const files: GeneratedFile[] = [
		{
			name: LOOK_UP,
			content: `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Prints the value of one key, from ${o.label}.
case \${1:-} in ${o.names.join('|')}) ;; *) echo "serebro: no such key" >&2; exit 2 ;; esac
${o.print}
`
		}
	];
	if (!o.fetched.length) return { script, files, wrap: '' };
	files.push({
		name: FETCH,
		content: `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Gets keys from ${o.label} and runs the command it is given with them.
set -u
${o.fetched
	.map((n) => `${n}=$(/bin/sh ${q(script)} ${n}) && [ -n "$${n}" ] || { echo "serebro: ${o.label} gave no value for ${n}" >&2; exit 1; }\nexport ${n}`)
	.join('\n')}
exec "$@"
`
	});
	return { script, files, wrap: line('/bin/sh', path.join(o.dir, FETCH)) };
}

