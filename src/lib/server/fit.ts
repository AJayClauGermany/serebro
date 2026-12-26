// "Which sandbox can do this?": the same rules, tried against every sandbox.

import type { SandboxFit } from '#lib/types.ts';
import { compilePolicy } from './policy.ts';
import { sandboxBackends } from './sandbox-backends.ts';
import type { StoredEnvironment } from './schemas.ts';

export function sandboxFit(env: StoredEnvironment, secrets: Record<string, string>): SandboxFit[] {
	const tried = sandboxBackends().map((b) => ({
		b,
		// Whether it is installed is shown separately, and a policy file is a setting, not a rule.
		problems: compilePolicy(
			{ ...env, sandbox: b.id, sandboxOptions: env.sandbox === b.id ? env.sandboxOptions : {}, policyFile: b.policyFiles ? env.policyFile : { ...env.policyFile, mode: 'off' } },
			secrets,
			{ id: b.id, label: b.label, reason: '', unavailable: null }
		).problems
	}));
	// What stops every sandbox in the same words, such as a file that is not there, says nothing about any of them.
	const shared = (p: string) => tried.length > 1 && tried.every((t) => t.problems.includes(p));
	return tried.map(({ b, problems }) => {
		const reason = problems.find((p) => !shared(p));
		return { id: b.id, label: b.label, available: b.available, ok: !reason, ...(reason ? { reason } : {}) };
	});
}
