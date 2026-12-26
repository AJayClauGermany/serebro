<script lang="ts">
	// What is not the same after moving to another sandbox or agent, with the settings that settle it.
	import type { Difference, EnvironmentPatch, SwitchReview } from '#lib/types.ts';

	let { review, onpick }: { review: SwitchReview; onpick: (patch: EnvironmentPatch) => void } = $props();

	const KIND: Record<Difference['kind'], [string, string]> = {
		blocked: ['cannot start', 'bad'],
		looser: ['agent can do more', 'warn'],
		stricter: ['agent can do less', 'ok'],
		note: ['different', '']
	};
	const EFFECT = { looser: 'gives the agent more', stricter: 'gives the agent less', same: '' };
	const blocked = $derived(review.differences.filter((d) => d.kind === 'blocked').length);
	const name = (x: { sandbox: string; harness: string }, other: { sandbox: string; harness: string }) =>
		[x.harness !== other.harness ? x.harness : '', x.sandbox !== other.sandbox ? x.sandbox : ''].filter(Boolean).join(' in ');
</script>

<section class="review" aria-label="What changes">
	<div class="small">
		<strong>{name(review.from, review.to)} → {name(review.to, review.from)}</strong>:
		{#if !review.differences.length}
			your rules work the same.
		{:else}
			your rules stay the same, and {review.differences.length === 1 ? 'one thing is' : `${review.differences.length} things are`} different.
			{#if blocked}<strong>{blocked === 1 ? 'One' : blocked} must be settled first.</strong>{/if}
		{/if}
	</div>
	<ul>
		{#each review.differences as d (d.id)}
			<li class={d.kind}>
				<div class="row"><span class="tag {KIND[d.kind][1]}">{KIND[d.kind][0]}</span></div>
				<div class="title">{d.title}</div>
				{#if d.before || d.after}
					<div class="small change">
						{#if d.before}<span class="muted">{d.before}</span>{/if}{#if d.before && d.after}<span class="arrow" aria-hidden="true">→</span><span class="sr">, now </span>{/if}{#if d.after}<span>{d.after}</span>{/if}
					</div>
				{/if}
				{#if d.choices.length}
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
</section>

<style>
	.review { display: flex; flex-direction: column; gap: 10px; }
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
