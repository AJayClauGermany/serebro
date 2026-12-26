// What an agent must be able to read to start at all, for sandboxes where reads are an
// allow-list. Shared by nono and by sandbox-runtime's "only what I list", so the same rule
// shows the agent the same things in both.

import path from 'node:path';
import type { AccessEntry } from '#lib/types.ts';
import type { SandboxSpec } from '../plugins/api.ts';

const SYSTEM_GIT_CONFIG = ['/etc/gitconfig', '/opt/homebrew/etc/gitconfig', '/usr/local/etc/gitconfig'];

/** Programs, libraries and machine-wide settings. */
export function systemFolders(platform: NodeJS.Platform): string[] {
	return platform === 'darwin'
		? ['/bin', '/sbin', '/usr', '/System', '/Library', '/Applications', '/opt', '/etc', '/private/etc', '/private/var/db', '/private/var/select', '/dev', '/nix/store']
		: ['/bin', '/sbin', '/usr', '/lib', '/lib32', '/lib64', '/etc', '/nix/store', '/run/current-system'];
}

/** Your name for commits. nono has a group for these. */
export const gitSettings = (spec: SandboxSpec) =>
	['~/.gitconfig', '~/.config/git'].filter((p) => spec.stat(spec.resolve(p)) !== null).map((value): AccessEntry => ({ value, source: 'runtime', note: 'Your git settings (for the name on commits)' }));

/**
 * The agent's own program files, the Node.js install it runs on, and the machine's CA bundle
 * when a corporate proxy is in use. Each grant is as narrow as it can be: a program that does
 * not sit in an install folder of its own is granted as a single file, never as the folder
 * around it (which could be ~/.local or ~/bin).
 */
export function readNeeds(spec: SandboxSpec): AccessEntry[] {
	const out: AccessEntry[] = [];
	const add = (value: string, note: string) => {
		if (!out.some((e) => e.value === value)) out.push({ value, source: 'runtime', note });
	};
	const real = (p: string | null) => (p && spec.stat(p) !== null ? spec.resolve(p) : null);
	const node = real(spec.which('node') ?? process.execPath);
	if (node) {
		// <prefix>/bin/node with <prefix>/lib/node_modules next to it is a Node.js install folder.
		const prefix = path.dirname(path.dirname(node));
		const isPrefix = path.basename(path.dirname(node)) === 'bin' && spec.stat(path.join(prefix, 'lib', 'node_modules')) === 'dir';
		if (isPrefix && path.dirname(prefix) !== prefix) add(prefix, 'Node.js install (agents run on it)');
		else add(node, 'Node.js program');
	}
	const { harness } = spec;
	for (const name of new Set([harness.binary, harness.chat?.binary ?? harness.binary])) {
		const bin = real(spec.which(name));
		if (!bin) continue;
		const dir = path.dirname(bin);
		// A program inside a "bin" folder shares it with unrelated files: grant only the program.
		if (path.basename(dir) === 'bin' || dir === spec.home || path.dirname(dir) === dir) add(bin, `${harness.label} program`);
		else add(dir, `${harness.label} program files`);
	}
	// The machine-wide git settings. Without them git warns on every command and refuses to commit.
	for (const f of SYSTEM_GIT_CONFIG) if (spec.stat(f) !== null) add(f, 'System git settings');
	for (const k of ['SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_DIR']) {
		const v = process.env[k];
		if (v) add(v, `CA certificates from ${k}`);
	}
	// Made when the agent starts, so it may not exist yet.
	if (spec.keyProxy) add(spec.keyProxy.certDir, 'Certificates of the credential manager');
	return out;
}
