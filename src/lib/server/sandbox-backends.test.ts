import { describe, expect, it } from 'vitest';
import type { SandboxBackendInfo } from '#lib/types.ts';
import { getSandbox, pickBackend, preferBackend } from './sandbox-backends.ts';
import { nonoLauncher, runPreflight } from './sandboxes/nono.ts';

const info = (id: string, label: string, bin: string, ok: boolean): SandboxBackendInfo => ({
	id,
	label,
	vendor: '',
	homepage: '',
	kind: 'process',
	summary: '',
	capabilities: getSandbox('srt').capabilities,
	options: [],
	traits: {},
	pairs: false,
	quirks: [],
	policyFiles: false,
	chat: true,
	verified: 'run',
	available: ok,
	preferred: false,
	checks: [{ name: bin, ok, detail: ok ? `/usr/bin/${bin}` : 'not found' }]
});

const backends = (srt: boolean, nono: boolean, limited?: string): SandboxBackendInfo[] => {
	const list: SandboxBackendInfo[] = [
		info('srt', 'sandbox-runtime (srt)', 'bwrap', srt),
		info('nono', 'nono', 'nono', nono),
		info('docker', 'Docker', 'docker', true)
	];
	if (limited) Object.assign(list[0], { limited });
	preferBackend(list);
	return list;
};

describe('pickBackend', () => {
	it('prefers sandbox-runtime when both can run', () => {
		expect(pickBackend('auto', backends(true, true))).toMatchObject({ id: 'srt', unavailable: null });
	});

	it('uses nono automatically only when sandbox-runtime cannot run', () => {
		expect(pickBackend('auto', backends(false, true))).toMatchObject({ id: 'nono', unavailable: null });
	});

	it('never swaps a sandbox that was asked for by name', () => {
		const r = pickBackend('srt', backends(false, true));
		expect(r.id).toBe('srt');
		expect(r.unavailable).toMatch(/cannot run on this machine[\s\S]*bwrap/);
		expect(pickBackend('nono', backends(true, false)).unavailable).toMatch(/nono cannot run/);
	});

	it('prefers nono automatically when sandbox-runtime only half works, but still honours srt by name', () => {
		const half = backends(true, true, 'bubblewrap cannot mount /proc');
		expect(pickBackend('auto', half)).toMatchObject({ id: 'nono', unavailable: null });
		expect(pickBackend('auto', half).reason).toMatch(/cannot fully run/);
		expect(pickBackend('srt', half)).toMatchObject({ id: 'srt', unavailable: null, limited: 'bubblewrap cannot mount /proc' });
		// With no alternative, a half-working srt is still what Automatic uses.
		expect(pickBackend('auto', backends(true, false, 'bubblewrap cannot mount /proc')).id).toBe('srt');
	});

	it('never picks another kind of sandbox by itself', () => {
		expect(pickBackend('auto', backends(false, false)).id).toBe('srt');
		expect(pickBackend('docker', backends(false, false))).toMatchObject({ id: 'docker', unavailable: null });
	});

	it('explains a sandbox whose plugin is gone', () => {
		expect(pickBackend('my-sandbox', backends(true, true)).unavailable).toMatch(/does not know a sandbox called "my-sandbox"/);
	});

	it('blocks when nothing can run', () => {
		expect(pickBackend('auto', backends(false, false))).toMatchObject({ id: 'srt' });
		expect(pickBackend('auto', backends(false, false)).unavailable).not.toBeNull();
	});
});

describe('nonoLauncher', () => {
	it('quotes the binary, profile and state folder', () => {
		expect(nonoLauncher("/opt/no'no $(touch PWNED)", "/data dir/pro'file.json", '/data dir/state')).toBe(
			`env XDG_STATE_HOME='/data dir/state' '/opt/no'\\''no $(touch PWNED)' --silent run --no-audit --no-rollback --profile '/data dir/pro'\\''file.json' --`
		);
	});
});

describe('runPreflight', () => {
	it('reports a problem of the check itself as a refusal, never as a crash', async () => {
		const before = process.env.TMPDIR;
		process.env.TMPDIR = '/nonexistent/serebro-test-tmp';
		try {
			await expect(runPreflight('/bin/true', '{}')).resolves.toMatch(/nono could not be checked: .*ENOENT/);
		} finally {
			if (before === undefined) delete process.env.TMPDIR;
			else process.env.TMPDIR = before;
		}
	});
});
