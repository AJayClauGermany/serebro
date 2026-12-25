<script lang="ts">
	// How to start this environment from a terminal.
	import { messageOf, send } from '#lib/client.ts';
	import type { LaunchView } from '#lib/types.ts';
	import Command from './Command.svelte';

	let { envId, view, blocked }: { envId: string; view: LaunchView; blocked: boolean } = $props();
	let fresh = $state<LaunchView | null>(null);
	let busy = $state(false);
	let error = $state('');
	const launch = $derived(fresh ?? view);

	async function prepare() {
		busy = true;
		error = '';
		try {
			fresh = await send<LaunchView>('POST', `/api/environments/${envId}/launch`);
		} catch (e) {
			error = messageOf(e);
		} finally {
			busy = false;
		}
	}
</script>

<section class="box pad stack">
	<div class="spread">
		<h2>Launch from a terminal</h2>
		{#if !blocked}<button class:primary={!launch.script || launch.stale} onclick={prepare} disabled={busy}>{busy ? 'Preparing…' : launch.script ? 'Prepare again' : 'Prepare'}</button>{/if}
	</div>
	{#if blocked}
		<p class="small muted">This environment cannot start yet. The reason is under "What the agent can touch".</p>
	{:else if launch.script}
		{#if launch.stale}<div class="notice small">Something changed since this was prepared. Prepare it again before you use it.</div>{/if}
		<p class="small muted">Run this in any terminal on this machine. Anything you add after it goes to the agent.</p>
		<Command text={launch.script} />
	{:else}
		<p class="small muted">
			Writes the sandbox's settings and one script that starts the agent with exactly these rules. Your keys go in a file only you
			can read.
		</p>
	{/if}
	{#if error}<div class="error small">{error}</div>{/if}
	{#each launch.notes as n}<div class="notice small">{n}</div>{/each}
	{#if launch.steps.length}
		<details>
			<summary class="small">What it runs</summary>
			<div class="stack steps">
				{#each launch.steps as s}
					<div class="stack step"><h3>{s.title}</h3><Command text={s.command} /></div>
				{/each}
			</div>
		</details>
		<details>
			<summary class="small">Files it uses</summary>
			<div class="stack steps">
				{#each launch.files as f}
					<div class="stack step">
						<code>{f.path}</code>
						{#if f.content === null}<span class="small muted">Holds your keys, so it is not shown here.</span>{:else if f.content}<Command text={f.content} />{:else}<span class="small muted">Empty: it stands in for hidden files.</span>{/if}
					</div>
				{/each}
			</div>
		</details>
	{/if}
</section>

<style>
	p { margin: 0; }
	summary { cursor: pointer; font-weight: 700; }
	.steps { margin-top: 10px; }
	.step { gap: 6px; }
	code { word-break: break-all; }
</style>
