import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CredentialSpec } from '../plugins/api.ts';
import { compilePolicy } from '../policy.ts';
import type { StoredEnvironment } from '../schemas.ts';
import { getSandbox } from '../sandbox-backends.ts';
import { placeholderFor, varlock } from './varlock.ts';

let root: string;
beforeAll(() => {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-varlock-')));
	fs.mkdirSync(path.join(root, 'project'));
	fs.mkdirSync(path.join(root, 'keys'));
	fs.writeFileSync(path.join(root, 'keys', '.env.schema'), 'KEY=x');
	fs.writeFileSync(path.join(root, 'project', '.env.schema'), 'KEY=x');
	vi.spyOn(varlock, 'checks').mockReturnValue([{ name: 'varlock', ok: true, detail: 'yes' }]);
});
afterAll(() => {
	fs.rmSync(root, { recursive: true, force: true });
	vi.restoreAllMocks();
});

const spec = (over: Partial<CredentialSpec> = {}): CredentialSpec => ({
	dir: '/data/env',
	certDir: '/cache/certs/env',
	keys: [{ name: 'ANTHROPIC_API_KEY', mode: 'masked', hosts: ['api.anthropic.com', '*.example.com'], file: '/data/env/key-ANTHROPIC_API_KEY' }],
	options: {},
	writable: [path.join(root, 'project')],
	resolve: (p) => path.resolve(root, 'project', p),
	stat: (p) => (fs.existsSync(p) ? (fs.statSync(p).isDirectory() ? 'dir' : 'file') : null),
	which: () => null,
	...over
});
const file = (name: string, over?: Partial<CredentialSpec>) => varlock.compile(spec(over)).files.find((f) => f.name === name)!.content;

describe('varlock', () => {
	it('writes a schema that points at the key file and names the hosts', () => {
		expect(file('keys.env.schema')).toContain(
			[
				'# @sensitive',
				'# @proxy(domain=["api.anthropic.com", "*.example.com"])',
				'# @placeholder=sk-ant-api03-serebro-placeholder-anthropic-api-key-0000',
				"ANTHROPIC_API_KEY=exec(`cat '/data/env/key-ANTHROPIC_API_KEY'`)"
			].join('\n')
		);
	});

	it('takes only the value from your own schema', () => {
		const own = path.join(root, 'keys', '.env.schema');
		const keys = [{ name: 'KEY', mode: 'direct' as const, hosts: [] }];
		const text = file('keys.env.schema', { options: { schema: own }, keys });
		expect(text).toContain('# @proxy=passthrough');
		expect(text).toContain(`printenv --path '${own}' KEY`);
		expect(text).not.toContain('@import');
	});

	it('refuses a schema the agent could change, because Varlock runs commands from it', () => {
		const blocks = (schema: string) => varlock.compile(spec({ options: { schema } })).blocks!.join('\n');
		expect(blocks('.env.schema')).toMatch(/agent can write/);
		expect(blocks(path.join(root, 'keys', '.env.schema'))).toBe('');
		expect(blocks('../nowhere')).toMatch(/cannot find/);
	});

	it('refuses what it would misread', () => {
		expect(varlock.compile(spec({ dir: "/data/it's" })).blocks!.join()).toMatch(/cannot take this path/);
		expect(varlock.compile(spec({ keys: [{ name: 'K', mode: 'masked', hosts: ['a.com", "b.com'], file: '/k' }] })).blocks!.join()).toMatch(/host names/);
	});

	it('gives every key a placeholder that is not part of another one', () => {
		const all = ['KEY', 'KEY_2', 'MY_KEY', 'KEY_A', 'ANTHROPIC_API_KEY'].map(placeholderFor);
		for (const a of all) expect(all.filter((b) => b.includes(a))).toEqual([a]);
	});

	it('writes a script a shell accepts', () => {
		const at = path.join(root, 'keys.sh');
		fs.writeFileSync(at, file('keys.sh'));
		expect(() => execFileSync('/bin/sh', ['-n', at])).not.toThrow();
	});
});

describe('a credential manager in front of a sandbox', () => {
	const env = (over: Partial<StoredEnvironment> = {}): StoredEnvironment => ({
		id: 'e1',
		name: 'Demo',
		workspace: path.join(root, 'project'),
		harness: 'claude-code',
		model: 'default',
		sandbox: 'nono',
		sandboxOptions: {},
		approval: 'auto',
		filesystem: { reads: 'auto', readWrite: [], denyRead: [], allowRead: [], denyWrite: [] },
		network: { mode: 'limited', allowedDomains: [], deniedDomains: [], packageManagers: false, harnessDefaults: true, allowLocalBinding: false },
		policyFile: { mode: 'off', path: '', addAgentNeeds: true },
		credentialManager: 'varlock',
		credentialManagerOptions: {},
		credentials: [{ name: 'ANTHROPIC_API_KEY', mode: 'masked', injectHosts: [] }],
		createdAt: '',
		updatedAt: '',
		...over
	});
	const SECRET = { ANTHROPIC_API_KEY: 'sk-very-secret' };
	const compile = (id: string, over = {}, secrets: Record<string, string> = SECRET, platform: NodeJS.Platform = 'linux') => compilePolicy(env(over), secrets, { id, label: getSandbox(id).label, reason: '', unavailable: null }, platform);

	it.each(['srt', 'nono'])('%s: keeps the real value out of every variable and generated file', (id) => {
		const c = compile(id);
		expect(c.report.blocked).toBeNull();
		expect(c.report.credentials.manager?.id).toBe('varlock');
		expect(JSON.stringify([c.env, c.plan, c.report])).not.toContain('sk-very-secret');
		expect(c.secretFiles).toEqual([{ name: 'key-ANTHROPIC_API_KEY', content: 'sk-very-secret' }]);
		expect(c.plan.exec).toMatch(/keys\.sh \/bin\/sh -c /);
		expect(c.plan.launch.run).toMatch(/keys\.sh \/bin\/sh -c /);
		// With no hosts given, the key can go to the allowed domains.
		expect(c.plan.files.find((f) => f.name === 'keys.env.schema')?.content).toContain('domain=["api.anthropic.com"]');
	});

	it.each(['docker', 'podman', 'yolobox', 'smolvm', 'fence', 'safehouse'])('%s: does the filtering where it is the only way out', (id) => {
		const c = compile(id, {}, SECRET, id === 'safehouse' ? 'darwin' : 'linux');
		expect(c.report.blocked).toBeNull();
		expect(JSON.stringify([c.env, c.plan, c.report])).not.toContain('sk-very-secret');
		const schema = c.plan.files.find((f) => f.name === 'keys.env.schema')!.content;
		expect(schema).toContain('egress="strict"');
		expect(schema).not.toContain('egress="permissive"');
		// Every script it comes with is one the shell can read.
		for (const f of c.plan.files.filter((f) => f.name.endsWith('.sh'))) expect(() => execFileSync('sh', ['-n'], { input: f.content }), f.name).not.toThrow();
	});

	it('leaves the filtering to a sandbox that sends it only what is allowed', () => {
		for (const id of ['srt', 'nono']) expect(compile(id).plan.files.find((f) => f.name === 'keys.env.schema')!.content).toContain('egress="permissive"');
	});

	it('refuses an open network where it is the only way out, and sandboxes it cannot be that for', () => {
		expect(compile('docker', { network: { ...env().network, mode: 'open' } }).report.blocked).toMatch(/network cannot be open with Docker and Varlock together/);
		for (const id of ['asb', 'brig', 'openshell', 'vercel', 'apple-container']) expect(compile(id).report.blocked, id).toMatch(/cannot be paired with Varlock/);
		expect(compile('microsandbox').report.blocked).toMatch(/can mask keys itself/);
	});

	it('limits websites without any key, for a sandbox that cannot', () => {
		const c = compile('docker', { credentials: [], network: { ...env().network, allowedDomains: ['*.example.com'], deniedDomains: ['bad.example.com'] } });
		expect(c.report.blocked).toBeNull();
		const schema = c.plan.files.find((f) => f.name === 'keys.env.schema')!.content;
		expect(schema).toContain('egress="strict"');
		expect(schema).toContain('*.example.com');
		expect(schema).toContain('bad.example.com');
		expect(compile('fence', { credentials: [] }).plan.launch.run).not.toContain('keys.sh');
	});

	it('stays out of the way when no key needs it', () => {
		const c = compile('docker', { network: { ...env().network, mode: 'none' }, credentials: [{ name: 'ANTHROPIC_API_KEY', mode: 'direct', injectHosts: [] }] });
		expect(c.report.blocked).toBeNull();
		expect(c.plan.launch.run).not.toContain('keys.sh');
	});

	it('looks up keys without a value, and only with a schema', () => {
		expect(compile('nono', {}, {}).report.credentials.missing.map((m) => m.value)).toContain('ANTHROPIC_API_KEY');
		const c = compile('nono', { credentialManagerOptions: { schema: path.join(root, 'keys', '.env.schema') } }, {});
		expect(c.report.blocked).toBeNull();
		expect(c.report.credentials.missing).toEqual([]);
		expect(c.secretFiles).toEqual([]);
	});

	it('blocks when the manager is unknown', () => {
		expect(compile('nono', { credentialManager: 'gone' }).report.blocked).toMatch(/does not know a credential manager called "gone"/);
	});
});
