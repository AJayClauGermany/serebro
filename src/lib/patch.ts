// Applying a choice from a switch review. Shared by the server, which tries each choice before
// it offers it, and the form, which applies the one you pick.

import type { CredentialMode, EnvironmentPatch, FilesystemConfig, NetworkConfig, PolicyFileConfig } from './types.ts';

interface Patchable {
	filesystem: FilesystemConfig;
	network: NetworkConfig;
	policyFile: PolicyFileConfig;
	credentialManager: string;
	credentials: Array<{ name: string; mode: CredentialMode }>;
}

export function applyPatch<T extends Patchable>(env: T, patch: EnvironmentPatch): T {
	return {
		...env,
		filesystem: { ...env.filesystem, ...patch.filesystem },
		network: { ...env.network, ...patch.network },
		policyFile: { ...env.policyFile, ...patch.policyFile },
		credentialManager: patch.credentialManager ?? env.credentialManager,
		credentials: env.credentials
			.filter((c) => !patch.dropKeys?.includes(c.name))
			.map((c) => (patch.keyModes?.[c.name] ? { ...c, mode: patch.keyModes[c.name] } : c))
	};
}
