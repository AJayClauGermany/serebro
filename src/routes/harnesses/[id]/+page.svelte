<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { APPROVAL, messageOf, send } from '#lib/client.ts';
	import type { ApprovalMode, HarnessSettingsView } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const h = $derived(data.harness);
	const s = $derived(data.settings);

	let model = $state(untrack(() => data.settings.model ?? ''));
	let approval = $state<string>(untrack(() => data.settings.approval?.value ?? ''));
	let add = $state({ name: '', transport: 'stdio' as 'stdio' | 'http' | 'sse', target: '', pairs: '' });
	let from = $state(untrack(() => data.others[0]?.id ?? ''));
	let error = $state('');
	let saved = $state('');
	let busy = $state(false);

	const source = $derived(data.others.find((o) => o.id === from));
	const copyable = $derived(source?.servers.filter((n) => !s.mcp?.some((m) => m.name === n)) ?? []);

	async function change(body: Record<string, unknown>, done: string) {
		busy = true;
		error = saved = '';
		try {
			await send<HarnessSettingsView>('PATCH', `/api/harnesses/${h.id}`, { hash: s.hash, ...body });
			await invalidateAll();
			saved = done;
			return true;
		} catch (e) {
			error = messageOf(e);
			return false;
		} finally {
			busy = false;
		}
	}

	/** Splits a command line the simple way: spaces, with quotes around anything that has some. */
	const words = (text: string) => [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);

	async function addServer(e: SubmitEvent) {
		e.preventDefault();
		const pairs = Object.fromEntries(
			add.pairs.split('\n').flatMap((l) => {
				const at = l.indexOf('=');
				return at > 0 ? [[l.slice(0, at).trim(), l.slice(at + 1).trim()]] : [];
			})
		);
		const [command, ...args] = words(add.target);
		const server =
			add.transport === 'stdio'
				? { name: add.name, transport: add.transport, command: command ?? '', args, env: pairs }
				: { name: add.name, transport: add.transport, url: add.target, headers: pairs };
		if (await change({ addMcp: server }, `Added ${add.name}.`)) add = { name: '', transport: add.transport, target: '', pairs: '' };
	}
</script>

<main class="page stack narrow">
	<div class="spread">
		<h1>{h.label}</h1>
		<a class="btn" href="/harnesses">All agents</a>
	</div>
	<section class="box pad stack small">
		{#each s.files as f}
			<div class="row"><strong>{f.what}</strong> <code>{f.path}</code>{#if !f.exists}<span class="muted">(will be created)</span>{/if}</div>
		{/each}
		<div class="muted">These are the agent's own settings on this machine, used with and without a sandbox. Comments and other settings in the files are kept. Before each change, the old file is copied to Serebro's data folder.</div>
	</section>

	{#if s.error}<div class="error">{s.error}</div>{/if}
	{#if error}<div class="error" role="alert">{error}</div>{/if}
	{#if saved}<div class="notice" role="status">{saved}</div>{/if}

	{#if !s.error}
		{#if s.model !== undefined || s.approval}
			<section class="box pad stack">
				<h2>Defaults</h2>
				<p class="small muted">Used when an environment does not set its own.</p>
				{#if s.model !== undefined}
					<label class="field">
						Model
						<span class="hint">Leave empty for the agent's own default.</span>
						<span class="inline">
							<input bind:value={model} list="models" />
							<button type="button" disabled={busy || model.trim() === (s.model ?? '')} onclick={() => change({ model: model.trim() || null }, 'Saved the model.')}>Save</button>
						</span>
					</label>
					<datalist id="models">{#each h.models.filter((m) => m !== 'default') as m}<option value={m}></option>{/each}</datalist>
				{/if}
				{#if s.approval}
					<label class="field">
						Approvals
						<span class="inline">
							<select bind:value={approval}>
								<option value="">{s.approval.raw !== null && s.approval.value === null ? `Something else: ${s.approval.raw}` : "The agent's own default"}</option>
								{#each s.approval.choices as c}<option value={c}>{APPROVAL[c as ApprovalMode]}</option>{/each}
							</select>
							<button type="button" disabled={busy || approval === (s.approval.value ?? '')} onclick={() => change({ approval: approval || null }, 'Saved.')}>Save</button>
						</span>
					</label>
					{#if approval === 'auto'}<div class="notice small">This also applies when you start {h.label} without a sandbox. Then nothing stops it.</div>{/if}
				{/if}
			</section>
		{/if}

		{#if s.mcp}
			<section class="box pad stack">
				<h2>MCP servers</h2>
				{#each s.mcp as m (m.name)}
					<div class="server">
						<div class="info">
							<div class="row"><strong>{m.name}</strong><span class="tag">{m.transport}</span>{#if !m.enabled}<span class="tag">off</span>{/if}</div>
							<code>{m.target}</code>
							{#if m.envNames.length || m.headerNames.length}<span class="small muted">Sets {[...m.envNames, ...m.headerNames].join(', ')}</span>{/if}
						</div>
						<button type="button" class="ghost" aria-label="Remove {m.name}" disabled={busy} onclick={() => confirm(`Remove "${m.name}" from ${h.label}?`) && change({ removeMcp: m.name }, `Removed ${m.name}.`)}>✕</button>
					</div>
				{:else}<p class="small muted">None yet.</p>{/each}

				{#if data.others.length}
					<h3>Copy from another agent</h3>
					<div class="inline">
						<select bind:value={from} aria-label="Agent to copy from">{#each data.others as o}<option value={o.id}>{o.label}: {o.servers.join(', ')}</option>{/each}</select>
						<button type="button" disabled={busy || !copyable.length} onclick={() => change({ copyMcp: { from, names: copyable } }, `Copied ${copyable.join(', ')}.`)}>{copyable.length ? `Copy ${copyable.length}` : 'Nothing new'}</button>
					</div>
					<p class="small muted">Keys in those settings are copied too, translated to {h.label}'s format.</p>
				{/if}

				<h3>Add one</h3>
				<form class="stack" onsubmit={addServer}>
					<div class="inline">
						<input bind:value={add.name} placeholder="name" aria-label="Name" required />
						<select bind:value={add.transport} aria-label="Kind">
							<option value="stdio">Command</option>
							<option value="http">HTTP address</option>
							<option value="sse">SSE address</option>
						</select>
					</div>
					<input bind:value={add.target} required aria-label={add.transport === 'stdio' ? 'Command' : 'Address'} placeholder={add.transport === 'stdio' ? 'npx -y @modelcontextprotocol/server-filesystem ~/docs' : 'https://example.com/mcp'} />
					<textarea rows="2" bind:value={add.pairs} aria-label={add.transport === 'stdio' ? 'Variables' : 'Headers'} placeholder={add.transport === 'stdio' ? 'Variables, one per line: TOKEN=value' : 'Headers, one per line: Authorization=Bearer …'}></textarea>
					<div><button type="submit" class="primary" disabled={busy}>Add server</button></div>
				</form>
			</section>
		{/if}
	{/if}
</main>

<style>
	.narrow { max-width: 820px; }
	p { margin: 0; }
	.inline { display: flex; gap: 8px; }
	.inline > :first-child { flex: 1; min-width: 0; }
	.inline select { width: auto; max-width: 100%; }
	.inline > select:first-child { flex: 1; }
	.server { display: flex; justify-content: space-between; gap: 8px; border: 2px solid var(--line); padding: 8px 10px; background: var(--bg); }
	.info { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
	code { overflow-wrap: anywhere; }
</style>
