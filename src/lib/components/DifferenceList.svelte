<script lang="ts">
	// Differences in what the agent can do, with the settings that settle each one.
	import type { Difference, EnvironmentPatch } from '#lib/types.ts';

	let { differences, onpick }: { differences: Difference[]; onpick?: (patch: EnvironmentPatch) => void } = $props();

	const KIND: Record<Difference['kind'], [string, string]> = {
		blocked: ['cannot start', 'bad'],
		looser: ['agent can do more', 'warn'],
		stricter: ['agent can do less', 'ok'],
		note: ['different', '']
	};
	const EFFECT = { looser: 'gives the agent more', stricter: 'gives the agent less', same: '' };
</script>

<ul>
	{#each differences as d (d.id)}
		<li class={d.kind}>
			<div class="row"><span class="tag {KIND[d.kind][1]}">{KIND[d.kind][0]}</span></div>
			<div class="title">{d.title}</div>
			{#if d.before || d.after}
				<div class="small change">
					{#if d.before}<span class="muted">{d.before}</span>{/if}{#if d.before && d.after}<span class="arrow" aria-hidden="true">→</span><span class="sr">, now </span>{/if}{#if d.after}<span>{d.after}</span>{/if}
				</div>
			{/if}
			{#if d.choices.length && onpick}
				<div class="row choices">
					{#each d.choices as c (c.label)}
						<button type="button" class="small" title={EFFECT[c.effect]} onclick={() => onpick(c.patch)}>{c.label}{#if c.effect === 'looser'}<span class="more">more access</span>{/if}</button>
					{/each}
				</div>
			{:else if d.kind === 'blocked'}
				<div class="small muted">No single setting solves this. Edit the environment, or pick something else.</div>
			{/if}
			{#if d.link}<a class="small" href={d.link.href}>{d.link.label}</a>{/if}
		</li>
	{/each}
</ul>

<style>
	ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
	li { border: 2px solid var(--line); border-left-width: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; background: var(--panel); }
	li.blocked { border-left-color: var(--bad); }
	li.looser { border-left-color: var(--accent); }
	li.stricter { border-left-color: var(--ok); }
	.tag.warn { background: var(--warn-bg); }
	.title { font-weight: 700; font-size: 0.92rem; overflow-wrap: anywhere; }
	.change { overflow-wrap: anywhere; }
	.arrow { margin: 0 6px; }
	.choices button { text-transform: none; padding: 5px 10px; box-shadow: 2px 2px 0 var(--line); text-align: left; }
	.more { font-weight: 400; color: var(--muted); }
	.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
