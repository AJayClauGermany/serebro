<script lang="ts">
	// Fill the form from a config file another sandbox already uses.
	import { messageOf, send } from '#lib/client.ts';
	import type { ImportedRules, SandboxBackendInfo } from '#lib/types.ts';

	let { sandboxes, onimport }: { sandboxes: SandboxBackendInfo[]; onimport: (id: string, rules: ImportedRules) => void } = $props();
	const sources = $derived(sandboxes.filter((b) => b.imports));
	let from = $state('srt');
	let content = $state('');
	let error = $state('');
	let done = $state<ImportedRules | null>(null);

	async function run() {
		error = '';
		done = null;
		try {
			const rules = await send<ImportedRules>('POST', '/api/import', { sandbox: from, content });
			onimport(from, rules);
			done = rules;
			content = '';
		} catch (e) {
			error = messageOf(e);
		}
	}
</script>

<div class="small muted">Already have rules for one of these? Paste the file and the form below is filled in. Nothing is saved until you save.</div>
<select bind:value={from} aria-label="Kind of file">
	{#each sources as b}<option value={b.id}>{b.imports}</option>{/each}
</select>
<textarea rows="6" bind:value={content} placeholder="Paste the file here" aria-label="File content"></textarea>
<div><button type="button" onclick={run} disabled={!content.trim()}>Fill in the form</button></div>
{#if error}<div class="error small">{error}</div>{/if}
{#if done}
	<div class="notice small">
		The form is filled in. Check it before you save.
		{#if done.ignored.length}<div><strong>Not imported</strong>, because Serebro has no such setting: {done.ignored.join(', ')}</div>{/if}
	</div>
{/if}
