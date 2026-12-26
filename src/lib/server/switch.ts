// What changes when an environment moves to another sandbox or another agent.
//
// Serebro's rules are the common language: they stay the same and are compiled again for the
// new sandbox. What does not stay the same is (1) a rule the new sandbox cannot enforce,
// (2) what a sandbox does where no rule says anything, and (3) what an agent brings along.
// This file finds those by compiling the environment both ways and comparing, and offers the
// settings that would settle each one. Every fix it offers for a blocked rule has been tried.

import { applyPatch } from '#lib/patch.ts';
import { TRAITS, type ApprovalMode, type Difference, type DifferenceChoice, type EnvironmentPatch, type SwitchFrom, type SwitchReview, type TraitId } from '#lib/types.ts';
import { approvalFor, getHarness } from './harnesses.ts';
import { readSettings } from './harnesses/settings.ts';
import { compilePolicy, NO_SUCH_APPROVAL, showsLess, type CompiledPolicy } from './policy.ts';
import { resolvePolicyFile } from './policy-file.ts';
import { allCredentialManagers } from './plugins/registry.ts';
import { getSandbox, resolveBackend, traitsOf, type ResolvedBackend } from './sandbox-backends.ts';
import { importSrt } from './sandboxes/srt.ts';
import type { StoredEnvironment } from './schemas.ts';

type Secrets = Record<string, string>;
const ORDER: Record<Difference['kind'], number> = { blocked: 0, looser: 1, stricter: 3, note: 4 };
/** Most urgent first. A note that asks for a decision comes before one that only informs. */
const rank = (d: Difference) => (d.kind === 'note' && d.choices.length ? 2 : ORDER[d.kind]);
const APPROVALS: ApprovalMode[] = ['ask', 'edits', 'auto'];
const APPROVAL_TEXT: Record<ApprovalMode, string> = { ask: 'asks before it acts', edits: 'edits freely, asks before commands', auto: 'never asks' };

const quoteList = (list: string[]) => list.join(', ');
const without = (list: readonly string[], v: string) => list.filter((x) => x !== v);

/** Only the rules matter here. Whether the sandbox is installed is shown where you pick it. */
const rulesOnly = (b: ResolvedBackend): ResolvedBackend => ({ id: b.id, label: b.label, reason: '', unavailable: null });

/** Single settings that could settle a rule the sandbox refuses. Most specific first. */
function candidates(env: StoredEnvironment, sandboxId: string): DifferenceChoice[] {
	const sandbox = getSandbox(sandboxId);
	const { filesystem: f, network: n } = env;
	const out: DifferenceChoice[] = [];
	const add = (label: string, effect: DifferenceChoice['effect'], patch: EnvironmentPatch) => out.push({ label, effect, patch });

	const masked = env.credentials.filter((c) => c.mode === 'masked').map((c) => c.name);
	if (masked.length) {
		if (env.credentialManager !== 'sandbox' && sandbox.capabilities.masking.support !== 'no') add('Let the sandbox mask it', 'same', { credentialManager: 'sandbox' });
		if (sandbox.keyProxy)
			for (const { plugin } of allCredentialManagers()) if (plugin.compile && plugin.id !== env.credentialManager) add(`Let ${plugin.label} mask it`, 'same', { credentialManager: plugin.id });
		for (const name of masked) add(`Give the agent the real ${name}`, 'looser', { keyModes: { [name]: 'direct' } });
		if (masked.length > 1) add('Give the agent the real keys', 'looser', { keyModes: Object.fromEntries(masked.map((m) => [m, 'direct' as const])) });
		for (const name of masked) add(`Remove ${name}`, 'stricter', { dropKeys: [name] });
	}
	if (f.project === 'read') add('Let the agent change the project', 'looser', { filesystem: { project: 'read-write' } });
	for (const v of f.denyWrite) add(`Let the agent change ${v}`, 'looser', { filesystem: { denyWrite: without(f.denyWrite, v) } });
	for (const v of f.denyRead) add(`Let the agent read ${v}`, 'looser', { filesystem: { denyRead: without(f.denyRead, v) } });
	for (const v of f.readWrite) add(`Do not share ${v}`, 'stricter', { filesystem: { readWrite: without(f.readWrite, v) } });
	if (f.reads === 'listed') add('Let the sandbox decide what can be read', 'looser', { filesystem: { reads: 'auto' } });

	// It does the limiting for a sandbox that only knows on and off.
	if (n.mode === 'limited' && sandbox.keyProxy === 'only-way-out' && sandbox.capabilities.domains.support === 'no')
		for (const { plugin } of allCredentialManagers())
			if (plugin.compile && plugin.filters && plugin.id !== env.credentialManager) add(`Let ${plugin.label} limit the websites`, 'same', { credentialManager: plugin.id });
	if (n.mode === 'limited') add('Open the whole network', 'looser', { network: { mode: 'open', ...(n.deniedDomains.length ? { deniedDomains: [] } : {}) } });
	if (n.mode === 'open') add(n.allowedDomains.length ? 'Only the websites you listed' : "Only the agent's model", 'stricter', { network: { mode: 'limited', harnessDefaults: true } });
	if (n.deniedDomains.length) add(`Stop blocking ${quoteList(n.deniedDomains)}`, 'looser', { network: { deniedDomains: [] } });
	if (n.mode !== 'none') add('Turn the network off', 'stricter', { network: { mode: 'none' } });
	if (n.allowLocalBinding) add('Turn local ports off', 'stricter', { network: { allowLocalBinding: false } });
	if (env.policyFile.mode !== 'off') add('Do not use a policy file', 'same', { policyFile: { mode: 'off' } });
	return out;
}

function blockedDifferences(env: StoredEnvironment, secrets: Secrets, backend: ResolvedBackend, after: CompiledPolicy): Difference[] {
	if (!after.problems.length) return [];
	const tried = candidates(env, backend.id).map((choice) => ({ choice, problems: compilePolicy(applyPatch(env, choice.patch), secrets, backend).problems }));
	return after.problems.map((title) => ({
		id: `blocked:${title}`,
		kind: 'blocked',
		title,
		// A setting that trades this problem for another one is no fix.
		choices: tried.filter((t) => t.problems.length < after.problems.length && !t.problems.includes(title)).map((t) => t.choice)
	}));
}

/** What a sandbox does where no rule says anything. */
function traitDifferences(env: StoredEnvironment, before: CompiledPolicy, after: CompiledPolicy): Difference[] {
	const out: Difference[] = [];
	const from = { ...traitsOf(getSandbox(before.backend)), reads: before.report.filesystem.reads };
	const to = { ...traitsOf(getSandbox(after.backend)), reads: after.report.filesystem.reads };
	for (const id of Object.keys(TRAITS) as TraitId[]) {
		const { label, access, values } = TRAITS[id] as { label: string; access: boolean; values: Record<string, string> };
		const [a, b] = [from[id], to[id]];
		if (a === b || !a || a === 'unknown') continue;
		if (!b || b === 'unknown') {
			if (access) out.push({ id: `trait:${id}`, kind: 'note', title: label, before: values[a], after: `${after.report.sandbox.label} does not say`, choices: [] });
			continue;
		}
		// Other devices only matter when the network is open. A limited one names what can be reached.
		if (id === 'lan' && after.report.network.mode !== 'open') continue;
		const order = Object.keys(values);
		const kind = !access ? 'note' : order.indexOf(b) > order.indexOf(a) ? 'looser' : 'stricter';
		const choices: DifferenceChoice[] = [];
		if (id === 'reads') {
			// Chosen on purpose: nothing to ask.
			if (b === 'open' && env.filesystem.reads === 'open') continue;
			if (b === 'open' && getSandbox(after.backend).capabilities.reads.support !== 'no')
				choices.push({ label: 'Keep them hidden', effect: 'stricter', patch: { filesystem: { reads: 'listed' } } });
			if (b === 'open') choices.push({ label: 'Let the agent read them', effect: 'same', patch: { filesystem: { reads: 'open' } } });
			else if (env.filesystem.reads === 'auto') choices.push({ label: 'Always hide them, in any sandbox', effect: 'same', patch: { filesystem: { reads: 'listed' } } });
		}
		out.push({ id: `trait:${id}:${b}`, kind, title: label, before: values[a], after: values[b], choices });
	}
	return out;
}

/** Rules that live in a sandbox-runtime file stay behind when the new sandbox cannot read it. */
function policyFileDifference(env: StoredEnvironment, old: StoredEnvironment, before: CompiledPolicy, after: CompiledPolicy): Difference[] {
	if (!getSandbox(before.backend).policyFiles || (getSandbox(after.backend).policyFiles && env.policyFile.mode !== 'off')) return [];
	const file = resolvePolicyFile(old).active;
	if (!file) return [];
	const choices: DifferenceChoice[] = [];
	if (file.validation.ok) {
		const { filesystem, network } = importSrt(file.content);
		choices.push({
			label: 'Copy the rules from the file',
			effect: 'same',
			patch: { filesystem, network: { ...network, harnessDefaults: old.policyFile.addAgentNeeds, packageManagers: false }, policyFile: { mode: 'off' } }
		});
		// Already copied.
		const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v) => b.includes(v));
		const f = env.filesystem;
		if (same(f.readWrite, filesystem.readWrite) && same(f.denyRead, filesystem.denyRead) && same(f.denyWrite, filesystem.denyWrite) && same(env.network.allowedDomains, network.allowedDomains)) return [];
	}
	return [
		{
			id: `policy:${file.path}`,
			kind: 'note',
			title: 'Your rules came from a policy file',
			before: file.path,
			after: `this environment's own Files and Network settings, which can differ`,
			choices
		}
	];
}

function sandboxDifferences(env: StoredEnvironment, from: SwitchFrom, before: CompiledPolicy, after: CompiledPolicy): Difference[] {
	const out: Difference[] = [];
	const [was, now] = [before.report, after.report];
	const had = new Set(was.filesystem.readWrite.map((e) => e.value));
	const shared = now.filesystem.readWrite.filter((e) => e.source === 'runtime' && !had.has(e.value) && e.value !== after.env.TMPDIR).map((e) => e.value);
	if (shared.length) out.push({ id: `extra:${shared.join()}`, kind: 'looser', title: `${now.sandbox.label} always lets the agent write more folders`, after: quoteList(shared), choices: [] });

	const kept = new Set((getSandbox(after.backend).options ?? []).map((o) => o.id));
	const left = (getSandbox(before.backend).options ?? []).filter((o) => !kept.has(o.id) && from.sandboxOptions[o.id] && from.sandboxOptions[o.id] !== o.default);
	if (left.length)
		out.push({
			id: 'options',
			kind: 'note',
			title: `${now.sandbox.label} has no such setting`,
			before: left.map((o) => `${o.label}: ${from.sandboxOptions[o.id]}`).join(', '),
			after: 'left behind',
			choices: []
		});
	return out;
}

function agentDifferences(env: StoredEnvironment, from: SwitchFrom, before: CompiledPolicy, after: CompiledPolicy): Difference[] {
	const [was, now] = [getHarness(from.harness), getHarness(env.harness)];
	const out: Difference[] = [];
	const add = (d: Omit<Difference, 'choices'> & { choices?: DifferenceChoice[] }) => out.push({ choices: [], ...d });

	for (const { name } of env.credentials)
		if (was.credentialEnv.includes(name) && !now.credentialEnv.includes(name))
			add({
				id: `key:${name}`,
				kind: 'looser',
				title: `${now.label} still gets ${name}, the key for ${was.label}`,
				choices: [{ label: `Remove ${name}`, effect: 'stricter', patch: { dropKeys: [name] } }]
			});
	const needs = after.report.credentials.missing.filter((m) => now.credentialEnv.includes(m.value)).map((m) => m.value);
	if (needs.length)
		add({
			id: 'needs',
			kind: 'note',
			title: `${now.label} needs a login`,
			after: `add ${quoteList(needs)}${after.report.sandbox.usesHostHome ? ', or use a login you already have on this machine' : ', or log in inside the sandbox'}`
		});

	const [a, b] = [approvalFor(was, env.approval), approvalFor(now, env.approval)];
	if (a !== b)
		add({
			id: `approval:${b}`,
			kind: APPROVALS.indexOf(b) > APPROVALS.indexOf(a) ? 'looser' : 'stricter',
			title: 'Asking before it acts, from a terminal',
			before: APPROVAL_TEXT[a],
			after: `${now.label} ${APPROVAL_TEXT[b]}`
		});

	const [oldSites, newSites] = [before.report.network.allowed, after.report.network.allowed].map((l) => l.filter((e) => e.source === 'agent').map((e) => e.value));
	if (oldSites.join() !== newSites.join() && (oldSites.length || newSites.length))
		add({ id: 'sites', kind: 'note', title: 'Model API it can reach', before: quoteList(oldSites) || 'none', after: quoteList(newSites) || 'none' });

	const servers = (h: typeof was) => readSettings(h)?.mcp?.map((m) => m.name) ?? [];
	const have = servers(now);
	const lost = servers(was).filter((m) => !have.includes(m));
	if (lost.length)
		add({
			id: `mcp:${lost.join()}`,
			kind: 'note',
			title: `MCP servers ${now.label} does not have`,
			before: quoteList(lost),
			...(now.settings ? { link: { href: `/harnesses/${now.id}`, label: `Open ${now.label}'s settings` } } : {})
		});
	return out;
}

/** Warnings the new combination brings. Names are taken out before comparing, so the same warning about another sandbox is not new. */
function newWarnings(before: CompiledPolicy, after: CompiledPolicy, names: string[]): Difference[] {
	const plain = (w: string) => names.reduce((s, n) => s.split(n).join('·'), w);
	const old = new Set(before.report.warnings.map(plain));
	// Said already, as a difference in what can be read or in when the agent asks.
	const said = (w: string) => w === showsLess(after.report.sandbox.label) || w.includes(NO_SUCH_APPROVAL);
	return after.report.warnings.filter((w) => !said(w) && !old.has(plain(w))).map((title) => ({ id: `warning:${title}`, kind: 'note', title, choices: [] }));
}

/** Null when it is the same sandbox and the same agent. `env` is the environment as it would be after the switch. */
export function reviewSwitch(env: StoredEnvironment, secrets: Secrets, from: SwitchFrom): SwitchReview | null {
	const target = rulesOnly(resolveBackend(env.sandbox));
	const source = rulesOnly(resolveBackend(from.sandbox));
	const movesSandbox = source.id !== target.id;
	const movesAgent = from.harness !== env.harness;
	if (!movesSandbox && !movesAgent) return null;

	const old: StoredEnvironment = { ...env, ...from };
	const before = compilePolicy(old, secrets, source);
	const after = compilePolicy(env, secrets, target);
	const [was, now] = [getHarness(from.harness), getHarness(env.harness)];
	const hadChat = before.report.sandbox.chat && !!was.chat;
	const hasChat = after.report.sandbox.chat && !!now.chat;
	const differences: Difference[] = [
		...blockedDifferences(env, secrets, target, after),
		...(movesSandbox ? [...policyFileDifference(env, old, before, after), ...traitDifferences(env, before, after), ...sandboxDifferences(env, from, before, after)] : []),
		...(movesAgent ? agentDifferences(env, from, before, after) : []),
		...(hadChat && !hasChat
			? [{ id: 'chat', kind: 'note' as const, title: 'Chats in the browser', before: 'work', after: 'not with this combination: start the agent from a terminal', choices: [] }]
			: []),
		...newWarnings(before, after, [source.label, target.label, was.label, now.label])
	];
	const { rawSettings, blocked, sandbox } = after.report;
	return {
		from: { sandbox: source.label, harness: was.label },
		to: { sandbox: target.label, harness: now.label },
		differences: differences.sort((a, b) => rank(a) - rank(b)),
		exported: blocked ? null : { label: sandbox.settingsLabel, content: typeof rawSettings === 'string' ? rawSettings : JSON.stringify(rawSettings, null, 2) }
	};
}
