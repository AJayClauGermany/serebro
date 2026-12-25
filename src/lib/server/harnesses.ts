// Looking up coding agents, built-in ones and those from plugins.

import type { ApprovalMode, HarnessInfo } from '#lib/types.ts';
import type { HarnessPlugin } from './plugins/api.ts';
import { allHarnesses, findHarness } from './plugins/registry.ts';
import { which } from './shell.ts';

export { which };

/** Stands in for an agent whose plugin has been removed, so its environments can still be shown and edited. */
const missing = (id: string): HarnessPlugin => ({
	id,
	label: id,
	vendor: 'Not available',
	binary: id,
	installHint: `Put back the plugin that adds "${id}", or pick another agent`,
	defaultModel: 'default',
	models: ['default'],
	credentialEnv: [],
	domains: [],
	writePaths: [],
	approvals: ['ask', 'edits', 'auto'],
	args: () => []
});

export const getHarness = (id: string): HarnessPlugin => findHarness(id) ?? missing(id);

/** The nearest approval mode an agent has. Never a freer one than was asked for, when there is a choice. */
export function approvalFor(harness: HarnessPlugin, wanted: ApprovalMode): ApprovalMode {
	const order: ApprovalMode[] = ['ask', 'edits', 'auto'];
	const has = order.filter((m) => harness.approvals.includes(m));
	return has.filter((m) => order.indexOf(m) <= order.indexOf(wanted)).at(-1) ?? has[0] ?? 'ask';
}

export function harnessInfo(h: HarnessPlugin, plugin?: string): HarnessInfo {
	return {
		id: h.id,
		label: h.label,
		vendor: h.vendor,
		...(h.homepage ? { homepage: h.homepage } : {}),
		defaultModel: h.defaultModel,
		models: h.models,
		binary: h.binary,
		installHint: h.installHint,
		credentialEnv: h.credentialEnv,
		domains: h.domains,
		writePaths: h.writePaths,
		...(h.notes ? { notes: h.notes } : {}),
		installed: which(h.binary) !== null,
		chat: !!h.chat,
		approvals: h.approvals,
		hasSettings: !!h.settings,
		...(plugin ? { plugin } : {})
	};
}

export const listHarnesses = (): HarnessInfo[] => allHarnesses().map(({ plugin, from }) => harnessInfo(plugin, from));
