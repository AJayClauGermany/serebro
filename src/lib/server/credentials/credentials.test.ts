import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as toml from '@decimalturn/toml-patch';
import type { CredentialManagerPlugin, CredentialSpec } from '../plugins/api.ts';
import { compilePolicy } from '../policy.ts';
import { sandboxFit } from '../fit.ts';
import type { StoredEnvironment } from '../schemas.ts';
import { getSandbox } from '../sandbox-backends.ts';
import { fnox } from './fnox.ts';
import { secretspec } from './secretspec.ts';
import { placeholderFor } from './shared.ts';
import { varlock } from './varlock.ts';

let root: string;
beforeAll(() => {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-credentials-')));
	fs.mkdirSync(path.join(root, 'project'));
	fs.mkdirSync(path.join(root, 'keys'));
	fs.writeFileSync(path.join(root, 'keys', '.env.schema'), 'KEY=x');
	fs.writeFileSync(path.join(root, 'project', '.env.schema'), 'KEY=x');
	for (const m of [varlock, fnox, secretspec]) vi.spyOn(m, 'checks').mockReturnValue([{ name: m.id, ok: true, detail: 'yes' }]);
});
afterAll(() => {
	fs.rmSync(root, { recursive: true, force: true });
	vi.restoreAllMocks();
});

const spec = (over: Partial<CredentialSpec> = {}): CredentialSpec => ({
	dir: '/data/env',
	certDir: '/cache/certs/env',
	keys: [{ name: 'ANTHROPIC_API_KEY', hosts: ['api.anthropic.com', '*.example.com'], file: '/data/env/key-ANTHROPIC_API_KEY' }],
	direct: [],
	options: {},
	behindProxy: false,
	writable: [path.join(root, 'project')],
	resolve: (p) => path.resolve(root, 'project', p.replace(/^~/, path.join(root, 'home'))),
	stat: (p) => (fs.existsSync(p) ? (fs.statSync(p).isDirectory() ? 'dir' : 'file') : null),
	which: () => null,
	...over
});
const file = (name: string, over?: Partial<CredentialSpec>, m: CredentialManagerPlugin = varlock) => m.compile!(spec(over)).files.find((f) => f.name === name)!.content;
const put = (name: string, text: string) => {
	const at = path.join(root, name);
	fs.mkdirSync(path.dirname(at), { recursive: true });
	fs.writeFileSync(at, text);
	return at;
};
/** What a source makes of a file of yours. */
const lookUp = (m: CredentialManagerPlugin, options: Record<string, string>) => {
	const { writable, resolve, stat } = spec();
	return m.source!.compile({ options, writable, resolve, stat });
};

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

	it('gets a key that is looked up from the script it is given', () => {
		expect(file('keys.env.schema', { keys: [{ name: 'KEY', hosts: ['a.com'], lookUp: '/data/env/look-up.sh' }] })).toContain("KEY=exec(`/bin/sh '/data/env/look-up.sh' KEY`)");
	});

	it('refuses what it would misread', () => {
		expect(varlock.compile!(spec({ dir: "/data/it's" })).blocks!.join()).toMatch(/cannot take this path/);
		expect(varlock.compile!(spec({ keys: [{ name: 'K', hosts: ['a.com", "b.com'], file: '/k' }] })).blocks!.join()).toMatch(/host names/);
	});

	it('gives every key a placeholder that is not part of another one', () => {
		const all = ['KEY', 'KEY_2', 'MY_KEY', 'KEY_A', 'ANTHROPIC_API_KEY'].map((n) => placeholderFor(n));
		for (const a of all) expect(all.filter((b) => b.includes(a))).toEqual([a]);
	});
});

describe('fnox', () => {
	const config = (over?: Partial<CredentialSpec>) => toml.parse(file('keys.fnox.toml', over, fnox)) as any;
	const blocks = (over?: Partial<CredentialSpec>) => fnox.compile!(spec(over)).blocks!.join('\n');

	it('writes one rule per host and header, all with the same placeholder', () => {
		const c = config();
		expect(c.proxy.egress).toBe('permissive');
		expect(new Set(c.proxy.rules.map((r: any) => r.domain))).toEqual(new Set(['api.anthropic.com', '*.example.com']));
		expect(c.proxy.rules.map((r: any) => r.header)).toEqual(expect.arrayContaining(['authorization', 'x-api-key']));
		expect(new Set(c.proxy.rules.map((r: any) => r.placeholder)).size).toBe(1);
		expect(c.secrets).toEqual({ ANTHROPIC_API_KEY: { if_missing: 'error' } });
	});

	it('gives the agent nothing over MCP, and does not look for other settings', () => {
		expect(config().mcp).toEqual({ tools: [], secrets: [] });
		expect(config().root).toBe(true);
		expect(file('keys.sh', {}, fnox)).toMatch(/FNOX_CONFIG_DIR=\/data\/env\/fnox-none/);
	});

	it('refuses to block what a wildcard allows, and drops what is blocked entirely', () => {
		const network = (allowed: string[], denied: string[]) => ({ keys: [], network: { allowed, denied } });
		expect(blocks(network(['*.example.com'], ['bad.example.com']))).toMatch(/cannot block bad\.example\.com/);
		// Two names in front are not covered in the first place.
		expect(blocks(network(['*.example.com'], ['a.b.example.com']))).toBe('');
		const c = config(network(['a.com', 'b.com', 'c.d.com'], ['a.com', '*.d.com']));
		expect(c.proxy.egress).toBe('strict');
		expect(c.proxy.allow_domains).toEqual(['b.com']);
	});

	it('does not open a host by way of a key', () => {
		const network = { allowed: ['b.com'], denied: [] };
		expect(blocks({ keys: [{ name: 'K', hosts: ['a.com'], file: '/k' }], network })).toMatch(/nowhere to go/);
		const c = config({ keys: [{ name: 'K', hosts: ['a.com', 'b.com'], file: '/k' }], network });
		expect(new Set(c.proxy.rules.map((r: any) => r.domain))).toEqual(new Set(['b.com']));
	});

	it('may be let into private networks, never this machine or the cloud metadata address', () => {
		expect(config({ options: { networks: '10.1.0.0/16, 192.168.1.20' } }).proxy.allow_private).toEqual(['10.1.0.0/16', '192.168.1.20']);
		for (const networks of ['127.0.0.1', '169.254.169.254', '0.0.0.0/0', '10.0.0.0/1', '::1', 'localhost', '172.32.0.1']) expect(blocks({ options: { networks } }), networks).toMatch(/private networks/);
	});
});

describe('looking keys up', () => {
	it.each([
		[varlock, 'schema', '.env.schema', 'KEY=x', "printenv --path"],
		[fnox, 'config', 'fnox.toml', '[secrets.KEY]\ndefault = "x"\n', '--non-interactive'],
		[secretspec, 'manifest', 'secretspec.toml', '[project]\nname = "x"\n', '--reason']
	] as const)('refuses a file the agent could change (%#)', (m, option, name, text, how) => {
		const mine = put(`${m.id}/${name}`, text);
		put(`project/${name}`, text);
		const good = lookUp(m, { [option]: mine });
		expect(good.blocks).toEqual([]);
		expect(good.print).toContain(mine);
		expect(good.print).toContain(how);
		expect(good.denyRead!.map((e) => e.value)).toContain(mine);
		// A folder is as good as the file in it.
		expect(lookUp(m, { [option]: path.dirname(mine) }).print).toContain(mine);
		expect(lookUp(m, { [option]: name }).blocks!.join()).toMatch(/agent can write/);
		expect(lookUp(m, { [option]: '../nowhere' }).blocks!.join()).toMatch(/cannot find/);
		expect(lookUp(m, {}).blocks!.join()).toMatch(/Choose your/);
	});

	it.each([
		[varlock, 'schema', 'inc/.env.schema', '# @import(../project/theirs)\n# ---\nKEY=x'],
		[fnox, 'config', 'inc/fnox.toml', 'import = ["../project/theirs"]\n'],
		[secretspec, 'manifest', 'inc/secretspec.toml', '[project]\nname = "x"\nextends = ["../project/theirs"]\n']
	] as const)('refuses one that includes a file the agent could change (%#)', (m, option, name, text) => {
		put('project/theirs', '');
		expect(lookUp(m, { [option]: put(name, text) }).blocks!.join()).toMatch(/theirs, which your .* includes, is in a folder the agent can write/);
	});

	it('hides the .env files SecretSpec reads', () => {
		const manifest = put('ss/secretspec.toml', '[project]\nname = "x"\n');
		const env = put('ss/.env.keys', 'KEY=x');
		expect(lookUp(secretspec, { manifest, provider: 'dotenv:.env.keys' }).denyRead!.map((e) => e.value)).toContain(env);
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
		filesystem: { project: 'read-write', reads: 'auto', readWrite: [], denyRead: [], allowRead: [], denyWrite: [] },
		network: { mode: 'limited', allowedDomains: [], deniedDomains: [], packageManagers: false, harnessDefaults: true, allowLocalBinding: false },
		policyFile: { mode: 'off', path: '', addAgentNeeds: true },
		credentialManager: 'varlock',
		credentialManagerOptions: {},
		credentialSource: 'none',
		credentialSourceOptions: {},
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

	it('fnox pairs with the same sandboxes', () => {
		for (const id of ['srt', 'nono', 'docker', 'podman', 'yolobox', 'smolvm', 'fence', 'safehouse']) {
			const c = compile(id, { credentialManager: 'fnox' }, SECRET, id === 'safehouse' ? 'darwin' : 'linux');
			expect(c.report.blocked, id).toBeNull();
			expect(JSON.stringify([c.env, c.plan, c.report]), id).not.toContain('sk-very-secret');
			const { egress } = (toml.parse(c.plan.files.find((f) => f.name === 'keys.fnox.toml')!.content) as any).proxy;
			expect(egress, id).toBe(['srt', 'nono'].includes(id) ? 'permissive' : 'strict');
			for (const f of c.plan.files.filter((f) => f.name.endsWith('.sh'))) expect(() => execFileSync('sh', ['-n'], { input: f.content }), f.name).not.toThrow();
		}
	});

	const source = () => ({ credentialSource: 'fnox', credentialSourceOptions: { config: put('keys/fnox.toml', '[secrets.ANTHROPIC_API_KEY]\ndefault = "x"\n') } });

	it('looks up a masked key for whoever masks it', () => {
		expect(compile('nono', {}, {}).report.credentials.missing.map((m) => m.value)).toContain('ANTHROPIC_API_KEY');
		for (const credentialManager of ['varlock', 'fnox']) {
			const c = compile('nono', { ...source(), credentialManager }, {});
			expect(c.report.blocked).toBeNull();
			expect(c.report.credentials.missing).toEqual([]);
			expect(c.report.credentials.masked[0].note).toMatch(/Looked up with fnox/);
			expect(c.secretFiles).toEqual([]);
			expect(c.plan.files.map((f) => f.name)).toContain('look-up.sh');
			expect(c.plan.files.find((f) => f.name === 'keys.sh' || f.name === 'keys.env.schema')).toBeDefined();
			// The value must not be in the environment of the program that runs the sandbox.
			expect(c.plan.exec).not.toContain('fetch.sh');
		}
	});

	it('puts a direct key in the environment before the sandbox starts, without any masking', () => {
		const direct = { ...source(), credentialManager: 'sandbox', credentials: [{ name: 'ANTHROPIC_API_KEY', mode: 'direct' as const, injectHosts: [] }], network: { ...env().network, mode: 'none' as const } };
		for (const id of ['srt', 'docker']) {
			const c = compile(id, direct, {});
			expect(c.report.blocked).toBeNull();
			expect(c.plan.launch.run).toMatch(/^\/bin\/sh \S+fetch\.sh \/bin\/sh -c /);
			expect(c.plan.files.find((f) => f.name === 'fetch.sh')!.content).toContain('export ANTHROPIC_API_KEY');
			expect(c.env).not.toHaveProperty('ANTHROPIC_API_KEY');
		}
		// Vercel gets the keys in a step before the agent starts.
		expect(compile('vercel', direct, {}).report.blocked).toMatch(/cannot be looked up/);
	});

	it('prefers a saved value, and needs a file to look in', () => {
		expect(compile('nono', source()).plan.files.map((f) => f.name)).not.toContain('look-up.sh');
		expect(compile('nono', { credentialSource: 'fnox' }, {}).report.blocked).toMatch(/Choose your fnox config/);
	});

	it('does not hold a missing file against every sandbox', () => {
		const fit = sandboxFit(env({ credentialSource: 'fnox' }), {});
		expect(fit.find((f) => f.id === 'nono')?.ok).toBe(true);
		expect(fit.find((f) => f.id === 'vercel')?.reason).toMatch(/cannot be paired/);
	});

	it('blocks when the manager is unknown', () => {
		expect(compile('nono', { credentialManager: 'gone' }).report.blocked).toMatch(/does not know a credential manager called "gone"/);
		expect(compile('nono', { credentialManager: 'secretspec' }).report.blocked).toMatch(/only looks keys up/);
		expect(compile('nono', { credentialSource: 'gone' }).report.blocked).toMatch(/cannot look keys up with "gone"/);
	});
});
