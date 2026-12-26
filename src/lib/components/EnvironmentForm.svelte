<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import type {
		AccessReport,
		ApprovalMode,
		BaselineStart,
		CredentialManagerInfo,
		CredentialMode,
		Difference,
		EnvironmentPatch,
		EnvironmentView,
		FileAccess,
		HarnessId,
		HarnessInfo,
		ImportedRules,
		NetworkMode,
		ReadMode,
		SandboxBackendInfo,
		SandboxChoice,
		SandboxFit,
		SwitchFrom,
		SwitchReview
	} from '#lib/types.ts';
	import { APPROVAL, modelAfter } from '#lib/client.ts';
	import { applyPatch } from '#lib/patch.ts';
	import AccessPanel from './AccessPanel.svelte';
	import DifferenceList from './DifferenceList.svelte';
	import ImportRules from './ImportRules.svelte';
	import ListEditor from './ListEditor.svelte';
	import OptionFields from './OptionFields.svelte';
	import SandboxPicker from './SandboxPicker.svelte';
	import Section from './Section.svelte';
	import Review from './SwitchReview.svelte';

	let {
		harnesses,
		sandboxes,
		credentialManagers,
		existing = null,
		baseline = null,
		defaults
	}: {
		harnesses: HarnessInfo[];
		sandboxes: SandboxBackendInfo[];
		credentialManagers: CredentialManagerInfo[];
		existing?: EnvironmentView | null;
		/** What a new environment starts from, when there is a baseline. */
		baseline?: BaselineStart | null;
		defaults: { denyRead: string[]; denyWrite: string[]; packageDomains: string[] };
	} = $props();

	interface CredRow {
		name: string;
		mode: CredentialMode;
		injectHosts: string[];
		value: string;
		hasValue: boolean;
		hint: string;
	}

	// Form state, seeded once from the existing environment, the baseline or sensible defaults.
	const init = untrack(() => existing);
	const base = untrack(() => baseline);
	const start = init ?? base;
	const seedHarnesses = untrack(() => harnesses);
	const seedDefaults = untrack(() => defaults);
	let name = $state(init?.name ?? '');
	let workspace = $state(init?.workspace ?? '');
	let harness = $state<HarnessId>(init?.harness ?? 'claude-code');
	let model = $state(init?.model ?? seedHarnesses.find((h) => h.id === 'claude-code')?.defaultModel ?? '');
	let project = $state<FileAccess>(start?.filesystem.project ?? 'read-write');
	let reads = $state<ReadMode>(start?.filesystem.reads ?? 'auto');
	let readWrite = $state<string[]>(start?.filesystem.readWrite ?? []);
	let denyRead = $state<string[]>(start?.filesystem.denyRead ?? [...seedDefaults.denyRead]);
	let allowRead = $state<string[]>(start?.filesystem.allowRead ?? []);
	/** Protected paths that somebody chose, and not the pre-filled ones. */
	const chosenDenyWrite = init?.filesystem.denyWrite ?? (base?.filesystem.denyWrite.length ? base.filesystem.denyWrite : null);
	let denyWrite = $state<string[]>(chosenDenyWrite ?? [...seedDefaults.denyWrite]);
	let networkMode = $state<NetworkMode>(start?.network.mode ?? 'limited');
	let allowedDomains = $state<string[]>(start?.network.allowedDomains ?? []);
	let deniedDomains = $state<string[]>(start?.network.deniedDomains ?? []);
	let packageManagers = $state(start?.network.packageManagers ?? false);
	let harnessDefaults = $state(start?.network.harnessDefaults ?? true);
	let allowLocalBinding = $state(start?.network.allowLocalBinding ?? false);
	let sandbox = $state<SandboxChoice>(init?.sandbox ?? 'auto');
	// The sandbox that will actually run: the chosen one, or the one "auto" picks on this machine.
	const backend = $derived(sandboxes.find((b) => (sandbox === 'auto' ? b.preferred : b.id === sandbox)) ?? sandboxes[0]);
	const unlistedReads = $derived(
		backend.traits.reads === 'open' ? 'it lets the agent read them' : backend.traits.reads === 'listed' ? 'it hides them, except system folders' : 'it does not say what that is'
	);
	let sandboxOptions = $state<Record<string, string>>({ ...init?.sandboxOptions });
	let approval = $state<ApprovalMode>(init?.approval ?? 'auto');
	// Some sandboxes cannot protect a file inside a writable folder, and the pre-filled "never
	// writable" rules would block the environment there. Follow the sandbox while the list is
	// still the untouched default; a list the user has edited is theirs and is left alone (it
	// blocks, and says why).
	const canProtect = $derived(backend.capabilities.protect.support !== 'no');
	const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
	let editedDenyWrite = false;
	$effect(() => {
		if (chosenDenyWrite || editedDenyWrite) return;
		const now = untrack(() => denyWrite);
		if (now.length && !sameList(now, seedDefaults.denyWrite)) editedDenyWrite = true;
		else denyWrite = canProtect ? [...seedDefaults.denyWrite] : [];
	});
	// A policy file would replace the rules of the baseline.
	let policyMode = $state(init?.policyFile.mode ?? (base ? 'off' : 'auto'));
	let policyPath = $state(init?.policyFile.path ?? '');
	let addAgentNeeds = $state(init?.policyFile.addAgentNeeds ?? true);
	let credentialManager = $state(init?.credentialManager ?? 'sandbox');
	let credentialManagerOptions = $state<Record<string, string>>({ ...init?.credentialManagerOptions });
	const manager = $derived(credentialManagers.find((m) => m.masks && m.id === credentialManager));
	let credentialSource = $state(init?.credentialSource ?? 'none');
	let credentialSourceOptions = $state<Record<string, string>>({ ...init?.credentialSourceOptions });
	const source = $derived(credentialManagers.find((m) => m.source && m.id === credentialSource));
	const blankRow = (name = '', mode: CredentialMode = 'direct', injectHosts: string[] = []): CredRow => ({ name, mode, injectHosts, value: '', hasValue: false, hint: '' });
	/** A row for an agent's usual key, or null when the baseline gives no keys. A masked one goes only to that agent's model. */
	const agentKey = (name: string, h: HarnessInfo | undefined) =>
		base?.keys === 'none' ? null : base?.keys === 'masked' ? blankRow(name, 'masked', [...(h?.domains ?? [])]) : blankRow(name);
	function firstCredentials(): CredRow[] {
		if (init) return init.credentials.map((c) => ({ ...c, value: '' }));
		const rows = (base?.credentials ?? []).map((c) => blankRow(c.name, c.mode, [...c.injectHosts]));
		const own = rows.some((r) => r.name === 'ANTHROPIC_API_KEY') ? null : agentKey('ANTHROPIC_API_KEY', seedHarnesses.find((h) => h.id === 'claude-code'));
		return own ? [own, ...rows] : rows;
	}
	let credentials = $state<CredRow[]>(firstCredentials());

	let saving = $state(false);
	let error = $state('');
	let report = $state<AccessReport | null>(null);
	let fit = $state<SandboxFit[]>([]);
	/** What to compare with: the saved environment, or the file the rules were imported from. */
	let from = $state.raw<SwitchFrom | null>(
		init && { sandbox: init.sandbox, harness: init.harness, sandboxOptions: init.sandboxOptions, policyFile: init.policyFile }
	);
	let review = $state.raw<SwitchReview | null>(null);
	/** What is not like the baseline. Null when there is none. */
	let beyond = $state.raw<Difference[] | null>(null);
	let openSection = $state<Record<string, boolean>>({ sandbox: !init, import: false, policy: false, files: false, network: false, creds: !init });
	const fileInUse = $derived(report && report.policy.source !== 'form' ? report.policy : null);

	const current = $derived(harnesses.find((h) => h.id === harness) ?? harnesses[0]);
	/** Installed ones first. A container has its own copy, so the others can still be picked. */
	const agents = $derived([...harnesses].sort((a, b) => +b.installed - +a.installed));

	function pickHarness(id: HarnessId) {
		const prev = current;
		harness = id;
		const next = harnesses.find((h) => h.id === id)!;
		model = modelAfter(model, prev, next);
		// Offer the agent's usual key if no credential rows match it yet.
		for (const env of next.credentialEnv) {
			if (!credentials.some((c) => c.name === env)) {
				const blank = credentials.findIndex((c) => !c.value && !c.hasValue && prev.credentialEnv.includes(c.name));
				const row = agentKey(env, next);
				if (!row) continue;
				if (blank >= 0) credentials[blank] = row;
				else credentials.push(row);
			}
		}
	}

	function fillFrom(id: string, rules: ImportedRules) {
		if (rules.workspace && !workspace) workspace = rules.workspace;
		reads = rules.filesystem.reads;
		readWrite = rules.filesystem.readWrite.filter((p) => p !== workspace);
		denyRead = rules.filesystem.denyRead;
		allowRead = rules.filesystem.allowRead;
		denyWrite = rules.filesystem.denyWrite;
		editedDenyWrite = true;
		networkMode = rules.network.mode;
		allowedDomains = rules.network.allowedDomains;
		deniedDomains = rules.network.deniedDomains;
		allowLocalBinding = rules.network.allowLocalBinding;
		// The file says exactly what is allowed. Do not add to it.
		harnessDefaults = false;
		packageManagers = false;
		for (const c of rules.credentials) {
			const row = credentials.find((x) => x.name === c.name);
			if (row) Object.assign(row, { mode: c.mode, injectHosts: c.injectHosts });
			else credentials.push({ ...c, value: '', hasValue: false, hint: '' });
		}
		sandbox = id;
		sandboxOptions = { ...rules.options };
		policyMode = 'off';
		from = { sandbox: id, harness, sandboxOptions: { ...rules.options }, policyFile: { mode: 'off', path: '', addAgentNeeds } };
		Object.assign(openSection, { files: true, network: true });
	}

	/** Use a choice from the list of differences. */
	function pick(patch: EnvironmentPatch) {
		const next = applyPatch(payload(), patch);
		({ project, reads, readWrite, denyRead, allowRead, denyWrite } = next.filesystem);
		if (patch.filesystem) editedDenyWrite = true;
		({ allowedDomains, deniedDomains, packageManagers, harnessDefaults, allowLocalBinding } = next.network);
		networkMode = next.network.mode;
		policyMode = next.policyFile.mode;
		credentialManager = next.credentialManager;
		credentials = credentials
			.filter((c) => !patch.dropKeys?.includes(c.name))
			.map((c) => ({ ...c, mode: patch.keyModes?.[c.name] ?? c.mode }));
	}

	function payload() {
		return {
			id: existing?.id,
			name,
			workspace,
			harness,
			model,
			sandbox,
			sandboxOptions,
			approval,
			filesystem: { project, reads, readWrite, denyRead, allowRead, denyWrite },
			network: { mode: networkMode, allowedDomains, deniedDomains, packageManagers, harnessDefaults, allowLocalBinding },
			// Policy files are sandbox-runtime files. Other sandboxes refuse to run unless they are off.
			policyFile: { mode: backend.policyFiles ? policyMode : ('off' as const), path: policyPath, addAgentNeeds },
			credentialManager,
			credentialManagerOptions,
			credentialSource,
			credentialSourceOptions,
			credentials: credentials.map((c) => ({
				name: c.name,
				mode: c.mode,
				injectHosts: c.injectHosts,
				value: c.value || undefined
			}))
		};
	}

	// Live preview: recompile the policy on the server whenever the form changes.
	$effect(() => {
		const body = JSON.stringify({ ...payload(), ...(from ? { from } : {}) });
		let current = true;
		const t = setTimeout(async () => {
			const res = await fetch('/api/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
			if (!res.ok) return;
			const preview = await res.json();
			// A slow answer about an older version of the form must not replace a newer one.
			if (current) ({ report, fit, review, baseline: beyond } = preview);
		}, 250);
		return () => {
			current = false;
			clearTimeout(t);
		};
	});

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		error = '';
		try {
			const res = await fetch(existing ? `/api/environments/${existing.id}` : '/api/environments', {
				method: existing ? 'PUT' : 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(payload())
			});
			const data = await res.json();
			if (!res.ok) throw new Error(data.error ?? 'Save failed');
			await goto(`/environments/${data.id}`, { invalidateAll: true });
			for (const c of credentials) c.value = '';
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			saving = false;
		}
	}

	const fsSummary = $derived(
		fileInUse
			? `From ${fileInUse.source} policy file`
			: `${{ 'read-write': '', read: 'Project read-only · ', none: 'Project not shared · ' }[project]}${(project === 'read-write' ? 1 : 0) + readWrite.length} writable · ${denyRead.length} hidden · ${denyWrite.length} protected`
	);
	const policySummary = $derived(
		policyMode === 'off'
			? 'Off · always use the settings below'
			: fileInUse
				? `Using ${fileInUse.path}`
				: policyMode === 'custom'
					? `Custom: ${policyPath || '(no path)'}`
					: 'Auto · no .srt-settings.json found, using the settings below'
	);
	const netCount = $derived(
		allowedDomains.length + (harnessDefaults ? current.domains.length : 0) + (packageManagers ? defaults.packageDomains.length : 0)
	);
	const netSummary = $derived(
		fileInUse
			? `From ${fileInUse.source} policy file`
			: networkMode === 'none'
				? 'Off'
				: networkMode === 'open'
					? `Any website${deniedDomains.length ? ` except ${deniedDomains.length}` : ''}`
					: `Limited · ${netCount} domain${netCount === 1 ? '' : 's'} · package managers ${packageManagers ? 'on' : 'off'}`
	);
	const sandboxSummary = $derived(
		`${sandbox === 'auto' ? 'Automatic: ' : ''}${backend.label}${report ? (report.blocked ? ' · cannot start like this' : ' · can enforce these rules') : ''}`
	);
	const credSummary = $derived(
		credentials.filter((c) => c.name).length === 0
			? 'None'
			: credentials
					.filter((c) => c.name)
					.map((c) => `${c.name}${c.mode === 'masked' ? ' (masked)' : ''}${c.value || c.hasValue ? '' : source ? ` (from ${source.label})` : ' — not set'}`)
					.join(' · ')
	);
</script>

<div class="layout">
	<form class="box pad stack form" onsubmit={save}>
		<h1>{existing ? 'Edit environment' : 'New environment'}</h1>

		{#if base?.error}
			<div class="error small">The <a href="/baseline">baseline</a> cannot be used until it is fixed.{existing ? '' : ' Until then this form starts with everything locked down.'}</div>
		{:else if base && !existing}
			<div class="notice small">
				Starts from the <a href="/baseline">baseline</a>{base.name ? ` "${base.name}"` : ''}. Add what this environment needs. The panel shows what goes beyond it.
			</div>
		{/if}

		<label class="field">
			Name
			<input bind:value={name} placeholder="My app" required />
		</label>

		<label class="field">
			Workspace folder
			<span class="hint">The project folder on this machine. The agent works here. What it may do with it is under Files.</span>
			<input bind:value={workspace} placeholder="/home/you/code/my-app" required />
		</label>

		<fieldset class="field agents">
			<legend>Coding agent</legend>
			<div class="agent-grid">
				{#each agents as h (h.id)}
					<button
						type="button"
						class="agent"
						class:selected={harness === h.id}
						aria-pressed={harness === h.id}
						onclick={() => pickHarness(h.id)}
					>
						<strong>{h.label}</strong>
						<span class="small muted">{h.vendor}</span>
						<span class="tag {h.installed ? 'ok' : 'bad'}">{h.installed ? 'installed' : 'not installed'}</span>
					</button>
				{/each}
			</div>
			{#if !current.installed}
				<div class="notice small">
					<code>{current.binary}</code> was not found on this machine. Install it with:
					<pre class="mono">{current.installHint}</pre>
				</div>
			{/if}
			{#if current.notes}<div class="notice small">{current.notes}</div>{/if}
		</fieldset>

		<label class="field">
			Model
			<input bind:value={model} list="models" />
			<datalist id="models">
				{#each current.models as m}<option value={m}></option>{/each}
			</datalist>
		</label>

		<label class="field">
			From a terminal, the agent should
			<span class="hint">Chats in the browser always use "never ask".</span>
			<select bind:value={approval}>
				{#each Object.entries(APPROVAL) as [id, label]}
					<option value={id}>{label}{current.approvals.includes(id as ApprovalMode) ? '' : ` (${current.label} has no such mode)`}</option>
				{/each}
			</select>
		</label>

		<Section title="Sandbox" summary={sandboxSummary} bind:open={openSection.sandbox}>
			<SandboxPicker bind:value={sandbox} bind:options={sandboxOptions} {sandboxes} {fit} />
		</Section>

		{#if !existing}
			<Section title="Import rules" summary="From a config file you already have" bind:open={openSection.import}>
				<ImportRules {sandboxes} onimport={fillFrom} />
			</Section>
		{/if}

		{#if backend.policyFiles}
		<Section title="Policy file" summary={policySummary} bind:open={openSection.policy}>
			<div class="small muted">
				Already have a sandbox-runtime config? Serebro can use it instead of the Files and Network settings below.
				Credentials always come from this page.
			</div>
			<label class="check">
				<input type="radio" bind:group={policyMode} value="auto" />
				<span>
					<strong>Auto</strong>: use <code>.srt-settings.json</code> in the workspace, else <code>~/.srt-settings.json</code>,
					else the settings below
				</span>
			</label>
			<label class="check">
				<input type="radio" bind:group={policyMode} value="custom" />
				<span><strong>Custom file</strong>: always use a file you choose</span>
			</label>
			{#if policyMode === 'custom'}
				<input bind:value={policyPath} placeholder="~/policies/strict.json or sandbox/policy.json (relative to the workspace)" />
			{/if}
			<label class="check">
				<input type="radio" bind:group={policyMode} value="off" />
				<span><strong>Off</strong>: ignore policy files and use the settings below</span>
			</label>
			{#if policyMode !== 'off'}
				<label class="check">
					<input type="checkbox" bind:checked={addAgentNeeds} />
					<span>When a file is used, also allow what {current.label} needs: <code>{[...current.domains, ...current.writePaths].join(', ')}</code></span>
				</label>
			{/if}
			<div class="small muted">You can create and edit the file on the environment page after saving.</div>
		</Section>
		{/if}

		{#if fileInUse}
			<div class="notice small">
				Files and Network below are <strong>not used</strong>: the rules come from <code>{fileInUse.path}</code>.
			</div>
		{/if}

		<Section title="Files" summary={fsSummary} bind:open={openSection.files}>
			<div class="small muted">
				{#if backend.kind === 'process'}
					Writes are blocked everywhere except writable paths.
				{:else}
					Only the workspace and the paths granted here are in the sandbox. Nothing else on this machine is.
				{/if}
				Use absolute paths or <code>~/…</code>.
			</div>
			<div class="field-block">
				<h3>The project folder</h3>
				{#each [['read-write', 'Read and write', 'the agent can change your files'], ['read', 'Read only', 'the agent can look at your files but not change them'], ['none', 'Not shared', 'the agent starts in an empty folder of its own and cannot see the project']] as [id, label, help]}
					<label class="check">
						<input type="radio" name="project" bind:group={project} value={id} />
						<span><strong>{label}</strong>: {help}</span>
					</label>
				{/each}
			</div>
			<div class="field-block">
				<h3>Files you do not list</h3>
				<p class="small muted">Sandboxes differ here. Pick one of the last two to get the same in every sandbox.</p>
				{#each [['auto', `Whatever ${backend.label} does`, unlistedReads], ['listed', 'Hide them', 'the agent sees only system folders and what you list'], ['open', 'Let the agent read them', 'except the hidden paths below']] as [id, label, help]}
					<label class="check">
						<input type="radio" name="reads" bind:group={reads} value={id} />
						<span><strong>{label}</strong>: {help}</span>
					</label>
				{/each}
				{#if reads === 'listed' && backend.capabilities.reads.support === 'no'}<div class="notice small">{backend.label} cannot do this, so it will not start with this setting.</div>{/if}
				{#if reads === 'open' && backend.traits.reads === 'listed'}<div class="notice small">{backend.label} always hides them. List what the agent needs under "Extra readable folders".</div>{/if}
			</div>
			<div class="field-block">
				<h3>Extra writable folders</h3>
				{#if backend.capabilities.home.support !== 'no'}<p class="small muted">The agent's own config folder is always writable.</p>{/if}
				<ListEditor bind:items={readWrite} placeholder="~/code/shared-lib" />
			</div>
			<div class="field-block">
				<h3>Hidden (cannot read)</h3>
				{#if backend.capabilities.hide.support === 'no'}<p class="small muted">{backend.label} cannot hide something inside a folder it shares.</p>{/if}
				<p class="small muted">Pre-filled with folders that usually hold keys and logins.</p>
				<ListEditor bind:items={denyRead} placeholder="~/Documents" addLabel="Hide" />
			</div>
			<div class="field-block">
				<h3>Extra readable folders</h3>
				<p class="small muted">Also works for a folder inside a hidden one.</p>
				<ListEditor bind:items={allowRead} placeholder="~/Documents/specs" />
			</div>
			<div class="field-block">
				<h3>Never writable</h3>
				{#if !canProtect}<p class="small muted">{backend.label} cannot do this inside a writable folder.</p>{/if}
				<p class="small muted">Blocks writes even inside writable folders. Relative paths are inside the workspace.</p>
				<ListEditor bind:items={denyWrite} placeholder=".env" addLabel="Protect" />
			</div>
		</Section>

		<Section title="Network access" summary={netSummary} bind:open={openSection.network}>
			{#each [['limited', 'Only these websites', 'Everything not listed below is blocked.'], ['open', 'Any website', 'No limit, except websites you block below.'], ['none', 'Off', 'No network at all. The agent cannot reach its model unless the model runs inside the sandbox.']] as [id, label, help]}
				<label class="check">
					<input type="radio" name="network" bind:group={networkMode} value={id} />
					<span><strong>{label}</strong>: {help}</span>
				</label>
			{/each}
			{#if networkMode === 'limited' && backend.capabilities.domains.support === 'no'}
				<div class="notice small">{backend.label} cannot limit websites, so it will not start with this setting.</div>
			{/if}
			{#if networkMode === 'limited'}
				<label class="check">
					<input type="checkbox" bind:checked={harnessDefaults} />
					<span>Allow {current.label}'s model API <code>{current.domains.join(', ')}</code></span>
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={packageManagers} />
					<span>Allow package managers (npm, PyPI, crates.io, Go, GitHub)</span>
				</label>
				<div class="field-block">
					<h3>Allowed domains</h3>
					<p class="small muted">Wildcards like <code>*.example.com</code> work.</p>
					<ListEditor bind:items={allowedDomains} placeholder="api.example.com" />
				</div>
			{/if}
			{#if networkMode !== 'none'}
				<div class="field-block">
					<h3>Always blocked</h3>
					<ListEditor bind:items={deniedDomains} placeholder="tracker.example.com" addLabel="Block" />
				</div>
			{/if}
			{#if backend.kind === 'process'}
				<label class="check">
					<input type="checkbox" bind:checked={allowLocalBinding} />
					<span>Allow local ports (for dev servers)</span>
				</label>
			{/if}
		</Section>

		<Section title="Credentials" summary={credSummary} bind:open={openSection.creds}>
			<div class="small muted">
				Passed to the agent as environment variables. Values are stored on this server only and never shown again.
				<strong>Direct</strong>: the agent can read the real value. <strong>Masked</strong>: the agent sees a placeholder,
				and the real value is swapped in only on HTTPS requests to the hosts you list.
			</div>
			<div class="field-block">
				<h3>Who masks the keys</h3>
				<label class="check">
					<input type="radio" name="manager" bind:group={credentialManager} value="sandbox" />
					<span><strong>The sandbox</strong>: {backend.capabilities.masking.support === 'no' ? `${backend.label} cannot mask keys by itself` : `${backend.label} does it`}</span>
				</label>
				{#each credentialManagers.filter((m) => m.masks) as m (m.id)}
					<label class="check">
						<input type="radio" name="manager" bind:group={credentialManager} value={m.id} />
						<span>
							<strong>{m.label}</strong>: {m.summary}
							{#if !m.available}<span class="tag bad">not installed</span>{/if}
							{#if !backend.pairs}<span class="tag bad">not with {backend.label}</span>{/if}
							{#if backend.pairs === 'only-way-out' && backend.capabilities.domains.support === 'no'}
								With {backend.label} it also limits which websites the agent can reach, even without any key.
							{/if}
						</span>
					</label>
				{/each}
				{#if manager}
					{#each manager.checks.filter((c) => !c.ok) as c}<div class="notice small"><strong>{c.name}</strong>: {c.detail}.{#if c.fix}{' '}Fix: <code>{c.fix}</code>{/if}</div>{/each}
					<OptionFields fields={manager.options} bind:values={credentialManagerOptions} />
				{:else if credentialManager !== 'sandbox'}
					<div class="notice small">Serebro does not know "{credentialManager}". Put back its plugin, or pick another.</div>
				{/if}
			</div>
			<div class="field-block">
				<h3>Keys you leave without a value</h3>
				<label class="check">
					<input type="radio" name="source" bind:group={credentialSource} value="none" />
					<span><strong>Leave them out</strong>: the agent does not get them</span>
				</label>
				{#each credentialManagers.filter((m) => m.source) as m (m.id)}
					<label class="check">
						<input type="radio" name="source" bind:group={credentialSource} value={m.id} />
						<span>
							<strong>{m.label}</strong>: {m.source!.summary}
							{#if !m.available}<span class="tag bad">not installed</span>{/if}
						</span>
					</label>
				{/each}
				{#if source}
					{#each source.checks.filter((c) => !c.ok) as c}<div class="notice small"><strong>{c.name}</strong>: {c.detail}.{#if c.fix}{' '}Fix: <code>{c.fix}</code>{/if}</div>{/each}
					<div class="small muted">It looks each key up by its variable name when the agent starts. Serebro does not save the value. It also cannot hide it in a chat if the agent prints it, so mask it.</div>
					<OptionFields fields={source.source!.options} bind:values={credentialSourceOptions} />
				{:else if credentialSource !== 'none'}
					<div class="notice small">Serebro cannot look keys up with "{credentialSource}". Put back its plugin, or pick another.</div>
				{/if}
			</div>
			{#each credentials as c, i (i)}
				<div class="cred">
					<div class="cred-row">
						<input bind:value={c.name} placeholder="ENV_VAR_NAME" aria-label="Variable name" />
						<input
							type="password"
							bind:value={c.value}
							placeholder={c.hasValue ? `saved ${c.hint} — leave blank to keep` : source ? `empty: looked up with ${source.label}` : 'value'}
							aria-label="Value for {c.name}"
							autocomplete="off"
						/>
						<select bind:value={c.mode} aria-label="Mode for {c.name}">
							<option value="direct">Direct</option>
							<option value="masked">Masked</option>
						</select>
						<button type="button" class="ghost" aria-label="Remove {c.name}" onclick={() => credentials.splice(i, 1)}>✕</button>
					</div>
					{#if c.mode === 'masked'}
						<div class="small">
							Send the real value only to:
							<ListEditor bind:items={c.injectHosts} placeholder={current.domains[0] ?? 'api.example.com'} addLabel="Host" />
						</div>
					{/if}
				</div>
			{/each}
			<div>
				<button
					type="button"
					onclick={() => credentials.push(blankRow('', !base || base.keys === 'full' ? 'direct' : 'masked'))}
				>+ Add credential</button>
			</div>
		</Section>

		{#if error}<div class="error">{error}</div>{/if}

		<div class="row actions">
			<a class="btn" href={existing ? `/environments/${existing.id}` : '/'}>Cancel</a>
			<button class="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : existing ? 'Save changes' : 'Add environment'}</button>
		</div>
	</form>

	<aside class="side stack">
		{#if review}<div class="box pad"><Review {review} onpick={pick} /></div>{/if}
		{#if beyond}
			<section class="box pad stack" aria-label="Compared with the baseline">
				<div class="small">
					<strong>Compared with the <a href="/baseline">baseline</a></strong>:
					{beyond.some((d) => d.kind === 'looser') ? 'this environment gives the agent more.' : 'nothing goes beyond it.'}
				</div>
				{#if beyond.length}<DifferenceList differences={beyond} onpick={pick} />{/if}
			</section>
		{/if}
		<AccessPanel {report} />
	</aside>
</div>

<style>
	.layout { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr); gap: 20px; align-items: start; }
	@media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
	.side { position: sticky; top: 16px; }
	fieldset { border: 0; padding: 0; margin: 0; }
	legend { font-weight: 700; font-size: 0.85rem; text-transform: uppercase; margin-bottom: 6px; }
	.agents { display: flex; flex-direction: column; gap: 8px; }
	.agent-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; }
	.agent { flex-direction: column; align-items: flex-start; text-align: left; text-transform: none; gap: 4px; box-shadow: none; }
	.agent.selected { background: var(--accent); color: #111; box-shadow: 3px 3px 0 var(--line); }
	.agent.selected .muted { color: #333; }
	.notice pre { margin: 6px 0 0; white-space: pre-wrap; }
	.field-block { display: flex; flex-direction: column; gap: 6px; }
	.field-block p { margin: 0; }
	.check { display: flex; gap: 10px; align-items: flex-start; font-size: 0.92rem; }
	.check input { width: 18px; height: 18px; margin-top: 2px; flex: none; accent-color: #111; }
	.cred { border: 2px solid var(--line); padding: 8px; display: flex; flex-direction: column; gap: 8px; background: var(--bg); }
	.cred-row { display: grid; grid-template-columns: 1fr 1.3fr auto auto; gap: 6px; }
	@media (max-width: 640px) { .cred-row { grid-template-columns: 1fr; } }
	.cred-row select { width: auto; }
	.actions { justify-content: flex-end; }
</style>
