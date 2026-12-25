// Whether bubblewrap works on this machine. Installed is not the same as working: in a
// container without user namespaces it is on PATH and fails on every command.

import { spawnSync } from 'node:child_process';

const probes = new Map<string, { at: number; refusal: string | null }>();

/**
 * Start an empty bubblewrap sandbox and return its complaint, or null when it works. Asked
 * once a minute. Without `withProc` this is the least sandbox-runtime ever asks for (its own
 * network and process namespaces). With it, a fresh /proc is mounted too, which srt does
 * unless a policy file sets `enableWeakerNestedSandbox`, and which unprivileged containers refuse.
 */
export function bwrapRefusal(bwrap: string, withProc: boolean): string | null {
	const key = `${bwrap}\n${withProc}`;
	const cached = probes.get(key);
	if (cached && Date.now() - cached.at < 60_000) return cached.refusal;
	const args = ['--unshare-net', '--unshare-pid', '--dev-bind', '/', '/', ...(withProc ? ['--proc', '/proc'] : []), 'true'];
	const r = spawnSync(bwrap, args, { timeout: 3000, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
	const refusal =
		r.error === undefined && r.status === 0
			? null
			: (r.stderr ?? '').split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 200) || r.error?.message || `exit ${r.status}`;
	probes.set(key, { at: Date.now(), refusal });
	return refusal;
}
