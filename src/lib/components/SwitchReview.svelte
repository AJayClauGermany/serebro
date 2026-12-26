<script lang="ts">
	// What is not the same after moving to another sandbox or agent, with the settings that settle it.
	import type { EnvironmentPatch, SwitchReview } from '#lib/types.ts';
	import DifferenceList from './DifferenceList.svelte';

	let { review, onpick }: { review: SwitchReview; onpick: (patch: EnvironmentPatch) => void } = $props();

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
	<DifferenceList differences={review.differences} {onpick} />
</section>

<style>
	.review { display: flex; flex-direction: column; gap: 10px; }
</style>
