import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from '@effect/vitest';
import { afterAll, vi } from 'vitest';
import { Effect } from 'effect';
import type { EnvironmentInput } from '#lib/types.ts';
import { DATA_DIR } from './config.ts';
import { varlock } from './credentials/varlock.ts';
import { launchScript, launchView, prepareLaunch, refreshLaunch } from './launch.ts';
import type { SandboxPlugin } from './plugins/api.ts';
import { register, resetPlugins } from './plugins/registry.ts';
import { compileFor, type CompiledPolicy } from './policy.ts';
import { getSandbox } from './sandbox-backends.ts';
import { line } from './shell.ts';
import { Store } from './store.ts';

/** A sandbox that is no sandbox: it prints what the agent would get. */
const fake: SandboxPlugin = {
	id: 'fake',
	label: 'Fake',
	vendor: '',
	homepage: '',
	kind: 'process',
	platforms: ['linux', 'darwin'],
	summary: '',
	capabilities: getSandbox('srt').capabilities,
	settingsLabel: 'settings',
	checks: () => [],
	compile: (spec) => ({
		settings: { allowed: spec.network.allowed },
		files: [{ name: 'fake.json', content: JSON.stringify(spec.network.allowed) }],
		unenforceable: spec.network.denied.map((d) => `${d} cannot be blocked`),
		mustBeMissing: spec.files.denyWrite.map((e) => spec.resolve(e.value)).filter((p) => p.endsWith('later.txt')),
		filesNote: '',
		launch: { setup: [{ title: "it's set up", command: 'echo setup' }], run: line('/bin/sh', '-c', 'pwd; env; printf "arg:%s\\n" "$@"', 'sh') }
	})
};

const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "serebro launch'")));
afterAll(() => fs.rmSync(ws, { recursive: true, force: true }));

const input: EnvironmentInput = {
	name: 'Demo\nrm -rf /',
	workspace: ws,
	harness: 'claude-code',
	model: 'default',
	sandbox: 'fake',
	sandboxOptions: {},
	approval: 'auto',
	filesystem: { project: 'read-write', reads: 'auto', readWrite: [], denyRead: [], allowRead: [], denyWrite: [] },
	network: { mode: 'limited', allowedDomains: [], deniedDomains: [], packageManagers: false, harnessDefaults: true, allowLocalBinding: false },
	policyFile: { mode: 'off', path: '', addAgentNeeds: true },
	credentialManager: 'sandbox',
	credentialManagerOptions: {},
	credentialSource: 'none',
	credentialSourceOptions: {},
	credentials: [{ name: 'KEY', mode: 'direct', injectHosts: [], value: `it's "$HOME" \`x\`` }]
};

describe('launch', () => {
	beforeEach(() => {
		fs.rmSync(DATA_DIR, { recursive: true, force: true });
		resetPlugins();
		register('sandbox', fake, 'fake.mjs');
	});

	it.layer(Store.layer, { buildPerTest: true })((it) => {
		it.effect('writes a script that starts the agent with its own variables only', () =>
			Effect.gen(function* () {
				const env = yield* (yield* Store).createEnvironment(input);
				const view = yield* prepareLaunch(env);
				const dir = path.join(DATA_DIR, 'sandboxes', env.id);
				expect(view).toMatchObject({ stale: false });
				expect(fs.statSync(path.join(dir, 'env.sh')).mode & 0o777).toBe(0o600);
				expect(fs.statSync(path.join(dir, 'launch.sh')).mode & 0o777).toBe(0o700);
				expect(JSON.stringify(view)).not.toContain("it's \\\"$HOME");
				const out = execFileSync('/bin/sh', ['-c', `${view.script} --resume 'a b'`], { encoding: 'utf8', env: { ...process.env, OTHER_SECRET: 'leak' }, stdio: ['ignore', 'pipe', 'ignore'] });
				expect(out).toContain(`setup\n${ws}\n`);
				expect(out).toContain(`KEY=it's "$HOME" \`x\`\n`);
				expect(out).toContain('arg:--resume\narg:a b\n');
				expect(out).not.toContain('OTHER_SECRET');
				expect(out).not.toContain('SEREBRO_CLEAN');
			})
		);

		it.effect('shows when the script is out of date, rewrites it, and removes one that may no longer run', () =>
			Effect.gen(function* () {
				const store = yield* Store;
				const env = yield* store.createEnvironment(input);
				yield* prepareLaunch(env);
				const wider = yield* store.updateEnvironment(env.id, { ...input, network: { ...input.network, allowedDomains: ['a.com'] } });
				const view = Effect.suspend(() => compileFor(wider).pipe(Effect.map((c) => launchView(wider, c))));
				expect((yield* view).stale).toBe(true);
				yield* refreshLaunch(wider);
				expect((yield* view).stale).toBe(false);
				const blocked = yield* store.updateEnvironment(env.id, { ...input, network: { ...input.network, deniedDomains: ['b.com'] } });
				yield* refreshLaunch(blocked);
				expect(fs.existsSync(path.join(DATA_DIR, 'sandboxes', env.id, 'launch.sh'))).toBe(false);
				expect(fs.existsSync(path.join(DATA_DIR, 'sandboxes', env.id, 'env.sh'))).toBe(false);
				expect(yield* Effect.flip(prepareLaunch(blocked))).toMatchObject({ _tag: 'SandboxBlocked' });
			})
		);

		it.effect('stops when a file that a rule is about has appeared since', () =>
			Effect.gen(function* () {
				const env = yield* (yield* Store).createEnvironment({ ...input, filesystem: { ...input.filesystem, denyWrite: ['later.txt'] } });
				const { script } = yield* prepareLaunch(env);
				fs.writeFileSync(path.join(ws, 'later.txt'), '');
				expect(() => execFileSync('/bin/sh', ['-c', script!], { encoding: 'utf8', stdio: 'pipe' })).toThrow(/exists now, and a rule is about it/);
			})
		);
	});

	it('writes masked keys to a file only their manager reads, and removes it with the key', async () => {
		vi.spyOn(varlock, 'checks').mockReturnValue([{ name: 'varlock', ok: true, detail: 'yes' }]);
		register('sandbox', { ...fake, id: 'fake-filter', keyProxy: 'own-filter' }, 'test');
		await Effect.runPromise(
			Effect.gen(function* () {
				const store = yield* Store;
				const masked: EnvironmentInput = {
					...input,
					sandbox: 'fake-filter',
					credentialManager: 'varlock',
					credentials: [{ name: 'KEY', mode: 'masked', injectHosts: ['api.anthropic.com'], value: 'sk-real' }]
				};
				const env = yield* store.createEnvironment(masked);
				yield* prepareLaunch(env);
				const dir = path.join(DATA_DIR, 'sandboxes', env.id);
				const holding = () => fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile() && fs.readFileSync(path.join(dir, f), 'utf8').includes('sk-real'));
				expect(holding()).toEqual(['key-KEY']);
				expect(fs.statSync(path.join(dir, 'key-KEY')).mode & 0o777).toBe(0o600);
				const without = yield* store.updateEnvironment(env.id, { ...masked, credentials: [] });
				yield* refreshLaunch(without);
				expect(holding()).toEqual([]);
				expect(fs.existsSync(path.join(dir, 'key-KEY'))).toBe(false);
			}).pipe(Effect.provide(Store.layer))
		);
	});

	it('cannot be broken out of by a name', () => {
		const compiled = { plan: { launch: { run: 'true' } }, report: { sandbox: { label: 'Fake', kind: 'container' } }, createDirs: [] } as unknown as CompiledPolicy;
		expect(launchScript({ name: input.name }, compiled, '/d').split('\n')[1]).toBe('# Demo rm -rf /: Fake');
	});
});
