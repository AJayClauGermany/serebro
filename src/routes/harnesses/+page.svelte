<script lang="ts">
	import { APPROVAL } from '#lib/client.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<main class="page stack">
	<div>
		<h1>Coding agents</h1>
		<p class="muted lead">Every agent keeps its settings in a different place and format. Look at them and change them here.</p>
	</div>
	<div class="cards">
		{#each data.harnesses as h (h.id)}
			<article class="box pad stack">
				<div class="spread">
					<h2>{h.label}</h2>
					<span class="tag {h.installed ? 'ok' : ''}">{h.installed ? 'installed' : 'not installed'}</span>
				</div>
				{#if !h.installed}<code class="small">{h.installHint}</code>{/if}
				{#if h.settings?.error}
					<div class="error small">{h.settings.error}</div>
				{:else if h.settings}
					<dl class="small">
						{#if h.settings.model !== undefined}<dt>Model</dt><dd>{h.settings.model ?? 'its own default'}</dd>{/if}
						{#if h.settings.approval}<dt>Asks first</dt><dd>{h.settings.approval.value ? APPROVAL[h.settings.approval.value] : (h.settings.approval.raw ?? 'its own default')}</dd>{/if}
						{#if h.settings.mcp}<dt>MCP servers</dt><dd>{h.settings.mcp.map((m) => m.name).join(', ') || 'none'}</dd>{/if}
					</dl>
				{/if}
				<div class="small muted foot">
					Browser chats: {h.chat ? 'yes' : 'no'}{#if h.plugin}{' · '}From plugin <code>{h.plugin}</code>{/if}{#if h.homepage}{' · '}<a href={h.homepage} target="_blank" rel="noreferrer">{h.vendor}</a>{/if}
				</div>
				{#if h.hasSettings}<div><a class="btn" href="/harnesses/{h.id}">Settings</a></div>{/if}
			</article>
		{/each}
	</div>
</main>

<style>
	.lead { margin: 6px 0 0; }
	.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 360px), 1fr)); gap: 20px; }
	dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; margin: 0; }
	dt { font-weight: 800; }
	dd { margin: 0; overflow-wrap: anywhere; }
	.foot { margin-top: auto; }
	code { overflow-wrap: anywhere; }
</style>
