// SecretSpec: looks keys up. A secretspec.toml says which secrets there are, and where each is
// kept is chosen apart from it: the keychain, 1Password, a vault, a .env file.
// https://secretspec.dev
//
// It has no proxy, so it cannot mask a key itself. Serebro gets the value from it and leaves the
// masking to the sandbox, Varlock or fnox.

import * as toml from '@decimalturn/toml-patch';
import fs from 'node:fs';
import path from 'node:path';
import { Option } from 'effect';
import type { AccessEntry } from '#lib/types.ts';
import { serverConfig } from '../config.ts';
import type { CredentialManagerPlugin, KeySourceSpec } from '../plugins/api.ts';
import { answersTo, tool, unsupported } from '../sandboxes/checks.ts';
import { line, q, which } from '../shell.ts';
import { ownFile } from './shared.ts';

const secretspecBinary = () => (Option.isSome(serverConfig.secretspecBin) ? serverConfig.secretspecBin.value : which('secretspec'));

/** .env files the manifest or the options point at. The agent must not read the keys in them. */
function envFiles(spec: KeySourceSpec, file: string): AccessEntry[] {
	const text = `${spec.options.provider}\n${fs.readFileSync(file, 'utf8')}`;
	const named = [...text.matchAll(/\bdotenv(?::(?:\/\/)?([^\s"'?#,]+))?/g)].map((m) => m[1] || '.env');
	return [...new Set(named)]
		.map((p) => spec.resolve(p.startsWith('~') ? p : path.resolve(path.dirname(file), p)))
		.filter((p) => spec.stat(p) === 'file')
		.map((value) => ({ value, source: 'runtime', note: 'Holds keys for SecretSpec' }));
}

export const secretspec: CredentialManagerPlugin = {
	id: 'secretspec',
	label: 'SecretSpec',
	vendor: 'Cachix',
	homepage: 'https://secretspec.dev',
	summary: 'Looks keys up in the keychain, 1Password, Bitwarden, a cloud vault or a .env file, by way of a secretspec.toml.',
	quirks: [
		'It only looks keys up. To keep a key from the agent, also choose who masks it.',
		'It cannot ask you to log in while a chat starts, so unlock or log in to the vault first.',
		'It keeps a list of when each key was read, in its own folder on this machine.'
	],
	verified: 'run',
	checks(platform) {
		if (platform === 'win32') return unsupported(platform, 'Run Serebro inside WSL2.');
		const fix = 'npm install -g @cachix/secretspec   # or see https://secretspec.dev, or set SEREBRO_SECRETSPEC_BIN';
		const bin = secretspecBinary();
		if (!bin) return [tool('secretspec', 'secretspec', fix)];
		return [{ name: 'secretspec', ok: true, detail: bin }, answersTo('SecretSpec runs', [bin, '--version'], fix)];
	},
	source: {
		summary: 'looks keys up in the keychain, a password manager, a cloud vault or a .env file, by way of a secretspec.toml.',
		options: [
			{ id: 'manifest', label: 'Your secretspec.toml', type: 'text', default: '', placeholder: '~/keys/secretspec.toml', help: 'The names in it must be the variable names you use here.' },
			{ id: 'provider', label: 'Provider', type: 'text', default: '', placeholder: 'keyring', help: 'Empty: what secretspec is set to on this machine.' },
			{ id: 'profile', label: 'Profile', type: 'text', default: '', placeholder: 'default' }
		],
		compile(spec) {
			const found = ownFile({
				spec,
				label: 'SecretSpec',
				what: 'manifest',
				given: spec.options.manifest,
				inFolder: 'secretspec.toml',
				includes: (text) => {
					const given = (toml.parse(text) as { project?: { extends?: unknown } }).project?.extends;
					return Array.isArray(given) ? given.map(String) : [];
				},
				folders: ['~/.config/secretspec', '~/.local/state/secretspec']
			});
			const file = found.file ?? '';
			const args = ['-f', file, '--reason', 'Serebro is starting a coding agent', 'get'];
			for (const [flag, value] of [['--provider', spec.options.provider], ['--profile', spec.options.profile]]) {
				if (value?.startsWith('-')) found.blocks.push(`SecretSpec cannot use "${value}": it starts with a dash.`);
				else if (value) args.push(flag, value);
			}
			return {
				// It takes paths in the manifest from the folder it runs in.
				print: `cd ${q(path.dirname(file))} || exit 1\nexec ${line(secretspecBinary() ?? 'secretspec', ...args)} -- "$1"`,
				blocks: found.blocks,
				denyRead: [...found.denyRead, ...(found.blocks.length ? [] : envFiles(spec, file))]
			};
		}
	}
};
