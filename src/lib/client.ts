// Calls to Serebro's own API from the browser, and words the pages share.

import type { HarnessInfo } from './types.ts';

export async function send<T>(method: string, url: string, body?: unknown): Promise<T> {
	const res = await fetch(url, {
		method,
		...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error ?? `The request failed (${res.status})`);
	return data;
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const KIND = { process: 'On this machine', container: 'Container', microvm: 'MicroVM', cloud: 'Cloud' } as const;

export const APPROVAL = {
	ask: 'Ask before editing or running anything',
	edits: 'Edit freely, ask before running commands',
	auto: 'Never ask: the sandbox is the limit'
} as const;

/** The model to use after changing agents: one agent's model means nothing to another. A name you typed yourself is kept. */
export const modelAfter = (model: string, was: HarnessInfo | undefined, now: HarnessInfo) =>
	!model || !was || was.models.includes(model) || model === was.defaultModel ? now.defaultModel : model;
