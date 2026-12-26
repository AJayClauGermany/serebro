<script lang="ts">
	// Pick a sandbox, seeing at once which ones can enforce the rules in the form.
	import { KIND } from '#lib/client.ts';
	import type { SandboxBackendInfo, SandboxFit } from '#lib/types.ts';
	import OptionFields from './OptionFields.svelte';

	let {
		value = $bindable(),
		options = $bindable(),
		sandboxes,
		fit
	}: { value: string; options: Record<string, string>; sandboxes: SandboxBackendInfo[]; fit: SandboxFit[] } = $props();

	const picked = $derived(sandboxes.find((b) => (value === 'auto' ? b.preferred : b.id === value)) ?? sandboxes[0]);
	const ready = $derived(sandboxes.filter((b) => b.available || b.id === value));
	const others = $derived(sandboxes.filter((b) => !ready.includes(b)));
	const fitOf = (id: string) => fit.find((f) => f.id === id);
</script>

{#snippet row(b: SandboxBackendInfo)}
	{@const f = fitOf(b.id)}
	<label class="opt" class:on={value === b.id}>
		<input type="radio" name="sandbox" bind:group={value} value={b.id} />
		<span class="what">
			<span class="row"><strong>{b.label}</strong><span class="tag">{KIND[b.kind]}</span>{#if !b.available}<span class="tag bad">not installed</span>{/if}{#if f}<span class="tag {f.ok ? 'ok' : 'bad'}">{f.ok ? 'can enforce this' : 'cannot enforce this'}</span>{/if}</span>
			<span class="small muted">{f && !f.ok ? f.reason : b.summary}</span>
		</span>
	</label>
{/snippet}

<div class="list" role="radiogroup" aria-label="Sandbox">
	<label class="opt" class:on={value === 'auto'}>
		<input type="radio" name="sandbox" bind:group={value} value="auto" />
		<span class="what">
			<strong>Automatic</strong>
			<span class="small muted">Uses {sandboxes.find((b) => b.preferred)?.label} on this machine.</span>
		</span>
	</label>
	{#each ready as b (b.id)}{@render row(b)}{/each}
</div>
{#if others.length}
	<details>
		<summary class="small">{others.length} more, not installed here</summary>
		<div class="list more">{#each others as b (b.id)}{@render row(b)}{/each}</div>
	</details>
{/if}

{#if !picked.available}
	<div class="notice small">
		{picked.label} cannot run on this machine yet:
		{#each picked.checks.filter((c) => !c.ok) as c}
			<div><strong>{c.name}</strong>: {c.detail}.{#if c.fix}{' '}Fix: <code>{c.fix}</code>{/if}</div>
		{/each}
	</div>
{/if}
{#if picked.quirks.length}
	<div class="notice small">
		<strong>Good to know about {picked.label}</strong>
		<ul>{#each picked.quirks as q}<li>{q}</li>{/each}</ul>
	</div>
{/if}
<OptionFields fields={picked.options} bind:values={options} />

<style>
	.list { display: flex; flex-direction: column; border: 2px solid var(--line); }
	.more { margin-top: 8px; }
	.opt { display: flex; gap: 10px; padding: 10px 12px; cursor: pointer; align-items: flex-start; }
	.opt + .opt { border-top: 2px solid var(--line); }
	.opt.on { background: var(--bg); box-shadow: inset 6px 0 0 var(--accent); }
	.opt input { width: 18px; height: 18px; margin: 2px 0 0; flex: none; accent-color: #111; }
	.what { display: flex; flex-direction: column; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
	summary { cursor: pointer; font-weight: 700; }
	ul { margin: 4px 0 0; padding-left: 18px; }
</style>
