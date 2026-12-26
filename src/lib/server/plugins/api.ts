// The three interfaces Serebro is built from.
//
//   SandboxPlugin             turns Serebro's rules into one sandbox's own settings and command line
//   HarnessPlugin             describes one coding agent: what it needs, how to start it, where its settings are
//   CredentialManagerPlugin   keeps keys away from the agent, in front of any sandbox that lets it
//
// Every sandbox works with every agent because neither knows about the other: a sandbox is
// handed a list of paths, domains, variables and a command, and an agent only fills those in.
// The built-in adapters use exactly these interfaces, and so do plugins (see load.ts).
//
// The one rule an adapter must follow: a restriction it cannot enforce goes in
// `unenforceable`, which stops the environment from starting. It is never dropped quietly.

import type { AnyTextAdapter } from '@tanstack/ai';
import type {
	AccessEntry,
	ApprovalMode,
	Capability,
	CapabilityId,
	ImportedRules,
	NetworkMode,
	SandboxKind,
	SandboxOption,
	SystemCheck,
	Traits
} from '#lib/types.ts';

// ---------- sandboxes ----------

export interface SandboxSpec {
	/** A name that is unique to the environment and safe everywhere: letters, digits and hyphens. */
	name: string;
	platform: NodeJS.Platform;
	/**
	 * Absolute path of the folder the agent starts in: the project, or an empty folder when the project
	 * is not shared. Whether it is writable is up to `files`, like for any other path.
	 */
	workspace: string;
	home: string;
	/** Private temp folder on this machine. Only sandboxes that share this machine's files use it. */
	tmpDir: string;
	/** Folder for the adapter's generated files. */
	dir: string;
	/** A shell file with every variable, keys included. Only the launch script may use it: it is written next to that script. */
	envFile: string;
	files: {
		/** `listed`: hide everything that is not a system folder or listed here. Only set for a sandbox that says it can (`capabilities.reads`). */
		reads: 'default' | 'listed';
		readWrite: AccessEntry[];
		denyRead: AccessEntry[];
		/** Paths the agent may read even though they are inside a hidden one. */
		allowRead: AccessEntry[];
		denyWrite: AccessEntry[];
	};
	network: { mode: NetworkMode; allowed: string[]; denied: string[]; localPorts: boolean };
	credentials: {
		/** Variables the agent gets with their real value. */
		direct: string[];
		/** Variables that must hold a placeholder. An empty host list means every allowed domain. */
		masked: Array<{ name: string; hosts: string[] }>;
	};
	/** Variables without secrets. */
	env: Record<string, string>;
	/** The agent. `argv` starts it in a terminal. */
	harness: HarnessPlugin;
	argv: string[];
	/** Values of the plugin's `options`, with defaults filled in. */
	options: Record<string, string>;
	/** sandbox-runtime policy file in use. Only set for plugins with `policyFiles`. */
	policyFile?: Record<string, any>;
	/** The machine's own HTTP proxy, when it has one. */
	upstreamProxy: { hostPort?: string; hasCredentials: boolean };
	/**
	 * Set when a credential manager's proxy sits in front of this sandbox. Its address is only
	 * known at the start: the commands in the plan can use "$SEREBRO_KEY_PROXY" (host:port) for it,
	 * and find the usual HTTPS_PROXY and CA variables set. Only for plugins with `keyProxy`.
	 */
	keyProxy?: {
		/** Folder with its certificates. The agent must be able to read it. */
		certDir: string;
		/** Variables that hold a placeholder. A sandbox that starts without variables has to pass them on. */
		names: string[];
	};
	/** The real location of a path: `~` expanded, relative to the workspace, symlinks followed. */
	resolve(p: string): string;
	/** The same, but the last part is not followed when it is a symlink. */
	locate(p: string): string;
	stat(p: string): 'file' | 'dir' | 'other' | null;
	which(binary: string): string | null;
}

export interface GeneratedFile {
	name: string;
	content: string;
}

export interface SandboxPlan {
	/** What the UI shows as the raw settings. */
	settings: unknown;
	/** Files to write to `spec.dir`. The first is the settings file. */
	files: GeneratedFile[];
	/** Restrictions this sandbox cannot enforce. Any entry stops the environment from starting. */
	unenforceable: string[];
	/** Other reasons it cannot start. */
	blocks?: string[];
	warnings?: string[];
	/** Grants that were asked for but not given. They are taken out of the access report. */
	dropped?: string[];
	/** Writable paths the sandbox shares whether you ask or not. */
	readWrite?: AccessEntry[];
	/** Read-only grants the adapter added itself. */
	readOnly?: AccessEntry[];
	/** Protected paths the adapter added itself. */
	denyWrite?: AccessEntry[];
	/** One or two sentences: what happens with every path that is not listed. */
	filesNote: string;
	networkNote?: string;
	/** Folders on this machine to create before a run. */
	createDirs?: string[];
	/** Paths that must still be missing when the sandbox starts, because a rule about them needs them to exist. */
	mustBeMissing?: string[];
	/**
	 * Start of a shell command that runs one command inside, without a terminal. The command is
	 * appended as a single quoted `sh` script. Enables "Run checks".
	 */
	exec?: string;
	/** Commands for a terminal. `run` starts the agent; extra arguments are appended to it. */
	launch: {
		setup?: Array<{ title: string; command: string }>;
		run: string;
		/** Said next to the command, e.g. how to get changes back. */
		notes?: string[];
	};
}

export interface SandboxPlugin {
	id: string;
	label: string;
	vendor: string;
	homepage: string;
	kind: SandboxKind;
	platforms: NodeJS.Platform[];
	/** One sentence: what it is and when to pick it. */
	summary: string;
	capabilities: Record<CapabilityId, Capability>;
	/** What it does where no rule says anything. Shown when an environment moves to or from it. Leave out what you do not know. */
	traits?: Traits | ((platform: NodeJS.Platform) => Traits);
	/**
	 * How it can be paired with a credential manager, if at all. A manager's proxy runs on this
	 * machine and can reach any address, this machine's localhost included. So something must decide
	 * which requests get to it or through it:
	 *
	 * - `own-filter`: the sandbox's own proxy filters, and passes what it lets through on to
	 *   `SandboxSpec.keyProxy`.
	 * - `only-way-out`: the manager filters. The sandbox must then make sure that `SandboxSpec.keyProxy`
	 *   is the only thing the agent can connect to, by enforcement and not by setting HTTPS_PROXY.
	 *   This also gives a sandbox that can only turn the network on or off a list of websites.
	 */
	keyProxy?: 'own-filter' | 'only-way-out';
	/**
	 * Set to true when `compile` can share `SandboxSpec.workspace` read-only: it is then in
	 * `files.allowRead` and not in `files.readWrite`. Without this, such an environment does not start.
	 */
	readOnlyProject?: boolean;
	options?: SandboxOption[];
	quirks?: string[];
	/** What its generated settings are called in the UI. */
	settingsLabel: string;
	/** `run`: started for real. `config`: its own validator accepts the output. `docs`: written from its documentation. */
	verified?: 'run' | 'config' | 'docs';
	/** True when it reads sandbox-runtime policy files. */
	policyFiles?: boolean;
	/** What must be installed, and whether it is. */
	checks(platform: NodeJS.Platform): SystemCheck[];
	/** Why it only half works on this machine, if so. */
	limit?(platform: NodeJS.Platform, checks: SystemCheck[]): string | undefined;
	/** Pure apart from looking at the disk: the same spec always gives the same plan. */
	compile(spec: SandboxSpec): SandboxPlan;
	/** Ask the sandbox itself whether it accepts the plan. Returns its complaint, or null. */
	preflight?(plan: SandboxPlan): Promise<string | null>;
	/** Tidy up before a run, e.g. remove old records. */
	beforeRun?(dir: string): void;
	/** True when chats in the browser may use the plan's `exec` to run the agent. Needs this machine's own files and paths. */
	chat?: boolean;
	/** Reads the sandbox's own config back into Serebro's terms. Throws with a readable message. */
	import?: { label: string; parse(text: string): ImportedRules };
}

// ---------- credential managers ----------

export interface CredentialSpec {
	/** Folder for the generated files. The agent can never see it. */
	dir: string;
	/** Folder to put certificates in, one new folder per run. The agent can read it. */
	certDir: string;
	/** The keys to mask. Each has `file` or `lookUp`. */
	keys: Array<{
		name: string;
		/** Where the real value may be sent. Never empty. */
		hosts: string[];
		/** File that holds the value, when it is saved in Serebro. */
		file?: string;
		/** Otherwise, a script that prints the value when it is given the name. Run it with /bin/sh. */
		lookUp?: string;
	}>;
	/** Variables the agent gets with their real value. They are in the environment already and must stay there. */
	direct: string[];
	options: Record<string, string>;
	/** Set when the manager must filter: let requests to these hosts through and refuse all others. Only for plugins with `filters`. */
	network?: { allowed: string[]; denied: string[] };
	/** True when this machine reaches the internet through a proxy of its own. */
	behindProxy: boolean;
	/** Real locations of the folders and files the agent can write. */
	writable: string[];
	resolve(p: string): string;
	stat(p: string): 'file' | 'dir' | 'other' | null;
	which(binary: string): string | null;
}

/** Looking up keys that have no value saved in Serebro. */
export interface KeySourceSpec {
	options: Record<string, string>;
	/** Real locations of the folders and files the agent can write. A file with the instructions must not be in one. */
	writable: string[];
	resolve(p: string): string;
	stat(p: string): 'file' | 'dir' | 'other' | null;
}

export interface KeySourcePlan {
	/** Shell commands that print the value of the variable named in `$1`, and fail when there is none. They run on this machine, outside the sandbox. */
	print: string;
	blocks?: string[];
	warnings?: string[];
	/** Its own files the agent must not read. */
	denyRead?: AccessEntry[];
}

export interface CredentialPlan {
	files: GeneratedFile[];
	/** Reasons it cannot start. */
	blocks?: string[];
	warnings?: string[];
	/**
	 * Start of a shell command that runs the command after it, which will be the sandbox, with
	 * placeholders in place of the keys and HTTPS_PROXY pointing at the manager. It also sets
	 * SEREBRO_KEY_PROXY to the manager's host:port on this machine, and SSL_CERT_FILE and the like
	 * to a file `all.pem` in a folder of this run in `certDir`.
	 */
	wrap: string;
	/** Its own files the agent must not read. */
	denyRead?: AccessEntry[];
	/** One or two sentences for the access panel. */
	note: string;
}

export interface CredentialManagerPlugin {
	id: string;
	label: string;
	vendor: string;
	homepage: string;
	summary: string;
	quirks?: string[];
	verified?: 'run' | 'config' | 'docs';
	checks(platform: NodeJS.Platform): SystemCheck[];
	/** Settings for masking. */
	options?: SandboxOption[];
	/** True when its proxy can refuse every host that is not in `CredentialSpec.network`. Needed to pair with an `only-way-out` sandbox. */
	filters?: boolean;
	/** Masks keys with a proxy. Leave it out if it cannot. Pure apart from looking at the disk. Never gets a key's value, only the file it is in. */
	compile?(spec: CredentialSpec): CredentialPlan;
	/** Looks up keys, for example in a vault. Works with every sandbox and every way of masking. Has this, `compile`, or both. */
	source?: { summary: string; options?: SandboxOption[]; compile(spec: KeySourceSpec): KeySourcePlan };
}

// ---------- coding agents ----------

export type SettingsFormat = 'json' | 'toml' | 'yaml';

/** An MCP server, independent of any agent's file format. */
export interface McpServer {
	name: string;
	transport: 'stdio' | 'http' | 'sse';
	command?: string;
	args?: string[];
	env?: Record<string, string>;
	url?: string;
	headers?: Record<string, string>;
	enabled: boolean;
}

export interface HarnessSettings {
	/** The agent's own user settings file. */
	file: string;
	/** Other places it may be. The first that exists is used. */
	alternatives?: string[];
	format: SettingsFormat;
	model?: { path: string[] };
	approval?: { path: string[]; values: Partial<Record<ApprovalMode, string>> };
	mcp?: {
		/** Set when MCP servers live in another file. */
		file?: string;
		format?: SettingsFormat;
		path: string[];
		/** False for entries under `path` that are something else. */
		is?(value: Record<string, unknown>): boolean;
		read(name: string, value: Record<string, unknown>): McpServer;
		write(server: McpServer): Record<string, unknown>;
	};
}

export interface HarnessPlugin {
	id: string;
	label: string;
	vendor: string;
	homepage?: string;
	/** Program to start in a terminal. */
	binary: string;
	installHint: string;
	/** How to put it in a container image. Without this, containers need an image that has it. */
	install?: { npm: string[] } | { run: string[] };
	defaultModel: string;
	models: string[];
	/** Variables that hold its API key. */
	credentialEnv: string[];
	/** Hosts it needs to reach its model. */
	domains: string[];
	/** Its own config and session files. */
	writePaths: string[];
	/** Variables without secrets that are always set. */
	env?: Record<string, string>;
	notes?: string;
	approvals: ApprovalMode[];
	/** Arguments for a terminal session. `model` is undefined when the agent should use its own default. */
	args(opts: { model?: string; approval: ApprovalMode }): string[];
	/** Variables for a terminal session, when the agent takes these settings that way instead. */
	launchEnv?(opts: { model?: string; approval: ApprovalMode }): Record<string, string>;
	/** What a sandbox with a fixed set of agents calls this one, by sandbox id. */
	sandboxNames?: Record<string, string>;
	settings?: HarnessSettings;
	/** Chatting in the browser, through a TanStack AI adapter. */
	chat?: {
		/** Program the chat adapter starts, when it is not `binary`. */
		binary?: string;
		/** Event that carries the agent's own session id. */
		sessionEvent: string;
		createAdapter(model: string): AnyTextAdapter;
	};
}

/** What a plugin file exports: this object, or a function that is given Serebro's helpers and returns it. */
export interface SerebroPlugin {
	sandboxes?: SandboxPlugin[];
	harnesses?: HarnessPlugin[];
	credentialManagers?: CredentialManagerPlugin[];
}
