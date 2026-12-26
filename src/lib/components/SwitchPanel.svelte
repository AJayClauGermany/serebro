<script lang="ts">
	// Move a saved environment to another agent or sandbox without going through the whole form.
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { messageOf, modelAfter, send } from '#lib/client.ts';
	import { applyPatch } from '#lib/patch.ts';
	import type { AccessReport, EnvironmentPatch, EnvironmentView, HarnessInfo, SandboxBackendInfo, SandboxFit, SwitchReview } from '#lib/types.ts';
	import Command from './Command.svelte';
	import Review from './SwitchReview.svelte';

	let { env, harnesses, sandboxes }: { env: EnvironmentView; harnesses: HarnessInfo[]; sandboxes: SandboxBackendInfo[] } = $props();

	// The page makes a new panel for every saved version, so a draft always starts from what is saved.
	let draft = $state.raw<EnvironmentView>(untrack(() => env));
	let result = $state.raw<{ report: AccessReport; fit: SandboxFit[]; review: SwitchReview | null } | null>(null);
	let busy = $state(false);
	let error = $state('');

	const auto = $derived(sandboxes.find((b) => b.preferred));
	const picked = $derived(draft.sandbox === 'auto' ? auto : sandboxes.find((b) => b.id === draft.sandbox));
	const changed = $derived(draft.sandbox !== env.sandbox || draft.harness !== env.harness);
	const unsettled = $derived(result?.review?.differences.filter((d) => d.kind === 'blocked').length ?? 0);
	const installed = $derived(sandboxes.filter((b) => b.available || b.id === env.sandbox));
	const others = $derived(sandboxes.filter((b) => !installed.includes(b)));

	/** Start again from the saved environment, so choices made for another sandbox do not pile up. */
	function pick(harness: string, sandbox: string) {
		const [was, now] = [harnesses.find((h) => h.id === env.harness), harnesses.find((h) => h.id === harness)];
		const target = sandbox === 'auto' ? auto : sandboxes.find((b) => b.id === sandbox);
		draft = {
			...env,
			harness,
			sandbox,
			model: harness === env.harness || !now ? env.model : modelAfter(env.model, was, now),
			// Policy files are sandbox-runtime files. Other sandboxes refuse to run unless they are off.
			policyFile: target?.policyFiles ? env.policyFile : { ...env.policyFile, mode: 'off' }
		};
	}

	$effect(() => {
		const { sandbox, harness, sandboxOptions, policyFile } = env;
		const body = { ...draft, from: { sandbox, harness, sandboxOptions, policyFile } };
		if (!changed) {
			result = null;
			return;
		}
		let current = true;
		send<NonNullable<typeof result>>('POST', '/api/preview', body).then(
			(r) => current && ((result = r), (error = '')),
			(e) => current && (error = messageOf(e))
		);
		return () => void (current = false);
	});

	async function save() {
		busy = true;
		error = '';
		try {
			await send('PUT', `/api/environments/${env.id}`, draft);
			await invalidateAll();
		} catch (e) {
			error = messageOf(e);
		} finally {
			busy = false;
		}
	}
</script>

<section class="box pad stack">
	<h2>Switch agent or sandbox</h2>
	<p class="small muted">Your rules move along. Anything the new combination does differently is listed before you switch.</p>
	<div class="picks">
		<label class="field">
			Agent
			<select value={draft.harness} onchange={(e) => pick(e.currentTarget.value, draft.sandbox)}>
				{#each harnesses as h (h.id)}<option value={h.id}>{h.label}{h.installed ? '' : ' (not installed)'}</option>{/each}
			</select>
		</label>
		<label class="field">
			Sandbox
			<select value={draft.sandbox} onchange={(e) => pick(draft.harness, e.currentTarget.value)}>
				<option value="auto">Automatic{auto ? `: ${auto.label}` : ''}</option>
				{#each installed as b (b.id)}<option value={b.id}>{b.label}</option>{/each}
				{#if others.length}<optgroup label="Not installed here">{#each others as b (b.id)}<option value={b.id}>{b.label}</option>{/each}</optgroup>{/if}
			</select>
		</label>
	</div>

	{#if changed}
		{#if picked && !picked.available}
			<div class="notice small">
				{picked.label} cannot run on this machine yet.
				{#each picked.checks.filter((c) => !c.ok) as c}<div><strong>{c.name}</strong>: {c.detail}.{#if c.fix}{' '}Fix: <code>{c.fix}</code>{/if}</div>{/each}
			</div>
		{/if}
		{#if result?.review}
			<Review review={result.review} onpick={(patch: EnvironmentPatch) => (draft = applyPatch(draft, patch))} />
			{#if result.review.exported}
				<details>
					<summary class="small">Your rules as {result.review.exported.label}</summary>
					<div class="export"><Command text={result.review.exported.content} /></div>
				</details>
			{/if}
		{:else if result}
			<p class="small">This is the same sandbox and the same agent as now.</p>
		{/if}
		<div class="row actions">
			<button type="button" onclick={() => (draft = env)}>Cancel</button>
			<button type="button" class="primary" onclick={save} disabled={busy || !result || unsettled > 0}>{busy ? 'Switching…' : 'Switch'}</button>
		</div>
	{/if}
	{#if error}<div class="error small">{error}</div>{/if}
</section>

<style>
	p { margin: 0; }
	.picks { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
	summary { cursor: pointer; font-weight: 700; }
	.export { margin-top: 10px; }
	.actions { justify-content: flex-end; }
</style>
