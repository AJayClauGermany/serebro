import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { varlock } from './credentials/varlock.ts';
import { applyPatch } from '#lib/patch.ts';
import type { EnvironmentPatch } from '#lib/types.ts';
import type { StoredEnvironment } from './schemas.ts';
import { reviewSwitch } from './switch.ts';

let ws: string;
beforeAll(() => {
	vi.spyOn(varlock, 'checks').mockReturnValue([{ name: 'varlock', ok: true, detail: 'yes' }]);
	ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-switch-')));
	fs.writeFileSync(path.join(ws, '.env'), 'SECRET=1');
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
	filesystem: { project: 'read-write', reads: 'auto', readWrite: [], denyRead: [], allowRead: [], denyWrite: [], ...over.filesystem },
	network: { mode: 'limited', allowedDomains: [], deniedDomains: [], packageManagers: false, harnessDefaults: true, allowLocalBinding: false, ...over.network }
});
const from = (over: Over = {}) => {
	const { sandbox, harness, sandboxOptions, policyFile } = env(over);
	return { sandbox, harness, sandboxOptions, policyFile };
};
const review = (to: StoredEnvironment, before = from(), secrets = {}) => reviewSwitch(to, secrets, before)!.differences;
const about = (list: ReturnType<typeof review>, text: string) => list.find((d) => d.title.includes(text));

describe('moving to another sandbox', () => {
	it('says nothing when nothing moves', () => {
		expect(reviewSwitch(env(), {}, from())).toBeNull();
	});

	it('points out that unlisted files become readable, and settles it with one choice', () => {
		const to = env({ sandbox: 'srt' });
		const d = about(review(to, from({ sandbox: 'nono' })), 'Files you did not list')!;
		expect(d).toMatchObject({ kind: 'looser', before: expect.stringMatching(/^hidden/), after: expect.stringMatching(/^readable/) });
		expect(d.choices.map((c) => c.effect)).toEqual(['stricter', 'same']);
		// Either answer is a decision, so it is not asked again.
		for (const { patch } of d.choices) expect(about(review(applyPatch(to, patch), from({ sandbox: 'nono' })), 'Files you did not list')).toBeUndefined();
	});

	it('says so the other way around too', () => {
		expect(about(review(env({ sandbox: 'docker' })), 'Files you did not list')).toMatchObject({ kind: 'stricter' });
	});

	it('only offers choices that solve the problem', () => {
		const to = env({ sandbox: 'nono', filesystem: { denyWrite: ['.env', '.env.local'] } });
		const d = about(review(to), '".env" cannot be made read-only')!;
		expect(d.kind).toBe('blocked');
		expect(d.choices.map((c) => c.label)).toEqual(['Let the agent change .env']);
		expect(about(review(applyPatch(to, d.choices[0].patch)), '".env" cannot')).toBeUndefined();
	});

	it('does not offer a fix that brings another problem', () => {
		const to = env({ sandbox: 'docker', network: { allowedDomains: ['a.com'], deniedDomains: ['b.com'] } });
		const d = about(review(to), 'cannot be limited')!;
		// Opening the network keeps the blocked site, which Docker cannot block either: both change together.
		expect(d.choices.find((c) => c.effect === 'looser')?.patch).toEqual({ network: { mode: 'open', deniedDomains: [] } });
		for (const c of d.choices) expect(review(applyPatch(to, c.patch)).filter((x) => x.kind === 'blocked')).toEqual([]);
	});

	it('offers a credential manager where the sandbox cannot mask', () => {
		const keys: Over = { credentials: [{ name: 'KEY', mode: 'masked', injectHosts: ['a.com'] }], network: { allowedDomains: ['a.com'] } };
		const on = (sandbox: string) => about(review(env({ ...keys, sandbox }), from(), { KEY: 'x' }), 'KEY cannot be masked')!.choices.map((c) => c.label);
		expect(on('docker')).toEqual(expect.arrayContaining(['Let Varlock mask it', 'Give the agent the real KEY']));
		expect(on('nono')).toContain('Let Varlock mask it');
		// Nothing would hold the agent to it there.
		expect(on('asb')).not.toContain('Let Varlock mask it');
	});

	it('offers one to limit websites where the sandbox only knows on and off', () => {
		const to = (sandbox: string) => env({ sandbox, network: { allowedDomains: ['a.com'] } });
		const d = about(review(to('docker')), 'cannot be limited')!;
		const fix = d.choices.find((c) => c.label === 'Let Varlock limit the websites')!;
		expect(fix).toMatchObject({ effect: 'same', patch: { credentialManager: 'varlock' } });
		expect(review(applyPatch(to('docker'), fix.patch)).filter((x) => x.kind === 'blocked')).toEqual([]);
		expect(about(review(to('asb')), 'cannot be limited')!.choices.map((c) => c.label)).not.toContain('Let Varlock limit the websites');
	});

	it('mentions other devices on the network only when the network is open', () => {
		expect(about(review(env({ sandbox: 'docker', network: { mode: 'open' } })), 'Other devices')).toMatchObject({ kind: 'looser' });
		expect(about(review(env({ sandbox: 'docker', network: { mode: 'none' } })), 'Other devices')).toBeUndefined();
	});

	it('offers to copy the rules of a policy file the new sandbox cannot read', () => {
		const file = path.join(ws, 'rules.json');
		fs.writeFileSync(file, JSON.stringify({ network: { allowedDomains: ['a.com'], deniedDomains: [] }, filesystem: { denyRead: ['~/private'], allowWrite: ['.', '/data'], denyWrite: [] } }));
		const before = from({ policyFile: { mode: 'custom', path: file, addAgentNeeds: false } });
		const to = env({ sandbox: 'nono' });
		const d = about(review(to, before), 'policy file')!;
		const copied = applyPatch(to, d.choices[0].patch);
		expect(copied.filesystem).toMatchObject({ reads: 'open', readWrite: ['/data'], denyRead: ['~/private'] });
		expect(copied.network).toMatchObject({ allowedDomains: ['a.com'], harnessDefaults: false });
		expect(about(review(copied, before), 'Your rules came from')).toBeUndefined();
	});

	it('shows the rules in the new format once they can be enforced', () => {
		expect(reviewSwitch(env({ sandbox: 'nono' }), {}, from())?.exported).toMatchObject({ label: 'nono profile', content: expect.stringContaining(ws) });
		expect(reviewSwitch(env({ sandbox: 'docker' }), {}, from())?.exported).toBeNull();
	});
});

describe('moving to another agent', () => {
	const key: Over = { credentials: [{ name: 'ANTHROPIC_API_KEY', mode: 'direct', injectHosts: [] }] };

	it("points out the old agent's key, the missing new one and the new sites", () => {
		const list = review(env({ ...key, harness: 'codex' }), from(), { ANTHROPIC_API_KEY: 'sk-secret' });
		expect(about(list, 'still gets ANTHROPIC_API_KEY')).toMatchObject({ kind: 'looser', choices: [{ patch: { dropKeys: ['ANTHROPIC_API_KEY'] } }] });
		expect(about(list, 'Codex needs a login')?.after).toMatch(/CODEX_API_KEY/);
		expect(about(list, 'Model API')).toMatchObject({ before: 'api.anthropic.com', after: 'api.openai.com' });
		expect(JSON.stringify(list)).not.toContain('sk-secret');
	});

	it('points out an agent that asks less', () => {
		const list = review(env({ harness: 'pi', approval: 'ask' }));
		expect(about(list, 'Asking before it acts')).toMatchObject({ kind: 'looser' });
	});
});

describe('applyPatch', () => {
	it('changes only what the patch names', () => {
		const e = env({ credentials: [{ name: 'A', mode: 'masked', injectHosts: [] }, { name: 'B', mode: 'masked', injectHosts: [] }] });
		const patch: EnvironmentPatch = { filesystem: { reads: 'listed' }, keyModes: { A: 'direct' }, dropKeys: ['B'] };
		const out = applyPatch(e, patch);
		expect(out).toEqual({ ...e, filesystem: { ...e.filesystem, reads: 'listed' }, credentials: [{ name: 'A', mode: 'direct', injectHosts: [] }] });
	});
});
