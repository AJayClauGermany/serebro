// Shared types used by both the server and the browser.
// Secrets never cross this boundary: the browser only ever sees `CredentialView`.

/** Id of a coding agent. Built-in ones and any added by a plugin (see `plugins/api.ts`). */
export type HarnessId = string;

/** How a credential is handed to the agent. */
export type CredentialMode =
	/** The real value is placed in the agent's environment. The agent can read and print it. */
	| 'direct'
	/**
	 * The agent sees a placeholder. The real value is swapped in outside its reach, only on
	 * HTTPS requests to `injectHosts`: by the sandbox, or by a credential manager.
	 */
	| 'masked';

/** Who masks keys: `sandbox` (the sandbox itself), or the id of a credential manager that can. */
export type CredentialManagerId = string;

/** Where keys without a saved value come from: `none`, or the id of a credential manager that can look them up. */
export type KeySourceId = string;

export interface CredentialView {
	/** Environment variable name, e.g. ANTHROPIC_API_KEY. */
	name: string;
	mode: CredentialMode;
	/** Hosts the real value may be sent to (masked mode only). Empty = all allowed domains. */
	injectHosts: string[];
	/** True when a value is stored on the server. */
	hasValue: boolean;
	/** Last 4 characters, for recognition only. */
	hint: string;
}

export interface CredentialInput {
	name: string;
	mode: CredentialMode;
	injectHosts: string[];
	/** New value. Omit (or leave empty) to keep the stored one. */
	value?: string;
}

/**
 * What happens to files no rule mentions. Sandboxes differ here more than anywhere else:
 * sandbox-runtime lets the agent read them, all others hide them.
 */
export type ReadMode =
	/** Not decided: whatever the sandbox does by itself. */
	| 'auto'
	/** Hidden, except system folders and the paths the agent is given. */
	| 'listed'
	/** Readable, except the hidden paths. A sandbox that shows less is fine. */
	| 'open';

/** What the agent may do with a folder. */
export type FileAccess = 'none' | 'read' | 'read-write';

/** A path and how much the agent may do there, until a path inside it says otherwise. */
export interface PathRule {
	path: string;
	access: FileAccess;
}

export interface FilesystemConfig {
	/** The project folder. With `none` the agent starts in an empty folder of its own. */
	project: FileAccess;
	reads: ReadMode;
	/** Extra host paths the agent may write. */
	readWrite: string[];
	/** Paths the agent may NOT read, whatever `reads` says. */
	denyRead: string[];
	/** Extra paths the agent may read, also inside a denied region. */
	allowRead: string[];
	/** Paths the agent may never write, even inside writable folders. */
	denyWrite: string[];
}

/** What the agent may reach on the network. */
export type NetworkMode =
	/** Only the allowed domains. */
	| 'limited'
	/** Any website. */
	| 'open'
	/** Nothing at all. */
	| 'none';

export interface NetworkConfig {
	mode: NetworkMode;
	/** Domains the agent may connect to. Wildcards like `*.example.com` are allowed. */
	allowedDomains: string[];
	/** Always blocked, even if matched by an allowed wildcard. */
	deniedDomains: string[];
	/** Add the common package registries (npm, PyPI, crates.io, Go proxy, GitHub). */
	packageManagers: boolean;
	/** Add the endpoints the selected agent needs to reach its model API. */
	harnessDefaults: boolean;
	/** Allow the agent to open local ports (dev servers). */
	allowLocalBinding: boolean;
}

/** Id of a sandbox. Built-in ones and any added by a plugin (see `plugins/api.ts`). */
export type SandboxBackendId = string;

/** Which sandbox an environment asks for. `auto` prefers srt and uses nono when srt cannot run. */
export type SandboxChoice = string;

/** How often the agent stops to ask when it is started from a terminal. */
export type ApprovalMode =
	/** Ask before editing files or running commands. */
	| 'ask'
	/** Edit files freely, ask before running commands. */
	| 'edits'
	/** Never ask: the sandbox is the boundary. */
	| 'auto';

/** Where the sandbox policy comes from. */
export type PolicyFileMode =
	/** Use <workspace>/.srt-settings.json, else ~/.srt-settings.json, else the form. */
	| 'auto'
	/** Use the file at `path` (it must exist). */
	| 'custom'
	/** Always use the environment form. */
	| 'off';

export type PolicyFileSource = 'project' | 'global' | 'custom';

export interface PolicyFileConfig {
	mode: PolicyFileMode;
	/** Custom file path (absolute, ~/…, or relative to the workspace). */
	path: string;
	/** Add the agent's config folders and model API domains on top of the file. */
	addAgentNeeds: boolean;
}

export interface PolicyCandidate {
	source: PolicyFileSource;
	path: string;
	exists: boolean;
}

export interface EnvironmentView {
	id: string;
	name: string;
	/** Host folder the agent works in. */
	workspace: string;
	harness: HarnessId;
	model: string;
	sandbox: SandboxChoice;
	/** Settings only this sandbox understands (image, ports, …), by option id. */
	sandboxOptions: Record<string, string>;
	approval: ApprovalMode;
	filesystem: FilesystemConfig;
	network: NetworkConfig;
	policyFile: PolicyFileConfig;
	credentialManager: CredentialManagerId;
	/** Settings only this credential manager understands, by option id. */
	credentialManagerOptions: Record<string, string>;
	credentialSource: KeySourceId;
	/** Settings only this source understands, by option id. */
	credentialSourceOptions: Record<string, string>;
	credentials: CredentialView[];
	createdAt: string;
	updatedAt: string;
}

export interface EnvironmentInput {
	name: string;
	workspace: string;
	harness: HarnessId;
	model: string;
	sandbox: SandboxChoice;
	/** Settings only this sandbox understands (image, ports, …), by option id. */
	sandboxOptions: Record<string, string>;
	approval: ApprovalMode;
	filesystem: FilesystemConfig;
	network: NetworkConfig;
	policyFile: PolicyFileConfig;
	credentialManager: CredentialManagerId;
	/** Settings only this credential manager understands, by option id. */
	credentialManagerOptions: Record<string, string>;
	credentialSource: KeySourceId;
	/** Settings only this source understands, by option id. */
	credentialSourceOptions: Record<string, string>;
	credentials: CredentialInput[];
}

/** Why an entry is in the effective policy. */
export type AccessSource = 'workspace' | 'you' | 'agent' | 'packages' | 'default' | 'runtime' | 'file';

export interface AccessEntry {
	value: string;
	source: AccessSource;
	note?: string;
}

/** The effective, compiled view of what an agent in this environment can and cannot touch. */
export interface AccessReport {
	/** The sandbox that enforces these rules. */
	sandbox: {
		id: SandboxBackendId;
		label: string;
		/** Why this one (the environment asked for it, or auto picked it). */
		reason: string;
		kind: SandboxKind;
		/** False when the agent has a home folder of its own, so your logins and settings are not there. */
		usesHostHome: boolean;
		/** What the generated settings are called, e.g. "nono profile". */
		settingsLabel: string;
		/** True when chats in the browser can run in this sandbox. */
		chat: boolean;
		/** True when "Run checks" works for this sandbox. */
		canProbe: boolean;
	};
	filesystem: {
		/** What the agent may do with the project folder. */
		project: FileAccess;
		/** What really happens to files no rule mentions. */
		reads: 'listed' | 'open' | 'unknown';
		readWrite: AccessEntry[];
		/** Extra read-only grants. Only used by sandboxes where reads are an allow-list (nono). */
		readOnly: AccessEntry[];
		readOnlyNote: string;
		denyRead: AccessEntry[];
		allowRead: AccessEntry[];
		denyWrite: AccessEntry[];
	};
	network: {
		mode: NetworkMode;
		allowed: AccessEntry[];
		denied: AccessEntry[];
		localBinding: boolean;
		note: string;
	};
	credentials: {
		direct: AccessEntry[];
		masked: AccessEntry[];
		missing: AccessEntry[];
		/** Set when a credential manager handles the keys. */
		manager?: { id: CredentialManagerId; label: string; note: string };
	};
	/** Where the rules come from. */
	policy: {
		source: 'form' | PolicyFileSource;
		/** Path of the policy file in use. */
		path?: string;
		/** Top-level settings from the file that are passed through unchanged. */
		otherKeys: string[];
	};
	/** Hash of the effective sandbox settings. Changes whenever the sandbox would change. */
	hash: string;
	/** Set when the sandbox must not start (an invalid policy file, a rule the sandbox cannot enforce). */
	blocked: string | null;
	/** Raw settings handed to the sandbox, whatever form it takes (secrets are never included). */
	rawSettings: unknown;
	warnings: string[];
}

export interface PolicyFileState {
	mode: PolicyFileMode;
	candidates: PolicyCandidate[];
	active: (PolicyCandidate & { content: string; errors: string[] }) | null;
	/** A starting point built from the environment form, for creating a new file. */
	starter: string;
	/** Hash of the effective sandbox settings (same as AccessReport.hash). */
	hash: string;
}

export interface HarnessInfo {
	id: HarnessId;
	label: string;
	vendor: string;
	homepage?: string;
	defaultModel: string;
	models: string[];
	binary: string;
	installHint: string;
	credentialEnv: string[];
	domains: string[];
	writePaths: string[];
	notes?: string;
	/** Where the agent itself is found on this machine. A container or microVM has its own copy. */
	installed: boolean;
	/** True when Serebro can chat with it in the browser. Every agent can be started from a terminal. */
	chat: boolean;
	/** Approval modes its command line supports. */
	approvals: ApprovalMode[];
	/** True when Serebro can read and change the agent's own settings file. */
	hasSettings: boolean;
	/** Set for an agent that came from a plugin: the plugin's file name. */
	plugin?: string;
}

/** The kind of wall around the agent, from lightest to strongest. */
export type SandboxKind = 'process' | 'container' | 'microvm' | 'cloud';

export type Support = 'yes' | 'partial' | 'no';
export interface Capability {
	support: Support;
	note?: string;
}

/** What sandboxes have in common, in the order the UI shows them. */
export const CAPABILITIES = [
	['write', 'Limit writes', 'The agent can write only to the folders you list.'],
	['reads', 'Limit reads', 'The agent can read only system folders and what you list. The rest of this machine is hidden.'],
	['hide', 'Hide files', 'Hide a file or folder that sits inside one the agent can use, such as .env.'],
	['protect', 'Protect files', 'Make a file read-only inside a folder the agent can write.'],
	['offline', 'Network off', 'Cut the agent off from the network completely.'],
	['domains', 'Limit websites', 'Allow only the domains you list.'],
	['masking', 'Mask keys', 'The agent sees a placeholder and the sandbox adds the real key on the way out.'],
	['ports', 'Local ports', 'Run a dev server inside the sandbox.'],
	['home', 'Uses your logins', 'The agent sees its own config folder on this machine, so existing logins and settings work.']
] as const;
export type CapabilityId = (typeof CAPABILITIES)[number][0];

/**
 * How a sandbox behaves where no rule says anything. Two sandboxes can enforce the same rules
 * and still differ here, so this is what a switch has to point out. In each, the first value
 * gives the agent less. `access` marks the ones that change what the agent can get at.
 */
export const TRAITS = {
	reads: { label: 'Files you did not list', access: true, values: { listed: 'hidden, except system folders', open: 'readable, except what you hide' } },
	home: { label: 'Your logins and agent settings', access: true, values: { own: 'not there: the agent has its own home folder', host: "the agent's config folder on this machine is shared" } },
	processes: { label: 'Other running programs', access: true, values: { hidden: 'hidden', visible: 'visible, by name and command line' } },
	lan: { label: 'Other devices on your network', access: true, values: { blocked: 'blocked', reachable: 'reachable' } },
	project: { label: 'Your project', access: false, values: { copy: 'a copy: you bring the changes back yourself', live: 'your real files' } },
	tools: { label: 'Programs the agent can use', access: false, values: { image: 'only those in its image', host: 'the ones installed on this machine' } }
} as const;
export type TraitId = keyof typeof TRAITS;
export type Traits = { [K in TraitId]?: keyof (typeof TRAITS)[K]['values'] };

export interface SandboxOption {
	id: string;
	label: string;
	help?: string;
	type: 'text' | 'select' | 'boolean';
	/** Value used when the environment does not set one. Booleans are "true" or "". */
	default: string;
	placeholder?: string;
	choices?: Array<{ value: string; label: string }>;
}

export interface SystemCheck {
	name: string;
	ok: boolean;
	detail: string;
	fix?: string;
}

export interface SandboxBackendInfo {
	id: SandboxBackendId;
	label: string;
	vendor: string;
	homepage: string;
	kind: SandboxKind;
	/** One sentence: what it is and when to pick it. */
	summary: string;
	capabilities: Record<CapabilityId, Capability>;
	traits: Traits;
	/** How a credential manager can handle keys for it. Null when it cannot. See `SandboxPlugin.keyProxy`. */
	pairs: 'own-filter' | 'only-way-out' | null;
	options: SandboxOption[];
	/** Things worth knowing before you use it. */
	quirks: string[];
	/** True when it reads sandbox-runtime policy files. */
	policyFiles: boolean;
	chat: boolean;
	/** What its own config is called, when Serebro can import one. */
	imports?: string;
	/** How far the adapter has been exercised. */
	verified: 'run' | 'config' | 'docs';
	/** Set for a sandbox that came from a plugin: the plugin's file name. */
	plugin?: string;
	/** True when everything this sandbox needs is installed. */
	available: boolean;
	/** True for the one `auto` picks on this machine. */
	preferred: boolean;
	/**
	 * Set when the sandbox starts only in a reduced form on this machine. It can still be
	 * chosen by name, but `auto` prefers another sandbox when one is available.
	 */
	limited?: string;
	checks: SystemCheck[];
}

/** Something that keeps keys away from the agent and works together with a sandbox. */
export interface CredentialManagerInfo {
	id: CredentialManagerId;
	label: string;
	vendor: string;
	homepage: string;
	summary: string;
	/** True when it can mask keys, false when it only looks them up. */
	masks: boolean;
	/** Settings for masking. */
	options: SandboxOption[];
	/** Set when it can look keys up. */
	source?: { summary: string; options: SandboxOption[] };
	quirks: string[];
	verified: 'run' | 'config' | 'docs';
	available: boolean;
	checks: SystemCheck[];
	plugin?: string;
}

/** A sandbox Serebro knows about but has no adapter for, with the reason. */
export interface CatalogEntry {
	name: string;
	homepage: string;
	kind: string;
	why: string;
}

/** What loading one plugin file did. */
export interface PluginStatus {
	file: string;
	sandboxes: string[];
	harnesses: string[];
	credentialManagers?: string[];
	error?: string;
}

/** Whether a sandbox could enforce an environment as it is set up now. */
export interface SandboxFit {
	id: SandboxBackendId;
	label: string;
	available: boolean;
	ok: boolean;
	/** Why not, when `ok` is false. */
	reason?: string;
}

/** Changes to an environment. Applied with `applyPatch` (patch.ts). */
export interface EnvironmentPatch {
	filesystem?: Partial<FilesystemConfig>;
	network?: Partial<NetworkConfig>;
	policyFile?: Partial<PolicyFileConfig>;
	credentialManager?: CredentialManagerId;
	keyModes?: Record<string, CredentialMode>;
	dropKeys?: string[];
}

export interface DifferenceChoice {
	label: string;
	/** What picking it does to the agent's access. */
	effect: 'looser' | 'stricter' | 'same';
	patch: EnvironmentPatch;
}

/** One thing that is not the same after a switch. */
export interface Difference {
	/** Stable while the form is edited, so a dismissed one stays dismissed. */
	id: string;
	kind:
		/** The environment cannot start until this is settled. */
		| 'blocked'
		/** The agent can do more than before. */
		| 'looser'
		/** The agent can do less than before. */
		| 'stricter'
		/** Works differently. */
		| 'note';
	title: string;
	before?: string;
	after?: string;
	choices: DifferenceChoice[];
	link?: { href: string; label: string };
}

/** What an environment had before, for comparing. */
export interface SwitchFrom {
	sandbox: SandboxChoice;
	harness: HarnessId;
	sandboxOptions: Record<string, string>;
	policyFile: PolicyFileConfig;
}

export interface SwitchReview {
	from: { sandbox: string; harness: string };
	to: { sandbox: string; harness: string };
	differences: Difference[];
	/** The rules in the new sandbox's own format. No secrets. Null while it cannot start. */
	exported: { label: string; content: string } | null;
}

/** How to start an environment outside Serebro. */
export interface LaunchView {
	/** The one line to run. Null until the files have been written. */
	script: string | null;
	/** True when the files on disk were made from older settings. */
	stale: boolean;
	/** What the script does, as you would type it yourself. Secrets appear only as variable names. */
	steps: Array<{ title: string; command: string }>;
	/** Files the script uses. The one with secret values is listed without its content. */
	files: Array<{ path: string; content: string | null }>;
	notes: string[];
}

/** Rules read from a sandbox's own config, in Serebro's terms. */
export interface ImportedRules {
	workspace?: string;
	filesystem: Omit<FilesystemConfig, 'project'>;
	network: Pick<NetworkConfig, 'mode' | 'allowedDomains' | 'deniedDomains' | 'allowLocalBinding'>;
	credentials: Array<{ name: string; mode: CredentialMode; injectHosts: string[] }>;
	options: Record<string, string>;
	/** Settings Serebro has no equivalent for. They are not imported. */
	ignored: string[];
}

export interface McpServerView {
	name: string;
	transport: 'stdio' | 'http' | 'sse';
	/** Command line or address. */
	target: string;
	/** Names of the variables and headers it sets. Values never leave the server. */
	envNames: string[];
	headerNames: string[];
	enabled: boolean;
}

/** A coding agent's own settings, read from its config files. */
export interface HarnessSettingsView {
	files: Array<{ path: string; exists: boolean; what: string }>;
	/** Undefined when the agent keeps no such setting; null when it is not set. */
	model?: string | null;
	approval?: { value: ApprovalMode | null; raw: string | null; choices: ApprovalMode[] };
	mcp?: McpServerView[];
	/** Changes whenever the files do. Sent back with an edit so a newer change is never overwritten. */
	hash: string;
	error?: string;
}

export interface SystemStatus {
	platform: string;
	/** True when at least one sandbox can run. */
	ready: boolean;
	/** Checks to show: those of the sandbox `auto` picks, plus general ones. */
	checks: SystemCheck[];
	sandboxes: SandboxBackendInfo[];
	credentialManagers: CredentialManagerInfo[];
	plugins: PluginStatus[];
	pluginDir: string;
	harnesses: HarnessInfo[];
	dataDir: string;
}

export interface SessionView {
	id: string;
	environmentId: string;
	title: string;
	harness: HarnessId;
	model: string;
	/** Harness-native session id, used to resume the agent's own context. */
	agentSessionId?: string;
	createdAt: string;
	updatedAt: string;
}

export interface ProbeResult {
	name: string;
	command: string;
	expect: 'allowed' | 'blocked';
	outcome: 'allowed' | 'blocked';
	pass: boolean;
	output: string;
}

// ---------- baseline ----------

/** What the agent gets of a key. */
export type KeyAccess = 'none' | 'masked' | 'full';

/**
 * The least an environment has to live up to, as a file that can be passed around: one level for
 * each area, and exceptions. It names no agent, sandbox or project, and never holds a key.
 */
export interface Baseline {
	version: 1;
	name?: string;
	files: {
		/** The project folder. */
		access: FileAccess;
		/** Files outside the project that `paths` does not mention. */
		elsewhere: 'none' | 'read';
		/** Exceptions, as deep as you like. The deepest one around a file decides about it. */
		paths: PathRule[];
	};
	network: {
		access: 'off' | 'on';
		/** Open even when the network is off. */
		allow: string[];
		/** Closed even when the network is on. */
		block: string[];
		/** Whichever sites the agent needs to reach its model. */
		modelApi: boolean;
		packages: boolean;
		localPorts: boolean;
	};
	credentials: {
		access: KeyAccess;
		/** Keys that are treated differently, or that everybody needs. */
		keys: Array<{ name: string; access: KeyAccess; hosts: string[] }>;
	};
}

/** The baseline in Serebro's own rules, for a new environment. */
export interface BaselineStart {
	name?: string;
	/** Set when the file cannot be read. The rules are then fully locked down. */
	error?: string;
	filesystem: FilesystemConfig;
	network: NetworkConfig;
	credentials: Array<{ name: string; mode: CredentialMode; injectHosts: string[] }>;
	/** What keys get that the baseline does not name. */
	keys: KeyAccess;
}
