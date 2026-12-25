// Building blocks for a sandbox's `checks`.

import { spawnSync } from 'node:child_process';
import type { SystemCheck } from '#lib/types.ts';
import { which } from '../shell.ts';

export function tool(bin: string, name: string, fix: string): SystemCheck {
	const at = which(bin);
	return { name, ok: !!at, detail: at ?? 'not found', fix };
}

export const unsupported = (platform: string, fix: string): SystemCheck[] => [{ name: 'Supported platform', ok: false, detail: platform, fix }];

const answers = new Map<string, { at: number; check: SystemCheck }>();

/** Run a quick command and report whether it works. Remembered for half a minute: a stopped daemon can be slow to say so. */
export function answersTo(name: string, argv: string[], fix: string): SystemCheck {
	const key = argv.join('\n');
	const cached = answers.get(key);
	if (cached && Date.now() - cached.at < 30_000) return cached.check;
	const r = spawnSync(argv[0], argv.slice(1), { timeout: 4000, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
	const ok = !r.error && r.status === 0;
	const said = `${ok ? r.stdout : r.stderr || r.stdout || ''}`.split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 200);
	const check: SystemCheck = { name, ok, detail: said ?? (ok ? 'yes' : (r.error?.message ?? 'no answer')), ...(ok ? {} : { fix }) };
	answers.set(key, { at: Date.now(), check });
	return check;
}
