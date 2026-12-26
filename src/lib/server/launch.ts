// Starting an environment outside Serebro.
//
// "Prepare" writes the sandbox's settings and a script to the environment's folder. The script
// is all a user has to remember: it loads the variables, does the sandbox's own set-up and
// starts the agent. The page also shows the same steps as separate commands.
//
//   env.sh      every variable, keys included. Mode 0600, never sent to the browser.
//   key-NAME    one key each, for a credential manager. Mode 0600, never sent to the browser.
//   launch.sh   no secrets in it. Mode 0700.

import fs from 'node:fs';
import path from 'node:path';
import { Effect } from 'effect';
import type { LaunchView } from '#lib/types.ts';
import { FileSystemError } from './errors.ts';
import { compileFor, ENV_FILE, generatedDir, prepareSandbox, removeKeyFiles, type CompiledPolicy } from './policy.ts';
import { PROXY_ENV } from './sandbox-provider.ts';
import type { StoredEnvironment } from './schemas.ts';
import { q, shellQuote } from './shell.ts';

const SCRIPT = 'launch.sh';

const envFile = (compiled: CompiledPolicy) =>
	`# Variables for the agent. This file holds secrets.\n${Object.entries(compiled.env)
		.map(([k, v]) => `export ${k}=${shellQuote(v)}\n`)
		.join('')}`;

/** Variables a program around this machine's own files keeps. Everything else in your shell stays out of the sandbox. */
const KEEP = ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TERM', 'COLORTERM', 'TERM_PROGRAM', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', ...PROXY_ENV];

export function launchScript(env: Pick<StoredEnvironment, 'name'>, compiled: CompiledPolicy, dir: string): string {
	const { plan, report } = compiled;
	const out = [
		'#!/bin/sh',
		// The name is free text: keep it on its own comment line.
		`# ${env.name.replace(/[\p{Cc}\u2028\u2029]/gu, ' ')}: ${report.sandbox.label}`,
		'# Made by Serebro. Do not edit: it is written again when the environment changes.',
		'set -eu'
	];
	if (report.sandbox.kind === 'process')
		out.push(
			'',
			'# Start again with a clean set of variables, so nothing from your shell reaches the agent.',
			'if [ "${SEREBRO_CLEAN:-}" != 1 ]; then',
			`	exec env -i SEREBRO_CLEAN=1 ${KEEP.map((k) => `\${${k}+"${k}=$${k}"}`).join(' ')} /bin/sh "$0" "$@"`,
			'fi',
			'unset SEREBRO_CLEAN'
		);
	for (const p of plan.mustBeMissing ?? [])
		out.push('', `if [ -e ${q(p)} ]; then`, `	echo ${shellQuote(`${p} exists now, and a rule is about it. Prepare the sandbox again in Serebro first.`)} >&2`, '	exit 1', 'fi');
	out.push('', `. ${q(path.join(dir, ENV_FILE))}`);
	if (compiled.createDirs.length) out.push(`mkdir -p ${compiled.createDirs.map(q).join(' ')}`);
	out.push(`cd ${q(compiled.workDir)}`);
	for (const step of plan.launch.setup ?? []) out.push('', `echo ${shellQuote(`> ${step.title}`)} >&2`, step.command);
	out.push('', `exec ${plan.launch.run} "$@"`, '');
	return out.join('\n');
}

const read = (file: string) => {
	try {
		return fs.readFileSync(file, 'utf8');
	} catch {
		return null;
	}
};

/** What to show for an environment. Looks at the disk, writes nothing. */
export function launchView(env: StoredEnvironment, compiled: CompiledPolicy): LaunchView {
	const dir = generatedDir(env.id);
	const { plan } = compiled;
	const script = launchScript(env, compiled, dir);
	const onDisk = read(path.join(dir, SCRIPT));
	const files = plan.files.map((f) => ({ path: path.join(dir, path.basename(f.name)), content: f.content }));
	const keyFiles = compiled.secretFiles.map((f) => ({ path: path.join(dir, f.name), content: f.content }));
	const blocked = compiled.report.blocked !== null;
	const fresh = onDisk === script && [...files, ...keyFiles].every((f) => read(f.path) === f.content) && read(path.join(dir, ENV_FILE)) === envFile(compiled);
	return {
		script: onDisk !== null && !blocked ? q(path.join(dir, SCRIPT)) : null,
		stale: onDisk !== null && !fresh,
		steps: blocked
			? []
			: [
					{ title: `Load the variables and go to the ${compiled.report.filesystem.project === 'none' ? 'empty folder it starts in' : 'project'}`, command: `. ${q(path.join(dir, ENV_FILE))}\ncd ${q(compiled.workDir)}` },
					...(plan.launch.setup ?? []),
					{ title: 'Start the agent', command: plan.launch.run }
				],
		files: [...files, { path: path.join(dir, SCRIPT), content: script }, { path: path.join(dir, ENV_FILE), content: null }, ...keyFiles.map((f) => ({ ...f, content: null }))],
		notes: plan.launch.notes ?? []
	};
}

/** Write the sandbox's files and the script. Fails when the environment is blocked. */
export const prepareLaunch = Effect.fn('prepareLaunch')(function* (env: StoredEnvironment) {
	const { compiled, dir } = yield* prepareSandbox(env);
	const write = (name: string, text: string, mode: number) => {
		const at = path.join(dir, name);
		return Effect.tryPromise({
			try: async () => {
				await fs.promises.writeFile(at, text, { mode });
				await fs.promises.chmod(at, mode);
			},
			catch: (cause) => new FileSystemError({ op: 'write', path: at, cause })
		});
	};
	yield* write(ENV_FILE, envFile(compiled), 0o600);
	yield* write(SCRIPT, launchScript(env, compiled, dir), 0o700);
	return launchView(env, compiled);
});

/**
 * Keep an already prepared script in step after a change. One that may no longer start is
 * removed, so an old, looser version cannot be run by mistake.
 */
export const refreshLaunch = Effect.fn('refreshLaunch')(function* (env: StoredEnvironment) {
	const dir = generatedDir(env.id);
	const prepared = fs.existsSync(path.join(dir, SCRIPT));
	if (!prepared) {
		// A chat or a check writes key files too. Drop them: the next one writes what it needs.
		yield* Effect.promise(() => removeKeyFiles(dir));
		return;
	}
	const { report } = yield* compileFor(env);
	if (!report.blocked) return yield* Effect.asVoid(prepareLaunch(env));
	yield* Effect.promise(() => removeKeyFiles(dir));
	yield* Effect.sync(() => {
		for (const f of [SCRIPT, ENV_FILE]) fs.rmSync(path.join(dir, f), { force: true });
	});
});
