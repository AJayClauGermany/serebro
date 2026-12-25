// Calls to Serebro's own API from the browser.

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
