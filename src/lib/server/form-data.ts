import { PACKAGE_MANAGER_DOMAINS, RECOMMENDED_DENY_READ, RECOMMENDED_DENY_WRITE } from './policy.ts';
import { getHarness, harnessInfo } from './harnesses.ts';
import { describeSandbox, getSandbox } from './sandbox-backends.ts';
import type { StoredEnvironment } from './schemas.ts';
import { systemStatus } from './system.ts';

/** What the form needs, apart from the baseline. An environment whose agent or sandbox came from a plugin that is gone can still be edited. */
export function formData(env?: StoredEnvironment) {
	const system = systemStatus();
	const lostAgent = env && !system.harnesses.some((h) => h.id === env.harness);
	const lostSandbox = env && env.sandbox !== 'auto' && !system.sandboxes.some((b) => b.id === env.sandbox);
	return {
		harnesses: lostAgent ? [...system.harnesses, harnessInfo(getHarness(env.harness))] : system.harnesses,
		sandboxes: lostSandbox ? [...system.sandboxes, { ...describeSandbox(getSandbox(env.sandbox)), available: false }] : system.sandboxes,
		credentialManagers: system.credentialManagers,
		defaults: { denyRead: RECOMMENDED_DENY_READ, denyWrite: RECOMMENDED_DENY_WRITE, packageDomains: PACKAGE_MANAGER_DOMAINS }
	};
}
