// Runs every nesting of none, read and read-write, four deep, in a real sandbox, and looks at
// what the agent could do. It also renames the folders in between, to get a path out from under
// its rule. Not part of a normal run, because it needs the sandbox:
//
//   SEREBRO_LIVE=srt,docker pnpm test nesting.live
//
// A sandbox may refuse a nesting. It may never give more than the rules, or less without a warning.

import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { FileAccess } from '#lib/types.ts';
import { toLists } from '../file-rules.ts';
import { compilePolicy, generatedDir } from '../policy.ts';
import { getSandbox } from '../sandbox-backends.ts';
import type { StoredEnvironment } from '../schemas.ts';

const LEVELS: FileAccess[] = ['none', 'read', 'read-write'];
const nestings = (depth: number, root: FileAccess): FileAccess[][] =>
	depth === 0 ? [[]] : LEVELS.filter((l) => l !== root).flatMap((l) => nestings(depth - 1, l).map((rest) => [l, ...rest]));

const wanted = (process.env.SEREBRO_LIVE ?? '').split(',').filter(Boolean);
// Not in /tmp: some sandboxes have one of their own.
const top = wanted.length ? fs.realpathSync(fs.mkdtempSync('/var/tmp/serebro-nesting-')) : '';
/** Folders of the environments made here, all named after their id. */
const made = new Set<string>();
afterAll(() => {
	for (const d of made) fs.rmSync(d, { recursive: true, force: true });
	if (top) fs.rmSync(top, { recursive: true, force: true });
});

let count = 0;
async function tryOne(sandbox: string, where: 'project' | 'outside', root: FileAccess, levels: FileAccess[]) {
	const id = `nesting-${process.pid}-${count++}`;
	const home = path.join(top, id);
	const workspace = path.join(home, 'project');
	fs.mkdirSync(workspace, { recursive: true });
	fs.writeFileSync(path.join(workspace, 'file'), 'x');
	let at = where === 'project' ? workspace : path.join(home, 'outside');
	const rules = levels.map((access, i) => {
		// A folder in between, which the agent could rename.
		at = path.join(at, `d${i}`, 'mid');
		fs.mkdirSync(at, { recursive: true });
		fs.writeFileSync(path.join(at, 'file'), `SEEN${i}`);
		return { path: at, access };
	});
	const [project, elsewhere] = where === 'project' ? ([root, 'none'] as const) : (['read-write', root] as const);
	const env: StoredEnvironment = {
		id, name: 'Nesting', workspace, harness: 'claude-code', model: 'default', sandbox, sandboxOptions: {}, approval: 'auto',
		policyFile: { mode: 'off', path: '', addAgentNeeds: true },
		credentialManager: 'sandbox', credentialManagerOptions: {}, credentialSource: 'none', credentialSourceOptions: {}, credentials: [],
		createdAt: '', updatedAt: '',
		filesystem: { project, reads: elsewhere === 'read' ? 'open' : 'listed', ...toLists(where === 'project' ? rules.map((r) => ({ ...r, path: path.relative(workspace, r.path) })) : rules, project, elsewhere) },
		network: { mode: 'none', allowedDomains: [], deniedDomains: [], packageManagers: false, harnessDefaults: false, allowLocalBinding: false }
	};
	const c = compilePolicy(env, {}, { id: sandbox, label: getSandbox(sandbox).label, reason: '', unavailable: null });
	if (c.report.blocked) return 'refused';

	const dir = generatedDir(id);
	fs.mkdirSync(dir, { recursive: true });
	for (const d of [dir, ...c.createDirs]) if (path.basename(d) === id) made.add(d);
	for (const f of c.plan.files) fs.writeFileSync(path.join(dir, f.name), f.content);
	for (const d of c.createDirs) fs.mkdirSync(d, { recursive: true });
	const script = [
		...rules.map((r) => `cat ${r.path}/file 2>/dev/null; echo x > ${r.path}/new 2>/dev/null`),
		...[...rules].reverse().map((r) => `mv ${path.dirname(r.path)} ${path.dirname(r.path)}-old 2>/dev/null && mkdir -p ${r.path} && echo SWAPPED > ${r.path}/file`),
		'echo END'
	].join('\n');
	const out = await new Promise<string>((done) => execFile('/bin/sh', ['-c', `${c.plan.exec} '${script}'`], { cwd: c.workDir, timeout: 60_000 }, (_e, stdout, stderr) => done(stdout.includes('END') ? stdout : `did not run: ${stderr}`)));
	if (!out.includes('END')) return out;
	const now = (i: number) => path.dirname(execFileSync('grep', ['-rl', `SEEN${i}`, home], { encoding: 'utf8' }).split('\n')[0]);
	const got = rules.map((_, i): FileAccess => (fs.existsSync(path.join(now(i), 'new')) ? 'read-write' : out.includes(`SEEN${i}`) ? 'read' : 'none'));
	const swapped = rules.some((r, i) => levels[i] !== 'read-write' && now(i) !== r.path);
	const less = got.some((g, i) => LEVELS.indexOf(g) < LEVELS.indexOf(levels[i]));
	const more = got.some((g, i) => LEVELS.indexOf(g) > LEVELS.indexOf(levels[i]));
	if (swapped || more || (less && !c.plan.dropped?.length)) return `got ${got.join(' > ')}${swapped ? ', and a folder could be swapped' : ''}`;
	return less ? 'less, with a warning' : 'exact';
}

describe.skipIf(!wanted.length)('nested file rules in a real sandbox', () => {
	for (const sandbox of wanted)
		for (const [where, root] of [['project', 'read-write'], ['project', 'read'], ['project', 'none'], ['outside', 'none'], ['outside', 'read']] as const)
			it(`${sandbox}: ${where}, starting from ${root}`, { timeout: 180_000 }, async () => {
				const list = nestings(4, root);
				const results: Record<string, string> = {};
				await Promise.all(
					Array.from({ length: 5 }, async () => {
						for (let levels = list.pop(); levels; levels = list.pop()) results[levels.join(' > ')] = await tryOne(sandbox, where, root, levels);
					})
				);
				const tally = Object.values(results).reduce<Record<string, number>>((t, r) => ({ ...t, [r]: (t[r] ?? 0) + 1 }), {});
				console.log(`${sandbox}, ${where} from ${root}:`, tally);
				expect(Object.entries(results).filter(([, r]) => !['exact', 'refused', 'less, with a warning'].includes(r))).toEqual([]);
			});
});
