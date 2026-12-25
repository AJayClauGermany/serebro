import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { getHarness } from '../harnesses.ts';
import { HARNESSES } from './definitions.ts';
import { parse, set } from './formats.ts';
import { changeSettings, readSettings } from './settings.ts';

let home: string;
const before = process.env.HOME;
beforeEach(() => {
	home = fs.mkdtempSync(path.join(os.tmpdir(), 'serebro-home-'));
	process.env.HOME = home;
});
afterEach(() => {
	process.env.HOME = before;
	fs.rmSync(home, { recursive: true, force: true });
});

const put = (file: string, text: string, mode = 0o644) => {
	const at = path.join(home, file);
	fs.mkdirSync(path.dirname(at), { recursive: true });
	fs.writeFileSync(at, text, { mode });
};
const text = (file: string) => fs.readFileSync(path.join(home, file), 'utf8');
type Change = Omit<Parameters<typeof changeSettings>[1], 'hash'>;
const change = (id: string, body: Change, hash = readSettings(getHarness(id))!.hash) => Effect.runPromise(changeSettings(getHarness(id), { hash, ...body }));

describe('set', () => {
	it('keeps comments, order and unknown settings', () => {
		expect(set('json', '{\n\t// mine\n\t"b": 1,\n\t"model": "x"\n}\n', ['model'], 'y')).toBe('{\n\t// mine\n\t"b": 1,\n\t"model": "y"\n}\n');
		expect(set('yaml', '# mine\nmodel: x # why\nother: [1, 2]\n', ['model'], 'y')).toBe('# mine\nmodel: y # why\nother: [ 1, 2 ]\n');
		expect(set('toml', '# mine\nmodel = "x" # why\n\n[a]\nb = 1\n', ['model'], 'y')).toBe('# mine\nmodel = "y" # why\n\n[a]\nb = 1\n');
	});

	it('adds a TOML table at the end, quoting what needs it', () => {
		const out = set('toml', 'model = "x"\n\n[mcp_servers.a]\ncommand = "npx"\n', ['mcp_servers', 'b'], { command: 'say "hi"\\', args: ['-y'], env: { 'A.B': 'v' } });
		expect(out).toBe('model = "x"\n\n[mcp_servers.a]\ncommand = "npx"\n\n[mcp_servers.b]\ncommand = "say \\"hi\\"\\\\"\nargs = ["-y"]\n\n[mcp_servers.b.env]\n"A.B" = "v"\n');
		expect(parse('toml', set('toml', out, ['mcp_servers', 'b'], undefined))).toMatchObject({ mcp_servers: { a: { command: 'npx' } } });
	});

	it('refuses a file it cannot read', () => {
		expect(() => set('json', '{ "a": ', ['b'], 1)).toThrow(/not valid JSON/);
		expect(() => set('json', '[1]', ['b'], 1)).toThrow(/expected settings/);
	});
});

describe('agent settings', () => {
	it('every built-in agent starts from no files at all, and can be set up', async () => {
		for (const h of HARNESSES.filter((x) => x.settings)) {
			const empty = readSettings(h)!;
			expect(empty.error, h.id).toBeUndefined();
			if (h.settings!.model) expect((await change(h.id, { model: 'some-model' })).model, h.id).toBe('some-model');
			for (const m of empty.approval?.choices ?? []) expect((await change(h.id, { approval: m })).approval?.value, h.id).toBe(m);
			if (h.settings!.mcp) {
				const out = await change(h.id, { addMcp: { name: 'files', transport: 'stdio', command: 'npx', args: ['-y', 'mcp-files'], env: { TOKEN: 't0p-secret' } } });
				expect(out.mcp, h.id).toEqual([{ name: 'files', transport: 'stdio', target: 'npx -y mcp-files', envNames: ['TOKEN'], headerNames: [], enabled: true }]);
				expect((await change(h.id, { removeMcp: 'files' })).mcp, h.id).toEqual([]);
			}
		}
	});

	it('copies a server between agents with its keys, and never shows them', async () => {
		put('.claude.json', JSON.stringify({ projects: { x: 1 }, mcpServers: { gh: { type: 'http', url: 'https://u:pw@gh.example/mcp?key=abc', headers: { Authorization: 'Bearer s3cret' } }, db: { command: 'db', args: ['--api-key', 's3cret', '--token=s3cret'], env: { K: 's3cret' } } } }));
		expect(JSON.stringify(readSettings(getHarness('claude-code')))).not.toMatch(/s3cret|pw@|abc/);
		put('.codex/config.toml', '# mine\nmodel = "x"\n');
		const out = await change('codex', { copyMcp: { from: 'claude-code', names: ['gh', 'db'] } });
		expect(JSON.stringify(out)).not.toMatch(/s3cret/);
		expect(parse('toml', text('.codex/config.toml'))).toEqual({
			model: 'x',
			mcp_servers: {
				gh: { url: 'https://u:pw@gh.example/mcp?key=abc', http_headers: { Authorization: 'Bearer s3cret' } },
				db: { command: 'db', args: ['--api-key', 's3cret', '--token=s3cret'], env: { K: 's3cret' } }
			}
		});
		expect(text('.codex/config.toml')).toMatch(/^# mine\n/);
	});

	it('does not replace a server that is already there', async () => {
		put('.claude.json', '{"mcpServers":{"a":{"command":"one"}}}');
		await expect(change('claude-code', { addMcp: { name: 'a', transport: 'stdio', command: 'two' } })).rejects.toThrow(/already has "a"/);
	});

	it('refuses an edit made against an older version, and changes nothing', async () => {
		put('.claude/settings.json', '{"model":"a"}');
		const { hash } = readSettings(getHarness('claude-code'))!;
		put('.claude/settings.json', '{"model":"b"}');
		await expect(change('claude-code', { model: 'c' }, hash)).rejects.toThrow(/changed on disk/);
		expect(text('.claude/settings.json')).toBe('{"model":"b"}');
	});

	it('keeps links and permissions', async () => {
		put('dotfiles/claude.json', '{}', 0o640);
		fs.chmodSync(path.join(home, 'dotfiles/claude.json'), 0o640);
		fs.mkdirSync(path.join(home, '.claude'));
		fs.symlinkSync(path.join(home, 'dotfiles/claude.json'), path.join(home, '.claude/settings.json'));
		await change('claude-code', { model: 'opus' });
		expect(fs.lstatSync(path.join(home, '.claude/settings.json')).isSymbolicLink()).toBe(true);
		expect(JSON.parse(text('dotfiles/claude.json'))).toEqual({ model: 'opus' });
		expect(fs.statSync(path.join(home, 'dotfiles/claude.json')).mode & 0o777).toBe(0o640);
	});

	it('reports a broken file instead of failing the page', () => {
		put('.claude/settings.json', '{ nope');
		expect(readSettings(getHarness('claude-code'))?.error).toMatch(/cannot read these settings: not valid JSON/);
	});
});
