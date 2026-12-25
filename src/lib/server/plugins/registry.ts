// Every sandbox and coding agent Serebro knows, built-in or from a plugin.

import { HARNESSES } from '../harnesses/definitions.ts';
import { SANDBOXES } from '../sandboxes/index.ts';
import type { HarnessPlugin, SandboxPlugin } from './api.ts';

interface Registered<T> {
	plugin: T;
	/** Plugin file it came from. */
	from?: string;
}

const sandboxes = new Map<string, Registered<SandboxPlugin>>(SANDBOXES.map((p) => [p.id, { plugin: p }]));
const harnesses = new Map<string, Registered<HarnessPlugin>>(HARNESSES.map((p) => [p.id, { plugin: p }]));

export const allSandboxes = () => [...sandboxes.values()];
export const allHarnesses = () => [...harnesses.values()];
export const findSandbox = (id: string) => sandboxes.get(id)?.plugin;
export const findHarness = (id: string) => harnesses.get(id)?.plugin;

/** Add one from a plugin file. A built-in id cannot be taken over: a stored environment must keep meaning what it did. */
export function register(kind: 'sandbox' | 'harness', plugin: SandboxPlugin | HarnessPlugin, from: string) {
	const map = (kind === 'sandbox' ? sandboxes : harnesses) as Map<string, Registered<unknown>>;
	const taken = map.get(plugin.id);
	if (taken && taken.from !== from) throw new Error(`the id "${plugin.id}" is already used${taken.from ? ` by ${taken.from}` : ' by a built-in one'}`);
	map.set(plugin.id, { plugin, from });
}

/** Forget everything that came from plugin files. Used by tests. */
export function resetPlugins() {
	for (const map of [sandboxes, harnesses]) for (const [id, r] of map) if (r.from) map.delete(id);
}
