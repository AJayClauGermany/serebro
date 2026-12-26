import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { applyPatch } from '#lib/patch.ts';
import type { Baseline, Difference } from '#lib/types.ts';
import { BASELINE_FILE, baselineFrom, compareWithBaseline, formatBaseline, LOCKED_DOWN, newEnvironmentStart, parseBaseline, readBaseline, removeBaseline, sandboxesFor, startFrom, writeBaseline } from './baseline.ts';
import { compilePolicy } from './policy.ts';
import { getSandbox } from './sandbox-backends.ts';
import type { StoredEnvironment } from './schemas.ts';

let ws: string;
beforeAll(() => {
	ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-base-')));
	fs.writeFileSync(path.join(ws, '.env'), 'SECRET=1');
	fs.mkdirSync(path.join(ws, 'docs'));
});
afterAll(() => fs.rmSync(ws, { recursive: true, force: true }));

type Over = Omit<Partial<StoredEnvironment>, 'filesystem' | 'network'> & {
	filesystem?: Partial<StoredEnvironment['filesystem']>;
	network?: Partial<StoredEnvironment['network']>;
};
const env = (over: Over = {}): StoredEnvironment => ({
	id: 'e1',
	name: 'Demo',
	workspace: ws,
	harness: 'claude-code',
	model: 'default',
	sandbox: 'srt',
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
	filesystem: { project: 'read-write', reads: 'listed', readWrite: [], denyRead: [], allowRead: [], denyWrite: [], ...over.filesystem },
	network: { mode: 'none', allowedDomains: [], deniedDomains: [], packageManagers: false, harnessDefaults: false, allowLocalBinding: false, ...over.network }
});
const compiled = (e: StoredEnvironment) => compilePolicy(e, {}, { id: e.sandbox, label: getSandbox(e.sandbox).label, reason: '', unavailable: null }, 'linux');
const base = (over: { files?: Partial<Baseline['files']>; network?: Partial<Baseline['network']>; credentials?: Partial<Baseline['credentials']> } = {}): Baseline => ({
	version: 1,
	files: { ...LOCKED_DOWN.files, access: 'read-write', ...over.files },
	network: { ...LOCKED_DOWN.network, ...over.network },
	credentials: { ...LOCKED_DOWN.credentials, ...over.credentials }
});
const compare = (e: StoredEnvironment, b: Baseline) => compareWithBaseline(e, compiled(e), b);
const looser = (e: StoredEnvironment, b: Baseline) => compare(e, b).filter((d) => d.kind === 'looser');
const about = (list: Difference[], id: string) => list.find((d) => d.id.startsWith(`base:${id}`));
/** The environment a baseline gives when nothing is changed. */
const made = (b: Baseline, over: Over = {}) => {
	const { filesystem, network, credentials } = startFrom(b);
	return env({ filesystem, network, credentials, ...over });
};

describe('the file', () => {
	it.effect('locks down whatever it does not say', () =>
		Effect.gen(function* () {
			expect(yield* parseBaseline('{"version":1}')).toEqual(LOCKED_DOWN);
			const some = yield* parseBaseline('{"version":1,"files":{"access":"read"}}');
			expect(some.files).toMatchObject({ access: 'read', elsewhere: 'none' });
			expect(some.network.access).toBe('off');
			expect(some.credentials.access).toBe('none');
		})
	);

	it.effect('refuses a misspelled rule instead of ignoring it', () =>
		Effect.gen(function* () {
			const e = yield* Effect.flip(parseBaseline('{"version":1,"files":{"hdie":["secrets"]},"network":{"block":["https://x.com"]}}'));
			expect(e.issues).toEqual(['files.hdie: there is no such setting', expect.stringMatching(/^network\.block\.0: "https:\/\/x\.com" is not a host name/)]);
		})
	);

	const rejects = (json: unknown, message: RegExp) =>
		Effect.gen(function* () {
			const e = yield* Effect.flip(parseBaseline(JSON.stringify(json)));
			expect(e.issues?.join('\n')).toMatch(message);
		});
	it.effect('needs a version it knows', () => rejects({ version: 2 }, /version: must be 1/));
	it.effect('refuses a path that leaves the project', () => rejects({ version: 1, files: { write: ['../other'] } }, /must not have \.\./));
	it.effect('has no place for the value of a key', () => rejects({ version: 1, credentials: { keys: [{ name: 'A', access: 'full', value: 'sk-1' }] } }, /value: there is no such setting/));
	it.effect('refuses a key that is listed twice', () => rejects({ version: 1, credentials: { keys: [{ name: 'A', access: 'full' }, { name: 'A', access: 'masked' }] } }, /A is listed twice/));
	it.effect('says so when it is not JSON', () =>
		Effect.gen(function* () {
			expect((yield* Effect.flip(parseBaseline('{'))).message).toMatch(/not valid JSON/);
		})
	);

	it.effect('reads back what it writes', () =>
		Effect.gen(function* () {
			const full = base({
				files: { access: 'read', elsewhere: 'read', write: ['out'], read: ['~/notes'], hide: ['~/private'], protect: ['.env'] },
				network: { access: 'on', block: ['*.bad.com'], localPorts: true },
				credentials: { access: 'masked', keys: [{ name: 'A', access: 'full', hosts: [] }, { name: 'B', access: 'masked', hosts: ['b.com'] }] }
			});
			for (const b of [LOCKED_DOWN, full]) expect(yield* parseBaseline(formatBaseline(b))).toEqual(b);
		})
	);
});

describe('on disk', () => {
	afterEach(() => fs.rmSync(BASELINE_FILE, { force: true }));

	it.effect('does nothing when there is none', () =>
		Effect.gen(function* () {
			expect(yield* readBaseline).toMatchObject({ baseline: null, error: null });
			expect(yield* newEnvironmentStart).toBeNull();
		})
	);

	it.effect('keeps the old file when the new one has a mistake', () =>
		Effect.gen(function* () {
			yield* writeBaseline('{"version":1,"name":"Acme"}');
			yield* Effect.flip(writeBaseline('{"version":1,"nmae":"Acme"}'));
			expect((yield* readBaseline).baseline?.name).toBe('Acme');
			expect(yield* newEnvironmentStart).toMatchObject({ name: 'Acme', keys: 'none' });
			yield* removeBaseline;
			expect((yield* readBaseline).content).toBeNull();
		})
	);

	it.effect('locks new environments down when the file is broken', () =>
		Effect.gen(function* () {
			fs.mkdirSync(path.dirname(BASELINE_FILE), { recursive: true });
			fs.writeFileSync(BASELINE_FILE, '{"version":1,"files":{"access":"write"}}');
			const start = yield* newEnvironmentStart;
			expect(start?.error).toMatch(/files\.access/);
			expect(start).toMatchObject({ filesystem: { project: 'none', reads: 'listed' }, network: { mode: 'none' }, keys: 'none' });
		})
	);
});

describe('starting from it', () => {
	it('turns levels and exceptions into rules', () => {
		expect(startFrom(LOCKED_DOWN)).toMatchObject({ filesystem: { project: 'none', reads: 'listed' }, network: { mode: 'none' }, credentials: [] });
		expect(startFrom(base({ network: { modelApi: true } })).network).toMatchObject({ mode: 'limited', harnessDefaults: true, packageManagers: false });
		expect(startFrom(base({ network: { access: 'on' } })).network.mode).toBe('open');
		expect(startFrom(base({ credentials: { keys: [{ name: 'A', access: 'masked', hosts: ['a.com'] }, { name: 'B', access: 'none', hosts: [] }] } })).credentials).toEqual([{ name: 'A', mode: 'masked', injectHosts: ['a.com'] }]);
	});

	it('hides the usual places for logins when everything else can be read', () => {
		expect(startFrom(base({ files: { elsewhere: 'read', read: ['~/.kube'] } })).filesystem.denyRead).toEqual(expect.arrayContaining(['~/.ssh']));
		expect(startFrom(base({ files: { elsewhere: 'read', read: ['~/.kube'] } })).filesystem.denyRead).not.toContain('~/.kube');
	});

	it('goes nowhere beyond itself', () => {
		const list: Baseline[] = [
			LOCKED_DOWN,
			base(),
			base({ files: { access: 'read', write: ['docs'], hide: ['~/private'], protect: ['.env'] }, network: { modelApi: true, packages: true, allow: ['*.acme.com'], block: ['x.acme.com'] } }),
			base({ files: { elsewhere: 'read' }, network: { allow: ['a.com'], localPorts: true }, credentials: { access: 'masked', keys: [{ name: 'A', access: 'full', hosts: [] }, { name: 'B', access: 'masked', hosts: ['a.com'] }] } })
		];
		for (const b of list) expect(compare(made(b), b).filter((d) => d.kind !== 'note')).toEqual([]);
	});
});

describe('comparing', () => {
	it('points out each area that goes further, and offers a setting that ends it', () => {
		const b = base({ files: { access: 'read', hide: ['~/private', '.env'], protect: ['docs'] }, network: { block: ['bad.example.com'] } });
		const e = env({
			filesystem: { project: 'read-write', reads: 'open', readWrite: ['/data'], allowRead: ['~/private/open'] },
			network: { mode: 'limited', harnessDefaults: true, packageManagers: true, allowedDomains: ['*.example.com'], allowLocalBinding: true },
			credentials: [{ name: 'A', mode: 'direct', injectHosts: [] }]
		});
		const list = looser(e, b);
		expect(list.map((d) => d.id.split(':')[1]).sort()).toEqual(['block', 'hide', 'key', 'model', 'packages', 'ports', 'project', 'protect', 'read', 'reads', 'sites', 'write']);
		for (const d of list) {
			expect(d.choices).toHaveLength(1);
			expect(looser(applyPatch(e, d.choices[0].patch), b).map((x) => x.id)).not.toContain(d.id);
		}
		const settled = list.reduce((acc, d) => applyPatch(acc, d.choices[0].patch), e);
		expect(looser(settled, b)).toEqual([]);
	});

	it('masks a key when the baseline allows that, and removes it otherwise', () => {
		const e = env({ credentials: [{ name: 'A', mode: 'direct', injectHosts: [] }] });
		expect(about(compare(e, base({ credentials: { access: 'masked' } })), 'key')?.choices[0].patch).toEqual({ keyModes: { A: 'masked' } });
		expect(about(compare(e, base()), 'key')?.choices[0].patch).toEqual({ dropKeys: ['A'] });
		expect(about(compare(e, base({ credentials: { access: 'full' } })), 'key')).toBeUndefined();
		// An exception is stricter than the level.
		expect(about(compare(e, base({ credentials: { access: 'full', keys: [{ name: 'A', access: 'none', hosts: [] }] } })), 'key')?.kind).toBe('looser');
	});

	it('notices a masked key that may go to more websites', () => {
		const b = base({ credentials: { keys: [{ name: 'A', access: 'masked', hosts: ['a.com'] }] } });
		const hosts = (injectHosts: string[]) => about(compare(env({ credentials: [{ name: 'A', mode: 'masked', injectHosts }] }), b), 'hosts');
		expect(hosts(['a.com'])).toBeUndefined();
		expect(hosts(['a.com', 'b.com'])?.after).toBe('b.com');
		// Empty means every allowed website.
		expect(hosts([])).toBeDefined();
	});

	it('says what is missing as well', () => {
		const b = base({ files: { read: ['~/notes'] }, network: { allow: ['a.com'], modelApi: true }, credentials: { keys: [{ name: 'A', access: 'masked', hosts: [] }] } });
		const list = compare(env({ filesystem: { project: 'read' } }), b);
		expect(list.filter((d) => d.kind === 'stricter').map((d) => d.id.split(':')[1]).sort()).toEqual(['less', 'paths', 'project', 'unset']);
		expect(list.some((d) => d.kind === 'looser')).toBe(false);
	});

	it('knows that a login of the agent itself stays', () => {
		expect(about(compare(env(), base()), 'login')).toMatchObject({ kind: 'note', after: expect.stringContaining('~/.claude') });
		expect(about(compare(env({ sandbox: 'smolvm' }), base()), 'login')).toBeUndefined();
	});

	it('looks at the policy file when that has the rules', () => {
		const file = path.join(ws, 'policy.json');
		const e = env({ policyFile: { mode: 'custom', path: file, addAgentNeeds: false } });
		fs.writeFileSync(file, JSON.stringify({ filesystem: { allowWrite: ['.', '/data'], denyRead: ['/'], denyWrite: [] }, network: { allowedDomains: ['a.com'], deniedDomains: [] } }));
		const list = looser(e, base());
		expect(about(list, 'write')).toMatchObject({ after: '/data', choices: [] });
		expect(about(list, 'sites')?.after).toBe('a.com');
		expect(baselineFrom(e, compiled(e))?.baseline).toMatchObject({ files: { access: 'read-write', write: ['/data'] }, network: { access: 'off', allow: ['a.com'], modelApi: false } });
		fs.writeFileSync(file, '{');
		expect(compare(e, base())).toMatchObject([{ kind: 'note', title: expect.stringMatching(/not valid/) }]);
		expect(baselineFrom(e, compiled(e))).toBeNull();
	});
});

describe('made from an environment', () => {
	it('means the same, and works for somebody else', () => {
		const e = env({
			sandboxOptions: { image: 'x' },
			filesystem: { readWrite: [path.join(os.homedir(), 'shared'), path.join(ws, 'docs')], denyRead: ['~/.ssh'], denyWrite: ['.env'] },
			network: { mode: 'limited', harnessDefaults: true, allowedDomains: ['a.com'] },
			credentials: [{ name: 'A', mode: 'masked', injectHosts: ['a.com'] }]
		});
		const { baseline, left } = baselineFrom(e, compiled(e))!;
		expect(baseline).toMatchObject({
			name: 'Demo',
			files: { access: 'read-write', elsewhere: 'none', write: ['~/shared', 'docs'], hide: ['~/.ssh'], protect: ['.env'] },
			network: { access: 'off', allow: ['a.com'], modelApi: true },
			credentials: { access: 'none', keys: [{ name: 'A', access: 'masked', hosts: ['a.com'] }] }
		});
		expect(left).toEqual([expect.stringMatching(/^settings of/)]);
		expect(compare(e, baseline).filter((d) => d.kind !== 'note')).toEqual([]);
		expect(formatBaseline(baseline)).not.toContain(ws);
	});

	it('writes down what the sandbox really does with files nobody listed', () => {
		const elsewhere = (sandbox: string) => {
			const e = env({ sandbox, filesystem: { reads: 'auto' } });
			return baselineFrom(e, compiled(e))!.baseline.files.elsewhere;
		};
		expect([elsewhere('srt'), elsewhere('docker')]).toEqual(['read', 'none']);
	});
});

describe('which sandboxes can enforce it', () => {
	const can = (b: Baseline) => sandboxesFor(b).filter((s) => s.ok).map((s) => s.id);
	it('counts what a sandbox shares by itself', () => {
		const list = sandboxesFor(LOCKED_DOWN);
		expect(list.find((s) => s.id === 'asb')).toMatchObject({ ok: false, reason: expect.stringContaining('.config') });
		expect(list.find((s) => s.id === 'srt')?.ok).toBe(true);
	});
	it('does not hold a missing file against a sandbox', () => {
		expect(can(base({ files: { protect: ['conf/prod.yml'], hide: ['secrets/'] } }))).toEqual(expect.arrayContaining(['srt', 'docker']));
	});
	it('leaves out those that cannot share the project read-only', () => {
		const list = can(base({ files: { access: 'read' } }));
		expect(list).toEqual(expect.arrayContaining(['srt', 'nono', 'docker']));
		for (const id of ['brig', 'sbx', 'asb']) expect(list).not.toContain(id);
	});
});
