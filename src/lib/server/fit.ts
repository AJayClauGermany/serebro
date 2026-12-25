// "Which sandbox can do this?": the same rules, tried against every sandbox.

import type { SandboxFit } from '#lib/types.ts';
import { compilePolicy } from './policy.ts';
import { sandboxBackends } from './sandbox-backends.ts';
import type { StoredEnvironment } from './schemas.ts';

export function sandboxFit(env: StoredEnvironment, secrets: Record<string, string>): SandboxFit[] {
	return sandboxBackends().map((b) => {
		// Whether it is installed is shown separately, and a policy file is a setting, not a rule.
		const { report, plan } = compilePolicy(
			{ ...env, sandbox: b.id, sandboxOptions: env.sandbox === b.id ? env.sandboxOptions : {}, policyFile: b.policyFiles ? env.policyFile : { ...env.policyFile, mode: 'off' } },
			secrets,
			{ id: b.id, label: b.label, reason: '', unavailable: null }
		);
		const reasons = [...plan.unenforceable, ...(plan.blocks ?? [])];
		return { id: b.id, label: b.label, available: b.available, ok: report.blocked === null, ...(report.blocked ? { reason: reasons[0] ?? report.blocked } : {}) };
	});
}
