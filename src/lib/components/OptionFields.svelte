<script lang="ts">
	// Settings only one sandbox or credential manager understands.
	import type { SandboxOption } from '#lib/types.ts';

	let { fields, values = $bindable() }: { fields: SandboxOption[]; values: Record<string, string> } = $props();
</script>

{#each fields as o (o.id)}
	{#if o.type === 'boolean'}
		<label class="check">
			<input type="checkbox" checked={(values[o.id] ?? o.default) === 'true'} onchange={(e) => (values[o.id] = e.currentTarget.checked ? 'true' : '')} />
			<span><strong>{o.label}</strong>{#if o.help}<br /><span class="small muted">{o.help}</span>{/if}</span>
		</label>
	{:else}
		<label class="field">
			{o.label}
			{#if o.help}<span class="hint">{o.help}</span>{/if}
			{#if o.type === 'select'}
				<select value={values[o.id] ?? o.default} onchange={(e) => (values[o.id] = e.currentTarget.value)}>
					{#each o.choices ?? [] as c}<option value={c.value}>{c.label}</option>{/each}
				</select>
			{:else}
				<input value={values[o.id] ?? o.default} placeholder={o.placeholder ?? ''} oninput={(e) => (values[o.id] = e.currentTarget.value)} />
			{/if}
		</label>
	{/if}
{/each}

<style>
	.check { display: flex; gap: 10px; align-items: flex-start; font-size: 0.92rem; }
	.check input { width: 18px; height: 18px; margin-top: 2px; flex: none; accent-color: #111; }
</style>
