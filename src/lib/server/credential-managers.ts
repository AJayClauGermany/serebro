// What each credential manager is, and whether this machine has it.

import os from 'node:os';
import type { CredentialManagerInfo } from '#lib/types.ts';
import { allCredentialManagers } from './plugins/registry.ts';

export function credentialManagers(platform: NodeJS.Platform = os.platform()): CredentialManagerInfo[] {
	return allCredentialManagers().map(({ plugin: p, from }) => {
		const checks = p.checks(platform);
		return {
			id: p.id,
			label: p.label,
			vendor: p.vendor,
			homepage: p.homepage,
			summary: p.summary,
			masks: !!p.compile,
			options: p.options ?? [],
			...(p.source ? { source: { summary: p.source.summary, options: p.source.options ?? [] } } : {}),
			quirks: p.quirks ?? [],
			verified: p.verified ?? 'docs',
			available: checks.every((c) => c.ok),
			checks,
			...(from ? { plugin: from } : {})
		};
	});
}
