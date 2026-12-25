// Reading and changing the coding agents' own settings files.
//
// Values of variables and headers are never sent to the browser: they are often keys. Copying
// an MCP server from one agent to another happens here, on the server, for the same reason.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Effect, Semaphore } from 'effect';
import type { ApprovalMode, HarnessSettingsView, McpServerView } from '#lib/types.ts';
import { DATA_DIR } from '../config.ts';
import { Conflict, FileSystemError, InvalidInput } from '../errors.ts';
import type { HarnessPlugin, HarnessSettings, McpServer, SettingsFormat } from '../plugins/api.ts';
import { findHarness } from '../plugins/registry.ts';
import { expandHome, hashText } from '../policy-file.ts';
import type { HarnessSettingsBody } from '../schemas.ts';
import * as formats from './formats.ts';

interface OpenFile {
	path: string;
	format: SettingsFormat;
	/** Null when the file does not exist. */
	text: string | null;
	what: string;
}

function open(at: string, format: SettingsFormat, what: string): OpenFile {
	const file = expandHome(at);
	return { path: file, format, what, text: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null };
}

/** The agent's main file, and the one with its MCP servers (often the same). */
function openAll(s: HarnessSettings) {
	const at = [s.file, ...(s.alternatives ?? [])].find((f) => fs.existsSync(expandHome(f))) ?? s.file;
	const main = open(at, s.format, s.mcp && !s.mcp.file ? 'Settings and MCP servers' : 'Settings');
	const mcp = s.mcp?.file ? open(s.mcp.file, s.mcp.format ?? s.format, 'MCP servers') : main;
	return { main, mcp, files: mcp === main ? [main] : [main, mcp] };
}

const isTree = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function servers(s: HarnessSettings, file: OpenFile): McpServer[] {
	if (!s.mcp) return [];
	const table = formats.get(formats.parse(file.format, file.text ?? ''), s.mcp.path);
	return Object.entries(isTree(table) ? table : {}).flatMap(([name, v]) => (isTree(v) && (s.mcp!.is?.(v) ?? true) ? [s.mcp!.read(name, v)] : []));
}

const SECRET = /key|token|secret|passw|auth|credential/i;

/** The command or address, with anything that looks like a key left out. */
function target(s: McpServer): string {
	if (s.transport !== 'stdio') {
		try {
			const u = new URL(s.url ?? '');
			return `${u.origin}${u.pathname}${u.search ? '?…' : ''}`;
		} catch {
			return 'not a valid address';
		}
	}
	let hideNext = false;
	const args = (s.args ?? []).map((a) => {
		const hide = hideNext;
		hideNext = /^--?\S+$/.test(a) && !a.includes('=') && SECRET.test(a);
		if (hide) return '…';
		const eq = a.indexOf('=');
		return eq > 0 && SECRET.test(a.slice(0, eq)) ? `${a.slice(0, eq)}=…` : a.replace(/\/\/[^/@\s]+@/, '//…@');
	});
	return [s.command, ...args].join(' ');
}

const view = (s: McpServer): McpServerView => ({
	name: s.name,
	transport: s.transport,
	target: target(s),
	envNames: Object.keys(s.env ?? {}),
	headerNames: Object.keys(s.headers ?? {}),
	enabled: s.enabled
});

const hashOf = (files: OpenFile[]) => hashText(JSON.stringify(files.map((f) => [f.path, f.text])));

export function readSettings(h: HarnessPlugin): HarnessSettingsView | null {
	const s = h.settings;
	if (!s) return null;
	let files: OpenFile[] = [];
	try {
		const opened = openAll(s);
		files = opened.files;
		const tree = formats.parse(opened.main.format, opened.main.text ?? '');
		const out: HarnessSettingsView = { files: files.map((f) => ({ path: f.path, exists: f.text !== null, what: f.what })), hash: hashOf(files) };
		if (s.model) {
			const v = formats.get(tree, s.model.path);
			out.model = v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v);
		}
		if (s.approval) {
			const raw = formats.get(tree, s.approval.path);
			const choices = Object.keys(s.approval.values) as ApprovalMode[];
			out.approval = { choices, raw: raw === undefined ? null : String(raw), value: choices.find((m) => s.approval!.values[m] === raw) ?? null };
		}
		if (s.mcp) out.mcp = servers(s, opened.mcp).map(view);
		return out;
	} catch (e) {
		return {
			files: files.length ? files.map((f) => ({ path: f.path, exists: f.text !== null, what: f.what })) : [{ path: expandHome(s.file), exists: true, what: 'Settings' }],
			hash: '',
			error: `Serebro cannot read these settings: ${e instanceof Error ? e.message : String(e)}`
		};
	}
}

/** Pure: the new text of each file a change touches. */
function change(h: HarnessPlugin, s: HarnessSettings, body: typeof HarnessSettingsBody.Type) {
	const opened = openAll(s);
	const next = new Map<OpenFile, string>();
	const edit = (file: OpenFile, at: string[], value: unknown) => next.set(file, formats.set(file.format, next.get(file) ?? file.text ?? '', at, value));
	if (body.model !== undefined) {
		if (!s.model) throw new Error(`${h.label} keeps no model in its settings`);
		edit(opened.main, s.model.path, body.model || undefined);
	}
	if (body.approval !== undefined) {
		const value = body.approval === null ? undefined : s.approval?.values[body.approval];
		if (!s.approval || (body.approval !== null && value === undefined)) throw new Error(`${h.label} has no such approval setting`);
		edit(opened.main, s.approval.path, value);
	}
	const { mcp } = s;
	if (body.addMcp || body.removeMcp !== undefined || body.copyMcp) {
		if (!mcp) throw new Error(`Serebro does not know where ${h.label} keeps MCP servers`);
		const have = servers(s, opened.mcp).map((x) => x.name);
		const table = formats.get(formats.parse(opened.mcp.format, opened.mcp.text ?? ''), mcp.path);
		const add = (server: McpServer) => {
			if (!/^[A-Za-z0-9][A-Za-z0-9 ._@/-]*$/.test(server.name)) throw new Error(`"${server.name}" is not a name Serebro can use`);
			if (isTree(table) && Object.hasOwn(table, server.name)) throw new Error(`${h.label} already has "${server.name}". Remove it first.`);
			edit(opened.mcp, [...mcp.path, server.name], mcp.write(server));
		};
		if (body.addMcp) {
			const { name, transport, command, args, env, url, headers } = body.addMcp;
			if (transport === 'stdio' ? !command : !/^https?:\/\//.test(url ?? '')) throw new Error(transport === 'stdio' ? 'Enter the command that starts the server' : 'Enter an address that starts with http:// or https://');
			add(transport === 'stdio' ? { name, transport, command, args: args ?? [], env: { ...env }, enabled: true } : { name, transport, url, headers: { ...headers }, enabled: true });
		}
		if (body.removeMcp !== undefined) {
			if (!have.includes(body.removeMcp)) throw new Error(`${h.label} has no MCP server called "${body.removeMcp}"`);
			edit(opened.mcp, [...mcp.path, body.removeMcp], undefined);
		}
		if (body.copyMcp) {
			const from = findHarness(body.copyMcp.from);
			if (!from?.settings?.mcp) throw new Error('Pick an agent to copy from');
			const theirs = servers(from.settings, openAll(from.settings).mcp);
			for (const name of body.copyMcp.names) {
				const server = theirs.find((x) => x.name === name);
				if (!server) throw new Error(`${from.label} has no MCP server called "${name}"`);
				add(server);
			}
		}
	}
	return { files: opened.files, next };
}

const BACKUPS = path.join(DATA_DIR, 'backups');

/** Replace a file in one step, keeping its permissions and any link to it. The old version is kept in the data folder. */
async function save(h: HarnessPlugin, file: OpenFile, text: string) {
	const at = file.text === null ? file.path : await fs.promises.realpath(file.path);
	await fs.promises.mkdir(path.dirname(at), { recursive: true });
	let mode = 0o600;
	if (file.text !== null) {
		mode = (await fs.promises.stat(at)).mode & 0o777;
		const dir = path.join(BACKUPS, h.id);
		await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
		await fs.promises.writeFile(path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${path.basename(at)}`), file.text, { mode: 0o600 });
		const old = (await fs.promises.readdir(dir)).sort().slice(0, -20);
		for (const name of old) await fs.promises.rm(path.join(dir, name), { force: true });
	}
	const tmp = `${at}.${randomUUID().slice(0, 8)}.tmp`;
	try {
		await fs.promises.writeFile(tmp, text, { mode });
		await fs.promises.rename(tmp, at);
	} finally {
		await fs.promises.rm(tmp, { force: true });
	}
}

const lock = Effect.runSync(Semaphore.make(1)).withPermits(1);

export const changeSettings = Effect.fn('changeSettings')(
	function* (h: HarnessPlugin, body: typeof HarnessSettingsBody.Type) {
		const s = h.settings;
		if (!s) return yield* new InvalidInput({ message: `Serebro does not know where ${h.label} keeps its settings` });
		const { files, next } = yield* Effect.try({
			try: () => change(h, s, body),
			catch: (e) => new InvalidInput({ message: e instanceof Error ? e.message : String(e) })
		});
		// Checked against the same text the change was made from.
		if (hashOf(files) !== body.hash) return yield* new Conflict({ message: 'These settings changed on disk since the page was opened. Reload the page and try again.' });
		for (const [file, text] of next)
			yield* Effect.tryPromise({ try: () => save(h, file, text), catch: (cause) => new FileSystemError({ op: 'write', path: file.path, cause }) });
		return readSettings(h)!;
	},
	(effect) => lock(effect)
);
