// The shapes coding agents use for MCP servers in their settings files, each with a reader
// and a writer, so a server can be copied from any agent to any other.

import type { HarnessSettings, McpServer } from '../plugins/api.ts';

type Codec = Pick<NonNullable<HarnessSettings['mcp']>, 'read' | 'write'>;
type Raw = Record<string, unknown>;

const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
const map = (v: unknown) =>
	typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) : undefined;
const some = <T extends object>(v: T | undefined) => (v && Object.keys(v).length ? v : undefined);
/** Leave out what is not set, so files stay as short as a person would write them. */
const tidy = (o: Raw) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function stdio(name: string, v: Raw, enabled = true): McpServer {
	return { name, transport: 'stdio', command: text(v.command) ?? '', args: list(v.args) ?? [], env: map(v.env) ?? {}, enabled };
}
const remote = (name: string, transport: 'http' | 'sse', url: unknown, headers: unknown, enabled = true): McpServer => ({
	name,
	transport,
	url: text(url) ?? '',
	headers: map(headers) ?? {},
	enabled
});

/** `{ command, args, env }`, or `{ type: "http" | "sse", url, headers }`. Claude Code, Copilot, Droid, Pi, Amp, Crush. */
export function standard(opts: { stdioType?: string; extra?: Raw; disabledKey?: 'disabled' | 'enabled' } = {}): Codec {
	return {
		read(name, v) {
			const enabled = opts.disabledKey === 'disabled' ? v.disabled !== true : opts.disabledKey === 'enabled' ? v.enabled !== false : true;
			return v.url !== undefined ? remote(name, v.type === 'sse' ? 'sse' : 'http', v.url, v.headers, enabled) : stdio(name, v, enabled);
		},
		write(s) {
			const off = s.enabled || !opts.disabledKey ? {} : { [opts.disabledKey]: opts.disabledKey === 'disabled' };
			return s.transport === 'stdio'
				? tidy({ type: opts.stdioType, command: s.command, args: s.args ?? [], env: some(s.env), ...opts.extra, ...off })
				: tidy({ type: s.transport, url: s.url, headers: some(s.headers), ...opts.extra, ...off });
		}
	};
}

/** Gemini CLI and Qwen Code: `httpUrl` is streamable HTTP and `url` is SSE. */
export const gemini: Codec = {
	read: (name, v) => (v.httpUrl !== undefined ? remote(name, 'http', v.httpUrl, v.headers) : v.url !== undefined ? remote(name, 'sse', v.url, v.headers) : stdio(name, v)),
	write: (s) =>
		s.transport === 'stdio'
			? tidy({ command: s.command, args: s.args ?? [], env: some(s.env) })
			: tidy({ [s.transport === 'http' ? 'httpUrl' : 'url']: s.url, headers: some(s.headers) })
};

/** Codex and Grok Build keep them in TOML and only know streamable HTTP. */
export function toml(headersKey: 'http_headers' | 'headers'): Codec {
	return {
		read: (name, v) => (v.url !== undefined ? remote(name, 'http', v.url, v[headersKey], v.enabled !== false) : stdio(name, v, v.enabled !== false)),
		write(s) {
			if (s.transport === 'sse') throw new Error(`${s.name} uses SSE, which this agent does not support`);
			const off = s.enabled ? {} : { enabled: false };
			return s.transport === 'stdio'
				? tidy({ command: s.command, args: s.args ?? [], env: some(s.env), ...off })
				: tidy({ url: s.url, [headersKey]: some(s.headers), ...off });
		}
	};
}

/** OpenCode: one `command` list, and `environment` for the variables. */
export const opencode: Codec = {
	read(name, v) {
		if (v.url !== undefined) return remote(name, 'http', v.url, v.headers, v.enabled !== false);
		const [command = '', ...args] = Array.isArray(v.command) ? v.command.map(String) : [text(v.command) ?? ''];
		return { name, transport: 'stdio', command, args, env: map(v.environment) ?? {}, enabled: v.enabled !== false };
	},
	write: (s) =>
		s.transport === 'stdio'
			? tidy({ type: 'local', command: [s.command ?? '', ...(s.args ?? [])], environment: some(s.env), enabled: s.enabled })
			: tidy({ type: 'remote', url: s.url, headers: some(s.headers), enabled: s.enabled })
};

/** goose calls them extensions, and mixes them with its own built-in ones. */
export const goose: Codec = {
	read(name, v) {
		const enabled = v.enabled !== false;
		if (v.uri !== undefined) return remote(name, 'http', v.uri, v.headers, enabled);
		return { ...stdio(name, { command: v.cmd, args: v.args, env: v.envs }, enabled) };
	},
	write(s) {
		if (s.transport === 'sse') throw new Error(`${s.name} uses SSE, which goose does not support`);
		const base = { name: s.name, enabled: s.enabled, timeout: 300 };
		return s.transport === 'stdio'
			? { type: 'stdio', ...base, cmd: s.command, args: s.args ?? [], envs: s.env ?? {} }
			: { type: 'streamable_http', ...base, uri: s.url, headers: s.headers ?? {} };
	}
};
