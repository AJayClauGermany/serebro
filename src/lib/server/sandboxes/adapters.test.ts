import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compilePolicy } from '../policy.ts';
import type { StoredEnvironment } from '../schemas.ts';
import { getSandbox, type ResolvedBackend } from '../sandbox-backends.ts';
import { SANDBOXES } from './index.ts';

let root: string;
let ws: string;
beforeAll(() => {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-adapters-')));
	ws = path.join(root, 'my app');
	fs.mkdirSync(path.join(ws, '.git', 'hooks'), { recursive: true });
	fs.mkdirSync(path.join(ws, 'private', 'open'), { recursive: true });
	fs.writeFileSync(path.join(ws, '.env'), 'SECRET=1');
	fs.writeFileSync(path.join(ws, 'secret.txt'), 'x');
	fs.mkdirSync(path.join(root, 'lib'));
	fs.symlinkSync(path.join(root, 'lib'), path.join(ws, 'link'));
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

type Over = Omit<Partial<StoredEnvironment>, 'filesystem' | 'network'> & {
	filesystem?: Partial<StoredEnvironment['filesystem']>;
	network?: Partial<StoredEnvironment['network']>;
};
const env = (over: Over = {}): StoredEnvironment => ({
	id: 'E1',
	name: 'Demo',
	workspace: ws,
	harness: 'claude-code',
	model: 'default',
	sandbox: 'auto',
	sandboxOptions: {},
	approval: 'auto',
	policyFile: { mode: 'off', path: '', addAgentNeeds: true },
	credentialManager: 'sandbox',
	credentialManagerOptions: {},
	credentialSource: 'none',
	credentialSourceOptions: {},
	credentials: [],
	createdAt: '',
	updatedAt: '',
	...over,
	filesystem: { project: 'read-write', reads: 'auto', readWrite: [], denyRead: [], allowRead: [], denyWrite: [], ...over.filesystem },
	network: { mode: 'limited', allowedDomains: [], deniedDomains: [], packageManagers: false, harnessDefaults: true, allowLocalBinding: false, ...over.network }
});
const on = (id: string): ResolvedBackend => ({ id, label: getSandbox(id).label, reason: 'test', unavailable: null });
const compile = (id: string, over?: Over, secrets: Record<string, string> = {}, platform: NodeJS.Platform = 'linux') => compilePolicy(env(over), secrets, on(id), platform);
const open = { network: { mode: 'open' as const } };
const key = (mode: 'direct' | 'masked', injectHosts: string[] = []) => ({ credentials: [{ name: 'ANTHROPIC_API_KEY', mode, injectHosts }] });
const SECRET = { ANTHROPIC_API_KEY: 'sk-very-secret' };

const file = (c: ReturnType<typeof compile>, name: string) => c.plan.files.find((f) => f.name === name)!.content;

describe('fence', () => {
	const json = (over?: Over, platform?: NodeJS.Platform) => JSON.parse(file(compile('fence', over, {}, platform), 'fence.json'));

	it('writes the rules it is given', () => {
		const s = json({ filesystem: { denyRead: ['secret.txt'], denyWrite: ['.env'] }, network: { allowedDomains: ['a.com'], deniedDomains: ['b.com'] } });
		expect(s.network).toMatchObject({ deniedDomains: ['b.com'], allowLocalOutbound: false });
		expect(s.network.allowedDomains).toEqual(expect.arrayContaining(['a.com', 'api.anthropic.com']));
		expect(s.filesystem.denyRead).toContain(path.join(ws, 'secret.txt'));
		expect(s.filesystem.denyWrite).toContain(path.join(ws, '.env'));
		expect(s.filesystem.defaultDenyRead).toBe(false);
		expect(json({ filesystem: { reads: 'listed' } }).filesystem.defaultDenyRead).toBe(true);
	});

	it('refuses what it cannot hold the agent to', () => {
		expect(compile('fence', open).report.blocked).toMatch(/cannot be opened completely/);
		// The agent could rename the folder around it.
		expect(compile('fence', { filesystem: { denyRead: ['private/open'] } }).report.blocked).toMatch(/cannot be hidden for good/);
		expect(compile('fence', { filesystem: { denyWrite: ['nope.txt'] } }).report.blocked).toMatch(/does not exist yet/);
		expect(compile('fence', { filesystem: { denyWrite: ['nope.txt'] } }, {}, 'darwin').report.blocked).toBeNull();
		expect(compile('fence', { network: { allowedDomains: ['*'] } }).report.blocked).toMatch(/cannot use the website/);
	});

	it('refuses what a later mount would undo', () => {
		// Fence mounts --expose-host-path-rw last, so nothing holds inside a folder that needs it.
		fs.writeFileSync(path.join(ws, 'private', 'keep.txt'), 'x');
		expect(compile('fence', { filesystem: { denyWrite: ['private/keep.txt'] } }).report.blocked).toMatch(/cannot be protected for good/);
		const inHidden = { readWrite: [path.join(ws, 'private', 'open')], denyRead: ['private'] };
		fs.writeFileSync(path.join(ws, 'private', 'open', 'a.txt'), 'x');
		expect(compile('fence', { filesystem: { ...inHidden, denyWrite: ['private/open/a.txt'] } }).report.blocked).toMatch(/can only share as a whole/);
	});

	it('puts a writable folder back on top of a read-only one', () => {
		const c = compile('fence', { filesystem: { denyWrite: ['private'], readWrite: ['private/open'] } });
		expect(c.report.blocked ?? '').not.toMatch(/open is inside it/);
		expect(c.plan.launch.run).toContain(`--expose-host-path-rw '${path.join(ws, 'private', 'open')}'`);
		expect(compile('fence', { filesystem: { denyWrite: ['private'], readWrite: ['private/open'] } }, {}, 'darwin').report.blocked).toMatch(/open is inside it/);
	});

	it('reads its own settings back', () => {
		const text = file(compile('fence', { filesystem: { reads: 'open', denyRead: ['secret.txt'] }, network: { deniedDomains: ['b.com'] } }), 'fence.json');
		const back = getSandbox('fence').import!.parse(text);
		expect(back.network).toMatchObject({ mode: 'limited', deniedDomains: ['b.com'] });
		expect(back.filesystem).toMatchObject({ reads: 'open', denyRead: expect.arrayContaining([path.join(ws, 'secret.txt')]) });
		expect(getSandbox('fence').import!.parse('{ "extends": "code", "command": { "deny": ["x"] }, }').ignored.join()).toMatch(/extends.*command\.deny/);
	});
});

describe('yolobox, Agent Safehouse and smolvm', () => {
	it('yolobox never starts from the project, whose settings file the agent can write', () => {
		const c = compile('yolobox', { ...open, filesystem: { denyRead: ['secret.txt', 'private'], denyWrite: ['.env'] } });
		expect(c.report.blocked).toBeNull();
		const script = file(c, 'yolobox.sh');
		expect(script).toMatch(/^mkdir -p \S+\/yolobox && cd \S+\/yolobox \|\| exit 1$/m);
		expect(script).toContain('--no-project');
		expect(script).toContain(`--tmpfs=${path.join(ws, 'private')}`);
		expect(script).toContain(`${path.join(ws, '.env')}:${path.join(ws, '.env')}:ro`);
		expect(compile('yolobox', { ...open, harness: 'goose' }).report.blocked).toMatch(/not in yolobox's image/);
	});

	it('Safehouse gets the stricter rules last, and a link cannot be swapped', () => {
		const c = compile('safehouse', { ...open, filesystem: { denyRead: ['private'], allowRead: ['private/open'], denyWrite: ['link', 'a/b.txt'] } }, {}, 'darwin');
		expect(c.report.blocked).toBeNull();
		const p = file(c, 'serebro.sb');
		const hide = p.indexOf(`(deny file-read* file-read-data file-read-metadata file-write* (subpath "${path.join(ws, 'private')}"))`);
		expect(hide).toBeGreaterThan(-1);
		expect(p.indexOf(`(allow file-read* file-read-data file-read-metadata (subpath "${path.join(ws, 'private', 'open')}"))`)).toBeGreaterThan(hide);
		for (const locked of [path.join(ws, 'link'), path.join(root, 'lib'), path.join(ws, 'a', 'b.txt')]) expect(p).toContain(`(subpath "${locked}")`);
		expect(p).toContain(`(literal "${path.join(ws, 'a')}")`);
		expect(p).toContain('(deny network-outbound (remote ip "localhost:*"))');
		expect(c.plan.launch.run).toContain('--trust-workdir-config=false');
		expect(file(compile('safehouse', { network: { mode: 'none' } }, {}, 'darwin'), 'serebro.sb')).toContain('\n(deny network-outbound)\n');
	});

	it('smolvm keeps private addresses closed, and shares folders only', () => {
		const run = (over?: Over) => compile('smolvm', over).plan.launch.run;
		expect(run({ network: { allowedDomains: ['*.example.com'] } })).toMatch(/--net --block-private --enforce-sni .*--allow-host-pattern '\*\.example\.com'/);
		expect(run(open)).toMatch(/--net --block-private/);
		expect(run({ network: { mode: 'none' } })).not.toContain('--net');
		expect(compile('smolvm', { network: { allowedDomains: ['*.example.com'], deniedDomains: ['bad.example.com'] } }).report.blocked).toMatch(/bad\.example\.com cannot be blocked/);
		fs.writeFileSync(path.join(root, 'notes.txt'), 'x');
		expect(compile('smolvm', { filesystem: { allowRead: [path.join(root, 'notes.txt')] } }).report.blocked).toMatch(/can only share folders/);
	});
});

describe('every sandbox', () => {
	for (const s of SANDBOXES) {
		it(`${s.id}: never writes a secret value into its plan`, () => {
			for (const mode of ['direct', 'masked'] as const) {
				const c = compile(s.id, { ...key(mode, ['api.anthropic.com']) }, SECRET);
				expect(JSON.stringify([c.plan, c.report])).not.toContain('sk-very-secret');
			}
		});

		it(`${s.id}: blocks, rather than ignores, what it says it cannot do`, () => {
			const { capabilities: can } = s;
			if (can.domains.support === 'no') expect(compile(s.id).report.blocked).toMatch(/cannot be limited/);
			if (can.masking.support === 'no') expect(compile(s.id, { ...open, ...key('masked') }, SECRET).report.blocked).toMatch(/ANTHROPIC_API_KEY cannot be masked/);
			if (can.hide.support === 'no') expect(compile(s.id, { filesystem: { denyRead: ['secret.txt'] } }).report.blocked).toMatch(/secret\.txt" cannot be hidden/);
			if (can.protect.support === 'no') expect(compile(s.id, { filesystem: { denyWrite: ['secret.txt'] } }).report.blocked).toMatch(/secret\.txt" cannot be (made )?read-only/);
			if (can.offline.support === 'no') expect(compile(s.id, { network: { mode: 'none' } }).report.blocked).toMatch(/cannot be turned off/);
		});

		it(`${s.id}: gives the same plan for the same input`, () => {
			expect(compile(s.id).report.hash).toBe(compile(s.id).report.hash);
		});
	}
});

describe('a folder in a folder in a folder', () => {
	const at = () => path.join(ws, 'private');
	const mounts = (filesystem: Over['filesystem']) => {
		const c = compile('docker', { ...open, filesystem });
		const list = (c.plan.settings as { arguments: string[] }).arguments.map(String).filter((a) => a.includes(at()));
		const where = (a: string) => /^\/([^,:]+)/.exec(a.slice(a.lastIndexOf(at()) + at().length))?.[1] ?? '.';
		return { blocked: c.report.blocked, list: list.map((a) => `${a.includes('tmpfs') ? 'none' : a.includes('readonly') ? 'read' : 'write'} ${where(a)}`) };
	};
	it('is mounted outermost first in Docker', () => {
		fs.writeFileSync(path.join(ws, 'private', 'open', 'a.txt'), 'x');
		// writable > read-only > writable > read-only
		expect(mounts({ denyWrite: ['private', 'private/open/a.txt'], readWrite: ['private/open'] })).toEqual({ blocked: null, list: ['read .', 'write open', 'read open/a.txt'] });
		// writable > hidden > writable > read-only: the last one used to be left out.
		expect(mounts({ denyRead: ['private'], denyWrite: ['private/open/a.txt'], readWrite: ['private/open'] })).toEqual({ blocked: null, list: ['none .', 'write open', 'read open/a.txt'] });
	});
	it('is refused where only whole folders can be shared', () => {
		expect(compile('sbx', { ...open, filesystem: { denyWrite: ['private'], readWrite: ['private/open'] } }).report.blocked).toMatch(/cannot be read-only/);
	});
	it('is hidden and given back by sandbox-runtime on Linux', () => {
		const fsOf = (over: Over['filesystem'], platform?: NodeJS.Platform) => {
			const c = compile('srt', { filesystem: { reads: 'listed', ...over } }, {}, platform);
			return { ...(c.plan.settings as { filesystem: Record<'denyRead' | 'allowRead' | 'denyWrite', unknown[]> }).filesystem, dropped: c.plan.dropped, warnings: c.report.warnings };
		};
		const nested = { denyWrite: ['private', '.env'], readWrite: ['private/open'] };
		const linux = fsOf(nested);
		expect(linux.denyRead).toEqual(expect.arrayContaining(['private', 'private/open']));
		expect(linux.allowRead).toContain('private');
		expect(linux.denyWrite).not.toContain('private');
		expect(linux.denyWrite).toContain('.env');
		expect(linux.dropped).toEqual([]);
		// Without an island nothing is different.
		expect(fsOf({ denyWrite: ['private'] }).denyWrite).toContain('private');
		// macOS cannot, and says so.
		const mac = fsOf(nested, 'darwin');
		expect(mac.denyWrite).toContain('private');
		expect(mac.dropped).toEqual(['private/open']);
		expect(mac.warnings.join()).toMatch(/private\/open is in a folder that is read-only, and on macOS/);
		expect(fsOf({ denyRead: ['private'], allowRead: ['private/open'] }, 'darwin').dropped).toEqual(['private/open']);
	});
});

describe('sandbox-runtime', () => {
	it('leaves options typed after the script to the agent', () => {
		expect(compile('srt').plan.launch.run).toMatch(/ -- claude /);
	});
});

describe('Docker', () => {
	const args = (over?: Over, secrets?: Record<string, string>) => compile('docker', over, secrets).plan.launch.run;

	it('mounts the project at its own path, drops privileges and starts the agent', () => {
		const c = compile('docker', open);
		expect(c.report.blocked).toBeNull();
		expect(c.plan.launch.run).toContain(`--mount 'type=bind,source=${ws},target=${ws}'`);
		expect(c.plan.launch.run).toContain('--cap-drop ALL');
		expect(c.plan.launch.run).toMatch(/ claude --permission-mode bypassPermissions$/);
		expect(c.plan.files[0].content).toContain('npm install -g @anthropic-ai/claude-code');
	});

	it('hides and protects paths inside the project, after mounting it', () => {
		const run = args({ ...open, filesystem: { denyRead: ['private', 'secret.txt'], allowRead: ['private/open'], denyWrite: ['.env'] } });
		const at = (s: string) => {
			expect(run).toContain(s);
			return run.indexOf(s);
		};
		const project = at(`source=${ws},target=${ws}'`);
		const hidden = at(`--tmpfs '${ws}/private'`);
		const reopened = at(`target=${ws}/private/open,readonly`);
		expect(project).toBeLessThan(hidden);
		expect(hidden).toBeLessThan(reopened);
		at(`/empty,target=${ws}/secret.txt,readonly`);
		at(`source=${ws}/.env,target=${ws}/.env,readonly`);
	});

	it('protects git hooks, which would run outside the sandbox, and says so', () => {
		const c = compile('docker', open);
		expect(c.plan.launch.run).toContain(`target=${ws}/.git/hooks,readonly`);
		expect(c.report.filesystem.denyWrite.map((e) => e.value)).toContain(`${ws}/.git/hooks`);
	});

	it('keeps the folders above a protected path in place, so the rule cannot be moved aside', () => {
		fs.mkdirSync(path.join(ws, 'a/b'), { recursive: true });
		fs.writeFileSync(path.join(ws, 'a/b/key'), 'x');
		const run = args({ ...open, filesystem: { denyWrite: ['a/b/key'] } });
		for (const p of ['.git', 'a', 'a/b']) expect(run).toContain(`source=${ws}/${p},target=${ws}/${p}'`);
		expect(run).toContain(`source=${ws}/a/b/key,target=${ws}/a/b/key,readonly`);
	});

	it('passes keys by name', () => {
		expect(args({ ...open, ...key('direct') }, SECRET)).toContain('--env ANTHROPIC_API_KEY ');
	});

	it('turns the network off, and treats an empty domain list as off', () => {
		expect(args({ network: { mode: 'none' } })).toContain('--network none');
		expect(args({ network: { mode: 'limited', harnessDefaults: false } })).toContain('--network none');
		expect(args(open)).not.toContain('--network');
	});

	it('cannot block single domains', () => {
		expect(compile('docker', { network: { mode: 'open', deniedDomains: ['evil.example'] } }).report.blocked).toMatch(/evil\.example cannot be blocked/);
	});

	it('refuses to protect a file that is not there, but lets go of a suggested one, visibly', () => {
		expect(compile('docker', { ...open, filesystem: { denyWrite: ['config.local'] } }).report.blocked).toMatch(/"config\.local" cannot be protected/);
		const c = compile('docker', { ...open, filesystem: { denyWrite: ['.env.local'] } });
		expect(c.report.blocked).toBeNull();
		expect(c.report.filesystem.denyWrite.map((e) => e.value)).not.toContain('.env.local');
		expect(c.report.warnings.join('\n')).toMatch(/\.env\.local does not exist, so there is nothing to protect/);
		expect(c.plan.mustBeMissing).toEqual([`${ws}/.env.local`]);
	});

	it('leaves out a folder that does not exist instead of claiming it', () => {
		const c = compile('docker', { ...open, filesystem: { readWrite: [`${root}/typo`] } });
		expect(c.report.filesystem.readWrite.map((e) => e.value)).not.toContain(`${root}/typo`);
		expect(c.report.warnings.join('\n')).toMatch(/typo does not exist/);
	});

	it('will not call a link read-only when the link itself can be replaced', () => {
		expect(compile('docker', { ...open, filesystem: { denyWrite: ['link'] } }).report.blocked).toMatch(/it is a link/);
	});

	it('refuses paths that would change the meaning of a mount', () => {
		const odd = path.join(root, 'a,readonly=false');
		fs.mkdirSync(odd, { recursive: true });
		expect(compile('docker', { ...open, workspace: odd }).report.blocked).toMatch(/cannot take in a path/);
	});

	it('uses your image and options', () => {
		const run = args({ ...open, sandboxOptions: { image: 'me/agent:1', runtime: 'runsc', ports: '3000, 8080:80' } });
		expect(run).toContain('--runtime runsc');
		expect(run).toContain('--publish 127.0.0.1:3000:3000 --publish 127.0.0.1:8080:80');
		expect(run).toContain(' me/agent:1 claude');
		expect(compile('docker', { ...open, sandboxOptions: { image: 'me/agent:1' } }).plan.launch.setup).toEqual([]);
		expect(compile('docker', { ...open, sandboxOptions: { ports: '0.0.0.0:80' } }).report.blocked).toMatch(/Published ports must look like/);
	});

	it('asks for an image when it has no recipe for the agent', () => {
		expect(compile('docker', { ...open, harness: 'goose' }).report.blocked).toMatch(/no recipe for an image with goose/);
	});
});

describe('microsandbox', () => {
	it('limits websites and masks keys in its own terms', () => {
		const c = compile('microsandbox', key('masked'), SECRET);
		expect(c.report.blocked).toBeNull();
		const file = c.plan.files[0].content;
		expect(file).toMatch(/allow:\n\s+- api\.anthropic\.com/);
		expect(file).toMatch(/tls:\n\s+enabled: true/);
		expect(file).toMatch(/ANTHROPIC_API_KEY:\n\s+value:\n\s+env: ANTHROPIC_API_KEY/);
	});

	it('reads its own file back', () => {
		const c = compile('microsandbox', key('masked'), SECRET);
		expect(getSandbox('microsandbox').import!.parse(c.plan.files[0].content)).toMatchObject({
			filesystem: { readWrite: [ws] },
			network: { mode: 'limited', allowedDomains: ['api.anthropic.com'] },
			credentials: [{ name: 'ANTHROPIC_API_KEY', mode: 'masked', injectHosts: ['api.anthropic.com'] }]
		});
	});
});

describe('Docker Sandboxes', () => {
	it('will not promise a website limit the machine-wide policy may undo', () => {
		expect(compile('sbx').report.blocked).toMatch(/sbx policy init deny-all/);
		const c = compile('sbx', { sandboxOptions: { globalDeny: 'true' } });
		expect(c.report.blocked).toBeNull();
		expect(c.plan.launch.setup?.map((s) => s.command)).toContain('sbx policy allow network --sandbox serebro-e1 api.anthropic.com');
	});

	it('says which agents it lacks', () => {
		expect(compile('sbx', { ...open, harness: 'pi' }).report.blocked).toMatch(/does not include Pi/);
	});
});

describe('brig', () => {
	it('attaches a policy and takes the key past its own guard', () => {
		const c = compile('brig', key('direct'), SECRET);
		expect(c.report.blocked).toBeNull();
		expect(c.plan.files[0].content).toMatch(/default: deny\n\s+allow:\n\s+- host: api\.anthropic\.com/);
		expect(c.plan.launch.run).toMatch(/BRIG_FORWARD_ENV='?ANTHROPIC_API_KEY.* BRIG_ALLOW_DENIED=1 brig run claude-code@serebro-e1/);
	});

	it('shares only the project, and says so', () => {
		const c = compile('brig', { filesystem: { readWrite: [path.join(root, 'lib')] } });
		expect(c.report.filesystem.readWrite.map((e) => e.value)).toEqual([ws]);
		expect(c.report.warnings.join('\n')).toMatch(/lib is not shared/);
	});
});

describe('asb', () => {
	it('will not claim to hide a login it always shares', () => {
		const config = path.join(os.homedir(), '.config');
		const probe = path.join(config, `serebro-test-${process.pid}`);
		fs.mkdirSync(probe, { recursive: true });
		try {
			expect(compile('asb', { ...open, filesystem: { denyRead: [probe] } }).report.blocked).toMatch(/asb always shares/);
		} finally {
			fs.rmSync(probe, { recursive: true });
		}
	});
});

describe('the project folder', () => {
	const empty = path.join(os.homedir(), '.cache', 'serebro', 'empty', 'E1');
	const off = { network: { mode: 'none' as const } };

	it('is read-only everywhere, or the environment does not start', () => {
		for (const s of SANDBOXES) {
			const c = compile(s.id, { ...off, filesystem: { project: 'read' } });
			expect(c.report.filesystem.readWrite.map((e) => e.value), s.id).not.toContain(ws);
			expect(c.problems.some((p) => p.includes('cannot share the project read-only')), s.id).toBe(!s.readOnlyProject);
		}
		const args = (id: string) => compile(id, { ...off, filesystem: { project: 'read' } }).plan.launch.run;
		expect(args('docker')).toContain(`source=${ws},target=${ws},readonly`);
		expect(args('smolvm')).toContain(`${ws}:${ws}:ro`);
		const srt = JSON.parse(file(compile('srt', { filesystem: { project: 'read' } }), 'srt-settings.json')).filesystem;
		expect(srt.allowWrite).not.toContain(ws);
		expect(srt.allowRead).toContain(ws);
		const nono = JSON.parse(file(compile('nono', { filesystem: { project: 'read' } }), 'nono-profile.json')).filesystem;
		expect(nono.allow).not.toContain(ws);
		expect(nono.read).toContain(ws);
	});

	it('is closed again in Agent Safehouse, which opens it by itself', () => {
		const text = file(compile('safehouse', { ...off, filesystem: { project: 'read', readWrite: ['private'] } }, {}, 'darwin'), 'serebro.sb');
		const [closed, opened] = [`(deny file-write* (subpath "${ws}"))`, `(allow file-write* (subpath "${path.join(ws, 'private')}"))`].map((r) => text.indexOf(r));
		expect(closed).toBeGreaterThan(-1);
		expect(opened).toBeGreaterThan(closed);
		expect(file(compile('safehouse', off, {}, 'darwin'), 'serebro.sb')).not.toContain('The project is read-only');
	});

	it('is nowhere to be found when it is not shared', () => {
		for (const s of SANDBOXES) {
			const c = compile(s.id, { ...off, filesystem: { project: 'none' } });
			expect(c.workDir, s.id).toBe(empty);
			expect(c.createDirs, s.id).toContain(empty);
			// srt, nono and Fence name it to hide it, and Safehouse does so in a file.
			if (s.kind !== 'process') expect(JSON.stringify([c.plan.launch, c.plan.settings]), s.id).not.toContain(ws);
		}
		const srt = JSON.parse(file(compile('srt', { filesystem: { project: 'none', denyRead: ['secret.txt'] } }), 'srt-settings.json')).filesystem;
		expect(srt.denyRead).toEqual(expect.arrayContaining([ws, path.join(ws, 'secret.txt')]));
		expect(srt.allowWrite).not.toContain(ws);
	});

	it('does not come along with a folder around it', () => {
		const blocked = (over: Partial<StoredEnvironment['filesystem']>) => compile('srt', { filesystem: over }).report.blocked;
		expect(blocked({ project: 'read', readWrite: [root] })).toMatch(/has the project in it/);
		expect(blocked({ project: 'none', allowRead: [root] })).toMatch(/has the project in it/);
		expect(blocked({ project: 'read', allowRead: [root] }) ?? '').not.toMatch(/has the project in it/);
		expect(blocked({ project: 'read', readWrite: [path.join(ws, 'private')] }) ?? '').not.toMatch(/has the project in it/);
	});
});

describe('files that are not listed', () => {
	const fsOf = (over?: Over) => (compile('srt', over).plan.settings as { filesystem: Record<string, string[]> }).filesystem;

	it('srt: readable unless you ask for the opposite', () => {
		expect(fsOf().denyRead).not.toContain('/');
		expect(compile('srt').report.filesystem.reads).toBe('open');
		const listed = fsOf({ filesystem: { reads: 'listed', allowRead: ['~/notes'] } });
		expect(listed.denyRead).toContain('/');
		expect(listed.allowRead).toEqual(expect.arrayContaining(['/usr', '~/notes']));
		expect(listed.allowRead).not.toContain(os.homedir());
	});

	it('the others hide them anyway, and say so when you wanted them readable', () => {
		for (const id of ['nono', 'docker']) {
			const c = compile(id, { ...(id === 'docker' ? open : {}), filesystem: { reads: 'open' } });
			expect(c.report.blocked, id).toBeNull();
			expect(c.report.filesystem.reads, id).toBe('listed');
			expect(c.report.warnings.join(), id).toMatch(/only shows the agent system folders/);
		}
	});
});

describe('importing', () => {
	const read = (id: string, text: string) => getSandbox(id).import!.parse(text);

	it('reads each format, and lists what it leaves behind', () => {
		expect(read('srt', JSON.stringify({ filesystem: { allowWrite: ['.', '~/x'], denyRead: ['~/.ssh'], denyWrite: [] }, network: { allowedDomains: ['a.com'], deniedDomains: [] }, ignoreViolations: {} }))).toMatchObject({
			filesystem: { readWrite: ['~/x'], denyRead: ['~/.ssh'] },
			network: { mode: 'limited', allowedDomains: ['a.com'] },
			ignored: ['ignoreViolations']
		});
		expect(read('nono', '{"filesystem":{"allow":["~/p","/dev/pts"],"deny":["~/.ssh"]},"network":{"block":true},"hooks":{}}')).toMatchObject({
			filesystem: { readWrite: ['~/p'], denyRead: ['~/.ssh'] },
			network: { mode: 'none' },
			ignored: ['hooks']
		});
		expect(read('brig', 'apiVersion: brig.sh/v1alpha1\nkind: Policy\nspec:\n  egress:\n    default: deny\n    allow:\n      - host: "*.a.com"\n      - cidr: 10.0.0.0/8\n')).toMatchObject({
			network: { mode: 'limited', allowedDomains: ['*.a.com'] },
			ignored: ['egress 10.0.0.0/8']
		});
		expect(read('openshell', 'version: 1\nfilesystem_policy: {read_only: [/usr, /data], read_write: [/tmp]}\nnetwork_policies:\n  x:\n    endpoints: [{host: a.com, port: 443, access: read-only}]\n    binaries: [{path: /usr/bin/gh}]\n')).toMatchObject({
			filesystem: { allowRead: ['/data'], readWrite: [] },
			network: { allowedDomains: ['a.com'] },
			ignored: ['network_policies.x.endpoints.access', 'network_policies.x.binaries']
		});
		expect(read('vercel', '{"allow":{"a.com":[],"b.com":[{"transform":[]}]}}')).toMatchObject({ network: { mode: 'limited', allowedDomains: ['a.com', 'b.com'] }, ignored: ['rules for b.com'] });
		expect(read('vercel', '"allow-all"').network.mode).toBe('open');
	});

	it('takes over whether unlisted files are readable, which sandboxes do not agree on', () => {
		const reads = (id: string, text: string) => read(id, text).filesystem.reads;
		const srt = (denyRead: string[], allowRead: string[] = []) => JSON.stringify({ network: { allowedDomains: [], deniedDomains: [] }, filesystem: { denyRead, allowRead, allowWrite: ['.'], denyWrite: [] } });
		expect(reads('srt', srt(['~/.ssh']))).toBe('open');
		expect(reads('srt', srt(['/'], ['/usr', '~/notes']))).toBe('listed');
		expect(read('srt', srt(['/', '~/.ssh'], ['/usr', '~/notes'])).filesystem).toMatchObject({ denyRead: ['~/.ssh'], allowRead: ['~/notes'] });
		expect(reads('nono', '{"filesystem":{"allow":["~/p"]}}')).toBe('listed');
		expect(reads('openshell', 'version: 1\nfilesystem_policy: {read_write: [/tmp]}\n')).toBe('listed');
		// These files say nothing about reading, so the answer is up to the sandbox.
		expect(reads('vercel', '"allow-all"')).toBe('auto');
		expect(reads('brig', 'kind: Policy\nspec:\n  egress:\n    default: deny\n')).toBe('auto');
	});

	it('moves rules from one sandbox to another through its own format', () => {
		const there = compile('nono', { filesystem: { readWrite: [path.join(root, 'lib')] }, network: { allowedDomains: ['docs.example.com'] } });
		const rules = read('nono', there.plan.files[0].content);
		const back = compile('srt', { filesystem: rules.filesystem, network: { ...rules.network, harnessDefaults: false } });
		expect(back.report.blocked).toBeNull();
		expect(back.report.filesystem.reads).toBe('listed');
		const settings = back.plan.settings as { filesystem: Record<string, string[]>; network: Record<string, string[]> };
		expect(settings.filesystem.denyRead).toContain('/');
		expect(settings.filesystem.allowWrite).toContain(path.join(root, 'lib'));
		expect(settings.network.allowedDomains).toEqual(expect.arrayContaining(['docs.example.com', 'api.anthropic.com']));
	});

	it('round-trips every sandbox that can both write and read its settings', () => {
		for (const id of ['srt', 'nono', 'brig', 'openshell']) {
			const c = compile(id, { network: { allowedDomains: ['docs.example.com'] } });
			expect(c.report.blocked, id).toBeNull();
			expect(getSandbox(id).import!.parse(c.plan.files[0].content).network, id).toMatchObject({ mode: 'limited', allowedDomains: ['docs.example.com', 'api.anthropic.com'] });
		}
	});
});
