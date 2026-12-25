// The two interfaces Serebro is built from.
//
//   SandboxPlugin   turns Serebro's rules into one sandbox's own settings and command line
//   HarnessPlugin   describes one coding agent: what it needs, how to start it, where its settings are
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
	SystemCheck
} from '#lib/types.ts';

// ---------- sandboxes ----------

export interface SandboxSpec {
	/** A name that is unique to the environment and safe everywhere: letters, digits and hyphens. */
	name: string;
	platform: NodeJS.Platform;
	/** Absolute path of the project folder. */
	workspace: string;
	home: string;
	/** Private temp folder on this machine. Only sandboxes that share this machine's files use it. */
	tmpDir: string;
	/** Folder for the adapter's generated files. */
	dir: string;
	/** A shell file with every variable, keys included. Only the launch script may use it: it is written next to that script. */
	envFile: string;
	files: {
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
}
