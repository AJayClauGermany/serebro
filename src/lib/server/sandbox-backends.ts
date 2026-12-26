// Which sandboxes this machine can run, and how one is picked for an environment.
//
// "auto" prefers srt wherever it can run. nono is the alternative for machines where srt's
// tools are missing or cannot work (for example containers without user namespaces). The
// others are only used when you choose them: they change where the agent runs, not just how
// it is fenced in. A sandbox that was asked for by name is never swapped for another one: if
// it cannot run, the environment is blocked.

import os from 'node:os';
import { CAPABILITIES, type SandboxBackendId, type SandboxBackendInfo, type SandboxChoice, type Traits } from '#lib/types.ts';
import type { SandboxPlugin } from './plugins/api.ts';
import { allSandboxes, findSandbox } from './plugins/registry.ts';

const AUTO = ['srt', 'nono'];

/** What a sandbox says about its own behaviour, plus what follows from its capabilities. */
export function traitsOf(p: SandboxPlugin, platform: NodeJS.Platform = os.platform()): Traits {
	const own = typeof p.traits === 'function' ? p.traits(platform) : p.traits;
	return { home: p.capabilities.home.support === 'no' ? 'own' : 'host', ...own };
}

export function describeSandbox(p: SandboxPlugin, from?: string, platform: NodeJS.Platform = os.platform()): SandboxBackendInfo {
	const checks = p.platforms.includes(platform) || !p.platforms.length ? p.checks(platform) : [{ name: 'Supported platform', ok: false, detail: `not ${platform}` }];
	const limited = p.limit?.(platform, checks);
	return {
		id: p.id,
		label: p.label,
		vendor: p.vendor,
		homepage: p.homepage,
		kind: p.kind,
		summary: p.summary,
		capabilities: p.capabilities,
		traits: traitsOf(p, platform),
		pairs: p.keyProxy ?? null,
		options: p.options ?? [],
		quirks: p.quirks ?? [],
		policyFiles: !!p.policyFiles,
		chat: !!p.chat,
		...(p.import ? { imports: p.import.label } : {}),
		verified: p.verified ?? 'docs',
		available: checks.every((c) => c.ok),
		preferred: false,
		...(limited ? { limited } : {}),
		checks,
		...(from ? { plugin: from } : {})
	};
}

let cache: { at: number; value: SandboxBackendInfo[] } | null = null;

/** What each sandbox needs and whether it is installed. Cached briefly: it starts programs to find out. */
export function sandboxBackends(): SandboxBackendInfo[] {
	const all = allSandboxes();
	if (cache && cache.value.length === all.length && Date.now() - cache.at < 5000) return cache.value;
	const list = all.map(({ plugin, from }) => describeSandbox(plugin, from));
	preferBackend(list);
	cache = { at: Date.now(), value: list };
	return list;
}

/**
 * Mark the sandbox `auto` uses: srt first; nono when srt cannot run, or runs only in a
 * reduced form. With neither, srt's missing tools are what we show.
 */
export function preferBackend(list: SandboxBackendInfo[]) {
	for (const b of list) b.preferred = false;
	const auto = list.filter((b) => AUTO.includes(b.id));
	const usable = auto.filter((b) => b.available);
	const pick = usable.find((b) => !b.limited) ?? usable[0] ?? auto[0];
	if (pick) pick.preferred = true;
}

export interface ResolvedBackend {
	id: SandboxBackendId;
	label: string;
	reason: string;
	/** Set when the sandbox cannot run on this machine. */
	unavailable: string | null;
	/** Set when the sandbox runs only in a reduced form here. Shown as a warning. */
	limited?: string;
}

/** Pure: pick the sandbox for a choice, given what is installed. */
export function pickBackend(choice: SandboxChoice, backends: SandboxBackendInfo[]): ResolvedBackend {
	const picked = backends.find((b) => (choice === 'auto' ? b.preferred : b.id === choice));
	if (!picked)
		return {
			id: choice,
			label: choice,
			reason: 'chosen for this environment',
			unavailable: `Serebro does not know a sandbox called "${choice}". Put back the plugin that adds it, or pick another sandbox.`
		};
	const missing = picked.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}${c.fix ? ` (${c.fix})` : ''}`);
	const reason =
		choice !== 'auto'
			? 'chosen for this environment'
			: picked.id === 'srt'
				? 'automatic: sandbox-runtime is preferred'
				: backends.find((b) => b.id === 'srt')?.limited
					? 'automatic: sandbox-runtime cannot fully run on this machine'
					: 'automatic: sandbox-runtime cannot run on this machine';
	return {
		id: picked.id,
		label: picked.label,
		reason,
		...(picked.limited ? { limited: picked.limited } : {}),
		unavailable: picked.available ? null : `${picked.label} cannot run on this machine, so the sandbox will not start:\n${missing.join('\n')}`
	};
}

export const resolveBackend = (choice: SandboxChoice) => pickBackend(choice, sandboxBackends());

/** Stands in for a sandbox whose plugin has been removed. It never starts anything. */
const missing = (id: string): SandboxPlugin => {
	const no = { support: 'no' as const };
	return {
		id,
		label: id,
		vendor: '',
		homepage: '',
		kind: 'process',
		platforms: [],
		summary: '',
		capabilities: Object.fromEntries(CAPABILITIES.map(([id]) => [id, no])) as SandboxPlugin['capabilities'],
		settingsLabel: 'settings',
		checks: () => [],
		compile: () => ({ settings: null, files: [], unenforceable: [], blocks: [`"${id}" is not available.`], filesNote: '', launch: { run: 'false' } })
	};
};
export const getSandbox = (id: string): SandboxPlugin => findSandbox(id) ?? missing(id);
