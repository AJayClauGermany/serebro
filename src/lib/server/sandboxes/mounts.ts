// Turns file rules into mounts, for sandboxes that start empty and are given folders one by
// one (containers and microVMs).
//
// There, nothing on this machine is visible unless it is mounted. So a hidden path only needs
// work when it sits inside a folder that is shared, and the more specific rule wins: a project
// inside a hidden folder is still shared, because you asked for it by name. That goes on as deep
// as the rules do: every mount goes on top of the one around it.

import path from 'node:path';
import type { AccessEntry } from '#lib/types.ts';
import type { SandboxSpec } from '../plugins/api.ts';

export interface Mount {
	/** `hide-*`: something empty is put in front of the path. */
	kind: 'rw' | 'ro' | 'hide-dir' | 'hide-file';
	path: string;
}

export interface MountSupport {
	/** Used in messages. */
	label: string;
	/** Can put something empty in front of a path inside a shared folder. */
	hide: boolean;
	/** Can make a path read-only inside a shared folder. */
	protect: boolean;
	/** Can make a folder writable again inside such a read-only path. */
	reopen?: boolean;
}

export interface MountPlan {
	/** Parents come before the paths inside them. */
	mounts: Mount[];
	unenforceable: string[];
	warnings: string[];
	dropped: string[];
	denyWrite: AccessEntry[];
	createDirs: string[];
	mustBeMissing: string[];
}

export const isInside = (child: string, parent: string) =>
	child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/** A missing path whose name has an extension (~/.claude.json) is a file, not a folder to create. */
export const looksLikeFile = (p: string) => /\.[A-Za-z0-9]+$/.test(path.basename(p).replace(/^\./, ''));

/** How messages name a rule. One Serebro added itself is described, because the user cannot see it in the form. */
export const nameOf = (e: AccessEntry) => (e.source === 'runtime' && e.note ? `${e.note} (${e.value})` : `"${e.value}"`);

export function planMounts(spec: SandboxSpec, support: MountSupport): MountPlan {
	const { label } = support;
	const plan: MountPlan = { mounts: [], unenforceable: [], warnings: [], dropped: [], denyWrite: [], createDirs: [], mustBeMissing: [] };
	const shared: Array<Mount & { kind: 'rw' | 'ro' }> = [];
	const hidden: Mount[] = [];
	const locked: Mount[] = [];
	const share = (kind: 'rw' | 'ro', p: string) => {
		if (!shared.some((m) => m.path === p)) shared.push({ kind, path: p });
	};
	/** The innermost shared folder a path is in. */
	const holder = (p: string) =>
		shared.filter((m) => isInside(p, m.path)).reduce<Mount | undefined>((a, b) => (a && a.path.length >= b.path.length ? a : b), undefined);
	const writable = (p: string) => (holder(p)?.kind === 'rw' ? holder(p) : undefined);
	const drop = (e: AccessEntry, why: string) => {
		plan.dropped.push(e.value);
		plan.warnings.push(`${e.value} ${why}`);
	};

	for (const e of spec.files.readWrite) {
		const p = spec.resolve(e.value);
		if (spec.stat(p) === null && e.source !== 'workspace') {
			// The agent's own folders are made for it. Anything else that is missing was probably a typo.
			if (e.source !== 'agent') {
				drop(e, `does not exist, and ${label} can only share paths that do. The agent will not have it.`);
				continue;
			}
			if (looksLikeFile(p)) {
				drop(e, `does not exist yet, so ${spec.harness.label} starts without it. Run ${spec.harness.label} once outside the sandbox to create it.`);
				continue;
			}
			plan.createDirs.push(p);
		}
		share('rw', p);
	}

	const denied = spec.files.denyRead.map((e) => ({ e, path: spec.resolve(e.value) }));
	for (const e of spec.files.allowRead) {
		const p = spec.resolve(e.value);
		if (spec.stat(p) === null) {
			drop(e, `does not exist, so there is nothing to share.`);
			continue;
		}
		// Already readable, unless a hidden folder lies in between.
		const parent = holder(p);
		if (parent && !denied.some((d) => isInside(p, d.path) && isInside(d.path, parent.path))) continue;
		share('ro', p);
	}

	for (const { e, path: p } of denied) {
		if (shared.some((m) => m.path === p)) {
			plan.unenforceable.push(`${nameOf(e)} cannot be hidden: the agent is given the same path.`);
			continue;
		}
		const child = e.source === 'runtime' && shared.find((m) => isInside(m.path, p));
		if (child) {
			plan.unenforceable.push(`${nameOf(e)} cannot be hidden: ${child.path} is inside it and the agent is given that.`);
			continue;
		}
		const parent = holder(p);
		if (!parent || denied.some((d) => d.path !== p && isInside(p, d.path) && isInside(d.path, parent.path))) continue; // Not shared, so not there.
		const kind = spec.stat(p);
		if (kind === null) {
			plan.mustBeMissing.push(p);
			plan.warnings.push(`${e.value} does not exist, so there is nothing to hide yet. If it appears later, the launch script stops and asks you to prepare it again.`);
			continue;
		}
		if (!support.hide) {
			plan.unenforceable.push(`${nameOf(e)} cannot be hidden: it is inside ${parent.path}, and ${label} can only share a whole folder.`);
			continue;
		}
		hidden.push({ kind: kind === 'dir' ? 'hide-dir' : 'hide-file', path: p });
	}

	for (const e of spec.files.denyWrite) {
		const p = spec.resolve(e.value);
		const at = spec.locate(e.value);
		// The more specific rule wins, except for what Serebro protects itself.
		const child = shared.find((m) => m.kind === 'rw' && (m.path === p || ((e.source === 'runtime' || !support.reopen) && isInside(m.path, p))));
		if (child) {
			plan.unenforceable.push(
				child.path === p
					? `${nameOf(e)} cannot be read-only: the agent may write the same path.`
					: `${nameOf(e)} cannot be read-only: ${child.path} is inside it and the agent may write that.`
			);
			continue;
		}
		if (at !== p && writable(at)) {
			plan.unenforceable.push(`${nameOf(e)} cannot be made read-only: it is a link, and the agent could replace the link itself. Protect ${p} instead.`);
			continue;
		}
		const parent = writable(p);
		if (!parent || hidden.some((m) => isInside(p, m.path) && isInside(m.path, parent.path))) continue; // Nothing to write there.
		if (spec.stat(p) === null) {
			if (e.source === 'default') {
				plan.mustBeMissing.push(p);
				drop(e, `does not exist, so there is nothing to protect. The agent could create it.`);
			} else {
				plan.unenforceable.push(`${nameOf(e)} cannot be protected: it does not exist yet, and ${label} can only protect paths that do. Create it first, or remove the rule.`);
			}
			continue;
		}
		if (!support.protect) {
			plan.unenforceable.push(`${nameOf(e)} cannot be read-only: it is inside ${parent.path}, which the agent may write, and ${label} shares whole folders.`);
			continue;
		}
		locked.push({ kind: 'ro', path: p });
	}

	// Git runs these on your machine, outside the sandbox, the next time you commit.
	const hooks = path.join(spec.workspace, '.git', 'hooks');
	if (support.protect && spec.stat(hooks) === 'dir' && spec.resolve(hooks) === hooks && writable(hooks)) {
		if (![...locked, ...hidden].some((m) => isInside(hooks, m.path) && isInside(m.path, writable(hooks)!.path))) {
			locked.push({ kind: 'ro', path: hooks });
			plan.denyWrite.push({ value: hooks, source: 'runtime', note: 'Git hooks: they would run on your machine, outside the sandbox' });
		}
	}

	const depth = (p: string) => p.split(path.sep).filter(Boolean).length;
	const rules = [...hidden, ...locked];
	// The agent could rename a folder above a protected path and put its own in its place: a mount
	// only guards the path it is on. So every folder in between is mounted onto itself, which
	// makes it impossible to rename or remove.
	const pins: Mount[] = [];
	for (const r of rules) {
		const outer = shared.filter((m) => isInside(r.path, m.path)).sort((a, b) => depth(b.path) - depth(a.path))[0];
		if (outer?.kind !== 'rw') continue;
		for (let p = path.dirname(r.path); p !== outer.path; p = path.dirname(p))
			if (![...shared, ...rules, ...pins].some((m) => m.path === p)) pins.push({ kind: 'rw', path: p });
	}
	// A folder inside another shared folder needs no mount of its own, unless a rule lies in between.
	const needed = shared.filter(
		(m) =>
			!shared.some(
				(o) =>
					o !== m &&
					o.path !== m.path &&
					isInside(m.path, o.path) &&
					(o.kind === 'rw' || m.kind === 'ro') &&
					!rules.some((r) => isInside(m.path, r.path) && isInside(r.path, o.path)) &&
					// A read-only folder between the two would win over the outer one.
					!shared.some((x) => x.kind !== m.kind && x !== o && x !== m && isInside(m.path, x.path) && isInside(x.path, o.path))
			)
	);
	plan.mounts = [...needed, ...pins, ...rules].sort((a, b) => depth(a.path) - depth(b.path));
	return plan;
}

/** Rules a sandbox has no way to filter websites for. Shared by everything that can only turn the network on or off. `pairs`: a credential manager can do it instead. */
export function onOffNetwork(spec: SandboxSpec, label: string, pairs = false): { off: boolean; unenforceable: string[] } {
	const { mode, allowed, denied } = spec.network;
	if (mode === 'none' || (mode === 'limited' && allowed.length === 0)) return { off: true, unenforceable: [] };
	if (mode === 'limited')
		return {
			off: true,
			unenforceable: [`The network cannot be limited to a list of domains: ${label} can only turn it on or off. Choose "Any website" or "Off" under Network, ${pairs ? 'pair it with a credential manager that can limit websites (Varlock or fnox) under Credentials, ' : ''}or pick a sandbox that can limit websites.`]
		};
	return {
		off: false,
		unenforceable: denied.length ? [`${denied.join(', ')} cannot be blocked: ${label} can only turn the network on or off.`] : []
	};
}

/** Blocked domains that matter: in a limited network, a domain nothing allows is blocked anyway. */
export function denialsThatMatter(network: SandboxSpec['network']): string[] {
	if (network.mode === 'none') return [];
	if (network.mode === 'open') return network.denied;
	return network.denied.filter((d) => network.allowed.some((a) => covers(a, d) || covers(d, a)));
}

/** Whether every host `host` stands for is one `pattern` stands for. `*.example.com` does not include example.com itself. */
export const covers = (pattern: string, host: string) =>
	pattern === '*' || pattern === host || (pattern.startsWith('*.') && host.replace(/^\*\./, '').endsWith(pattern.slice(1)));

/** Messages for keys that must be masked, for a sandbox that cannot do it. */
export const cannotMask = (spec: SandboxSpec, label: string) =>
	spec.credentials.masked.map((m) => `${m.name} cannot be masked: ${label} has no way to do that. Pick a credential manager or a sandbox that can, or switch the key to Direct.`);
