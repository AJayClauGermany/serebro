// Loads plugins from <data folder>/plugins/*.mjs when the server starts.
//
// A plugin is a JavaScript module that runs inside the Serebro server, with the same rights
// as Serebro. The folder is inside the data folder, which no agent can read or write.
//
//   export default ({ planMounts, line, q, which }) => ({
//     sandboxes: [{ id: 'my-sandbox', ... }],   // SandboxPlugin
//     harnesses: [{ id: 'my-agent', ... }],     // HarnessPlugin
//     credentialManagers: [{ id: 'my-keys', ... }]   // CredentialManagerPlugin
//   });

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PluginStatus } from '#lib/types.ts';
import { CAPABILITIES } from '#lib/types.ts';
import { DATA_DIR } from '../config.ts';
import { dockerfile, imageName } from '../sandboxes/image.ts';
import { planMounts } from '../sandboxes/mounts.ts';
import { line, q, shellQuote, which } from '../shell.ts';
import type { CredentialManagerPlugin, HarnessPlugin, SandboxPlugin, SerebroPlugin } from './api.ts';
import { register } from './registry.ts';

export const PLUGIN_DIR = path.join(DATA_DIR, 'plugins');

/** Handed to a plugin that exports a function. */
export const pluginHelpers = { planMounts, dockerfile, imageName, line, q, shellQuote, which };

let statuses: PluginStatus[] = [];
export const pluginStatuses = () => statuses;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function need(p: unknown, what: string, fields: Record<string, 'string' | 'function' | 'array'>) {
	if (!isObject(p)) throw new Error(`${what} must be an object`);
	const name = typeof p.id === 'string' ? `${what} "${p.id}"` : what;
	for (const [key, type] of Object.entries(fields)) {
		const ok = type === 'array' ? Array.isArray(p[key]) : typeof p[key] === type;
		if (!ok) throw new Error(`${name}: "${key}" must be ${type === 'array' ? 'a list' : `a ${type}`}`);
	}
	if (!/^[a-z0-9][a-z0-9-]*$/.test(p.id as string) || p.id === 'auto') throw new Error(`${name}: the id must be lowercase letters, digits and hyphens`);
}

function checkSandbox(p: unknown): SandboxPlugin {
	need(p, 'sandbox', { id: 'string', label: 'string', kind: 'string', platforms: 'array', checks: 'function', compile: 'function' });
	const s = p as SandboxPlugin;
	const given = (isObject(s.capabilities) ? s.capabilities : {}) as SandboxPlugin['capabilities'];
	const capabilities = Object.fromEntries(
		CAPABILITIES.map(([id]) => [id, isObject(given[id]) ? given[id] : { support: 'no', note: 'Not stated by the plugin' }])
	) as unknown as SandboxPlugin['capabilities'];
	return { ...s, vendor: s.vendor ?? '', homepage: s.homepage ?? '', summary: s.summary ?? '', settingsLabel: s.settingsLabel ?? 'settings', capabilities };
}

function checkHarness(p: unknown): HarnessPlugin {
	need(p, 'agent', { id: 'string', label: 'string', binary: 'string', args: 'function' });
	const h = p as HarnessPlugin;
	return {
		...h,
		vendor: h.vendor ?? '',
		installHint: h.installHint ?? `Install ${h.label} and make sure \`${h.binary}\` is on PATH`,
		defaultModel: h.defaultModel ?? 'default',
		models: h.models ?? ['default'],
		credentialEnv: h.credentialEnv ?? [],
		domains: h.domains ?? [],
		writePaths: h.writePaths ?? [],
		approvals: h.approvals ?? ['ask']
	};
}

function checkCredentialManager(p: unknown): CredentialManagerPlugin {
	need(p, 'credential manager', { id: 'string', label: 'string', checks: 'function' });
	const m = p as CredentialManagerPlugin;
	if (m.compile !== undefined || !m.source) need(p, 'credential manager', { compile: 'function' });
	if (m.source) need(m.source, "credential manager's source", { compile: 'function' });
	// Mean "the sandbox does it" and "nobody looks them up" in a stored environment.
	if (m.id === 'sandbox' || m.id === 'none') throw new Error(`credential manager: the id "${m.id}" is taken`);
	return { ...m, vendor: m.vendor ?? '', homepage: m.homepage ?? '', summary: m.summary ?? '' };
}

/** Load every plugin file. One that fails is reported and skipped; it never stops the server. */
export async function loadPlugins(dir = PLUGIN_DIR): Promise<PluginStatus[]> {
	const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.m?js$/.test(f)).sort() : [];
	const out: PluginStatus[] = [];
	for (const file of files) {
		const status: PluginStatus = { file, sandboxes: [], harnesses: [] };
		try {
			const full = path.join(dir, file);
			const module = await import(/* @vite-ignore */ `${pathToFileURL(full).href}?v=${fs.statSync(full).mtimeMs}`);
			const plugin = (typeof module.default === 'function' ? await module.default(pluginHelpers) : module.default) as SerebroPlugin;
			if (typeof plugin !== 'object' || plugin === null) throw new Error('the file must have a default export');
			// Check everything first, so a file with one mistake does not half load.
			const sandboxes = (plugin.sandboxes ?? []).map(checkSandbox);
			const harnesses = (plugin.harnesses ?? []).map(checkHarness);
			const managers = (plugin.credentialManagers ?? []).map(checkCredentialManager);
			for (const s of sandboxes) {
				register('sandbox', s, file);
				status.sandboxes.push(s.id);
			}
			for (const h of harnesses) {
				register('harness', h, file);
				status.harnesses.push(h.id);
			}
			for (const m of managers) {
				register('credentialManager', m, file);
				(status.credentialManagers ??= []).push(m.id);
			}
		} catch (e) {
			status.error = e instanceof Error ? e.message : String(e);
		}
		out.push(status);
	}
	statuses = out;
	return out;
}
