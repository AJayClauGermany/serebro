<script lang="ts">
	// A command to run in a terminal, with a button that copies it.
	let { text }: { text: string } = $props();
	let copied = $state(false);
	let box = $state<HTMLPreElement>();

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			// The browser refused. Select the text so it can be copied by hand.
			if (box) getSelection()?.selectAllChildren(box);
		}
	}
</script>

<div class="cmd">
	<pre bind:this={box}>{text}</pre>
	<button type="button" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
</div>

<style>
	.cmd { display: flex; align-items: stretch; border: 2px solid var(--line); background: var(--bg); }
	pre { flex: 1; min-width: 0; margin: 0; padding: 8px 10px; font: 0.82rem var(--mono); white-space: pre-wrap; word-break: break-all; max-height: 220px; overflow: auto; }
	button { box-shadow: none; border: 0; border-left: 2px solid var(--line); font-size: 0.75rem; padding: 4px 12px; min-width: 76px; justify-content: center; }
	button:hover, button:active { transform: none; box-shadow: none; background: var(--accent); color: #111; }
</style>
