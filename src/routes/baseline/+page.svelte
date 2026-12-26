<script lang="ts">
	// The baseline: one shared file with the rules every environment starts from.
	import { untrack } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { formatOf, parseText, setLevel } from '#lib/baseline-text.ts';
	import { messageOf, send } from '#lib/client.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const AREAS = [
		{
			id: 'files',
			label: 'Project files',
			levels: [['none', 'No access'], ['read', 'Read'], ['read-write', 'Read and write']]
		},
		{ id: 'network', label: 'Network', levels: [['off', 'Off'], ['on', 'On']] },
		{ id: 'credentials', label: 'Credentials', levels: [['none', 'Nothing'], ['masked', 'Masked'], ['full', 'Full value']] }
	] as const;

	const EXAMPLE = `[files.paths]
".env" = "read"            # in the project

[files.paths."~/work"]
"." = "read"               # ~/work itself
clients = "none"           # but not this folder
"clients/acme" = "read-write"  # except this one in it

[credentials.keys]
NPM_TOKEN = { access = "masked", hosts = ["registry.npmjs.org"] }`;

	const saved = $derived(data.content ?? '');
	let text = $state(untrack(() => data.draft?.content ?? data.content ?? data.lockedDown));
	let errors = $state<string[]>([]);
	let message = $state('');
	let busy = $state(false);
	const dirty = $derived(text.trim() !== saved.trim());

	/** The file as data, or null while it is not valid. */
	const doc = $derived.by((): Record<string, any> | null => {
		try {
			return parseText(text) as Record<string, any>;
		} catch {
			return null;
		}
	});
	const levelOf = (area: (typeof AREAS)[number]) => doc?.[area.id]?.access ?? area.levels[0][0];
	async function save() {
		busy = true;
		errors = [];
		message = '';
		try {
			const res = await fetch('/api/baseline', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text }) });
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				errors = body.errors ?? [body.error ?? 'Save failed'];
				return;
			}
			message = 'Saved. New environments start from it.';
			// The draft is saved now, so it is no longer "from" an environment.
			await goto('/baseline', { refreshAll: true, replace: true, reset: false });
		} catch (e) {
			errors = [messageOf(e)];
		} finally {
			busy = false;
		}
	}

	async function remove() {
		if (!confirm('Remove the baseline? Your environments stay as they are.')) return;
		errors = [];
		message = '';
		try {
			await send('DELETE', '/api/baseline');
			await invalidateAll();
			text = data.lockedDown;
		} catch (e) {
			errors = [messageOf(e)];
		}
	}

	async function open(e: Event & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		const file = input.files?.[0];
		if (!file) return;
		text = await file.text();
		errors = [];
		message = `${file.name} is in the editor. Check it, then save.`;
		input.value = '';
	}

	function download() {
		const url = URL.createObjectURL(new Blob([text], { type: formatOf(text) === 'json' ? 'application/json' : 'application/toml' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = `baseline.${formatOf(text)}`;
		a.click();
		URL.revokeObjectURL(url);
	}
</script>

<main class="page stack">
	<div>
		<h1>Baseline</h1>
		<p class="muted lead">
			One file that says how much an agent may do, for any agent and any sandbox. New environments start from it, and existing ones are compared with it.
			What it does not mention is locked down. It holds no keys, so you can share it.
		</p>
	</div>

	{#if data.error}
		<div class="error small pre"><strong>The saved file cannot be used.</strong> New environments start with everything locked down until it is fixed.{'\n'}{data.error}</div>
	{/if}
	{#if data.draft}
		<div class="notice small">
			Made from <strong>{data.draft.name}</strong>. Not saved yet.
			{#if data.draft.left.length}<div><strong>Left out</strong>, because a baseline has no place for it: {data.draft.left.join(', ')}</div>{/if}
		</div>
	{/if}

	<div class="layout">
		<section class="box pad stack">
			<div class="areas">
				{#each AREAS as area (area.id)}
					<fieldset disabled={!doc}>
						<legend>{area.label}</legend>
						{#each area.levels as [id, label] (id)}
							<label><input type="radio" name={area.id} value={id} checked={levelOf(area) === id} onchange={() => (text = setLevel(text, area.id, id))} /> {label}</label>
						{/each}
					</fieldset>
				{/each}
			</div>
			<div class="spread">
				<label for="baseline-text" class="small"><code>{data.path}</code></label>
				{#if dirty}<span class="tag acc">unsaved</span>{:else}<span class="tag ok">in use</span>{/if}
			</div>
			<textarea id="baseline-text" class="editor" rows="20" spellcheck="false" bind:value={text}></textarea>
			{#if errors.length}<div class="error small"><strong>Not saved.</strong><ul>{#each errors as e (e)}<li>{e}</li>{/each}</ul></div>{/if}
			{#if message}<div class="notice small">{message}</div>{/if}
			<div class="row">
				<button class="primary" onclick={save} disabled={busy || !dirty}>{busy ? 'Saving…' : 'Check & save'}</button>
				<button onclick={download}>Download</button>
				<label class="btn file">Open a file<input type="file" accept=".toml,.json" onchange={open} /></label>
				{#if data.content !== null}<button class="danger" onclick={remove}>Remove</button>{/if}
			</div>
			<details class="small">
				<summary>Exceptions you can add</summary>
				<ul>
					<li><strong>Paths</strong> are <code>"none"</code>, <code>"read"</code> or <code>"read-write"</code>. They can be nested: the deepest one wins. Always put them in quotes.</li>
					<li><strong>network</strong>: <code>allow</code>, <code>block</code> (lists of websites), <code>modelApi</code>, <code>packages</code>, <code>localPorts</code> (<code>true</code> to allow)</li>
					<li><strong>Keys</strong> are <code>"none"</code>, <code>"masked"</code> or <code>"full"</code>.</li>
				</ul>
				<pre class="example">{EXAMPLE}</pre>
			</details>
		</section>

		<aside class="stack">
			<section class="box pad stack">
				<h2>Environments</h2>
				{#each data.environments as e (e.id)}
					<div class="line">
						<div class="spread">
							<a href="/environments/{e.id}">{e.name}</a>
							{#if e.more}<span class="tag {e.more.length ? 'warn' : 'ok'}">{e.more.length ? `${e.more.length} beyond` : 'within'}</span>{/if}
						</div>
						{#if e.more?.length}<div class="small muted">{e.more.join(' · ')}</div>{/if}
						<a class="small" href="/baseline?from={e.id}" data-sveltekit-reload>Make a baseline from this</a>
					</div>
				{:else}<p class="small muted">None yet.</p>{/each}
			</section>
			{#if data.sandboxes.length}
				<section class="box pad stack">
					<h2>Sandboxes</h2>
					<p class="small muted">Which ones can enforce the saved baseline exactly, on their own. A credential manager can add limits on websites and masked keys to some of the others.</p>
					{#each data.sandboxes as s (s.id)}
						<div class="line">
							<div class="spread"><span>{s.label}</span><span class="tag {s.ok ? 'ok' : 'bad'}">{s.ok ? 'can' : 'cannot'}</span></div>
							{#if s.reason}<div class="small muted">{s.reason}</div>{/if}
						</div>
					{/each}
				</section>
			{/if}
		</aside>
	</div>
</main>

<style>
	.lead { max-width: 75ch; margin: 6px 0 0; }
	.layout { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 20px; align-items: start; }
	@media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
	.areas { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
	fieldset { border: 2px solid var(--line); margin: 0; padding: 8px 12px; display: flex; flex-direction: column; gap: 4px; }
	legend { font-weight: 800; padding: 0 4px; }
	fieldset label { display: flex; gap: 8px; align-items: center; font-size: 0.92rem; }
	fieldset input { width: 16px; height: 16px; accent-color: #111; }
	.editor { font: 0.82rem/1.45 var(--mono); resize: vertical; tab-size: 2; }
	.file { cursor: pointer; }
	.file input { position: absolute; width: 1px; height: 1px; opacity: 0; }
	.file:focus-within { outline: 3px solid var(--accent); }
	.pre { white-space: pre-wrap; }
	.example { overflow-x: auto; margin: 8px 0 0; padding: 10px; border: 2px solid var(--line); font: 0.78rem/1.5 var(--mono); }
	.line { border-top: 2px solid var(--line); padding-top: 8px; display: flex; flex-direction: column; gap: 4px; overflow-wrap: anywhere; }
	.tag.warn { background: var(--warn-bg); }
	summary { cursor: pointer; font-weight: 700; }
	ul { margin: 6px 0 0; padding-left: 18px; }
	li { margin-bottom: 4px; }
	p { margin: 0; }
	code { overflow-wrap: anywhere; }
</style>
