import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listHarnesses } from '../harnesses.ts';
import { compilePolicy } from '../policy.ts';
import { describeSandbox } from '../sandbox-backends.ts';
import { loadPlugins } from './load.ts';
import { findCredentialManager, findHarness, findSandbox, resetPlugins } from './registry.ts';

let dir: string;
beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-plugins-'));
	resetPlugins();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const write = (name: string, text: string) => fs.writeFileSync(path.join(dir, name), text);

const SANDBOX = `{ id: 'my-box', label: 'My box', kind: 'container', platforms: ['linux', 'darwin'], capabilities: { write: { support: 'yes' } },
	checks: () => [], compile: (spec) => ({ settings: {}, files: [], unenforceable: [], filesNote: '', launch: { run: line('my-box', ...spec.argv) } }) }`;

describe('loadPlugins', () => {
	it('adds sandboxes and agents, and fills in what a plugin leaves out', async () => {
		write('mine.mjs', `export default ({ line }) => ({ sandboxes: [${SANDBOX}], harnesses: [{ id: 'my-agent', label: 'Mine', binary: 'mine', args: () => [] }] });`);
		expect(await loadPlugins(dir)).toEqual([{ file: 'mine.mjs', sandboxes: ['my-box'], harnesses: ['my-agent'] }]);
		expect(describeSandbox(findSandbox('my-box')!).capabilities.masking).toEqual({ support: 'no', note: 'Not stated by the plugin' });
		expect(listHarnesses().find((h) => h.id === 'my-agent')).toMatchObject({ plugin: 'mine.mjs', defaultModel: 'default' });
	});

	it('reports a bad plugin and carries on', async () => {
		write('a-syntax.mjs', 'export default {');
		write('b-half.mjs', `const line = () => ''; export default { sandboxes: [${SANDBOX}], harnesses: [{ id: 'Bad Id' }] };`);
		write('c-taken.mjs', `export default { harnesses: [{ id: 'codex', label: 'x', binary: 'x', args: () => [] }] };`);
		write('d-good.mjs', `export default { harnesses: [{ id: 'good', label: 'Good', binary: 'good', args: () => [] }] };`);
		const out = await loadPlugins(dir);
		expect(out.map((p) => !!p.error)).toEqual([true, true, true, false]);
		expect(out[1].error).toMatch(/"label" must be a string/);
		expect(findSandbox('my-box')).toBeUndefined();
		expect(out[2].error).toMatch(/already used by a built-in one/);
		expect(findHarness('codex')?.vendor).toBe('OpenAI');
	});

	it('adds credential managers, and keeps the id that means "the sandbox does it"', async () => {
		const manager = (id: string) => `export default { credentialManagers: [{ id: '${id}', label: 'Mine', checks: () => [], compile: () => ({ files: [], wrap: 'mine', note: '' }) }] };`;
		write('a.mjs', manager('my-keys'));
		write('b.mjs', manager('sandbox'));
		write('c.mjs', manager('varlock'));
		const out = await loadPlugins(dir);
		expect(out[0]).toEqual({ file: 'a.mjs', sandboxes: [], harnesses: [], credentialManagers: ['my-keys'] });
		expect(findCredentialManager('my-keys')?.label).toBe('Mine');
		expect(out[1].error).toMatch(/"sandbox" is taken/);
		expect(out[2].error).toMatch(/already used by a built-in one/);
	});

	it('blocks hiding unlisted files with a plugin that does not say it can', async () => {
		write('mine.mjs', `export default ({ line }) => ({ sandboxes: [${SANDBOX}] });`);
		await loadPlugins(dir);
		const env = {
			name: 'x', workspace: dir, harness: 'codex', model: 'default', sandbox: 'my-box', sandboxOptions: {}, approval: 'auto' as const,
			filesystem: { project: 'read-write' as const, reads: 'listed' as const, readWrite: [], denyRead: [], allowRead: [], denyWrite: [] },
			network: { mode: 'open' as const, allowedDomains: [], deniedDomains: [], packageManagers: false, harnessDefaults: true, allowLocalBinding: false },
			policyFile: { mode: 'off' as const, path: '', addAgentNeeds: true }, credentialManager: 'sandbox', credentialManagerOptions: {}, credentialSource: 'none', credentialSourceOptions: {}, credentials: [], id: 'e', createdAt: '', updatedAt: ''
		};
		const { report } = compilePolicy(env, {}, { id: 'my-box', label: 'My box', reason: '', unavailable: null });
		expect(report.blocked).toMatch(/not list|unlisted/i);
		expect(report.filesystem.reads).toBe('listed');
	});

	it('loads the example, which refuses what it cannot enforce', async () => {
		expect(await loadPlugins(path.resolve('examples/plugins'))).toEqual([{ file: 'my-tools.mjs', sandboxes: ['my-box'], harnesses: ['my-agent'] }]);
		const input = {
			name: 'x', workspace: dir, harness: 'my-agent', model: 'default', sandbox: 'my-box', sandboxOptions: {}, approval: 'auto' as const,
			filesystem: { project: 'read-write' as const, reads: 'auto' as const, readWrite: [], denyRead: [], allowRead: [], denyWrite: [] },
			network: { mode: 'limited' as const, allowedDomains: ['a.com'], deniedDomains: [], packageManagers: false, harnessDefaults: true, allowLocalBinding: false },
			policyFile: { mode: 'off' as const, path: '', addAgentNeeds: true }, credentialManager: 'sandbox', credentialManagerOptions: {}, credentialSource: 'none', credentialSourceOptions: {}, credentials: [], id: 'e', createdAt: '', updatedAt: ''
		};
		const compile = (over = {}) => compilePolicy({ ...input, ...over }, {}, { id: 'my-box', label: 'My box', reason: '', unavailable: null });
		expect(compile().report.blocked).toBeNull();
		expect(compile().plan.launch.run).toMatch(/^my-box run --config \S+my-box\.json -- my-agent --yes$/);
		expect(compile({ network: { ...input.network, deniedDomains: ['b.com'] } }).report.blocked).toMatch(/b\.com cannot be blocked/);
	});

	it('is fine without a plugin folder', async () => {
		expect(await loadPlugins(path.join(dir, 'nope'))).toEqual([]);
	});
});
