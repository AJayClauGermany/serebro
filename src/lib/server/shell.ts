// Small helpers shared by every adapter.

import { execFileSync } from 'node:child_process';
import os from 'node:os';

export function shellQuote(s: string) {
	return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Quote only what needs it, so generated commands stay readable. */
export const q = (s: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : shellQuote(s));

/** One shell command line from separate arguments. */
export const line = (...args: string[]) => args.map(q).join(' ');

const found = new Map<string, { at: number; value: string | null }>();

/** Where a program is on PATH, or null. Remembered for a few seconds: each lookup starts a process. */
export function which(binary: string): string | null {
	const key = `${process.env.PATH}\n${binary}`;
	const cached = found.get(key);
	if (cached && Date.now() - cached.at < 5000) return cached.value;
	let value: string | null = null;
	try {
		const out = execFileSync(os.platform() === 'win32' ? 'where' : 'which', [binary], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		});
		value = out.trim().split('\n')[0] || null;
	} catch {
		// Not installed.
	}
	found.set(key, { at: Date.now(), value });
	return value;
}
