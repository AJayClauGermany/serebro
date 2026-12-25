<script lang="ts">
	import { goto } from '$app/navigation';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let starting = $state('');

	const envName = (id: string) => data.environments.find((e) => e.env.id === id)?.env.name ?? 'deleted';

	async function newChat(environmentId: string) {
		starting = environmentId;
		const res = await fetch('/api/sessions', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ environmentId })
		});
		const s = await res.json();
		starting = '';
		if (res.ok) goto(`/sessions/${s.id}`);
	}
</script>

<main class="page stack">
	{#if !data.system.ready}
		<section class="box pad stack error-box">
			<h2>No sandbox can run on this machine yet</h2>
			{#each data.system.checks.filter((c) => !c.ok) as c}
				<div><strong>{c.name}</strong>: {c.detail}. Fix: <code>{c.fix}</code></div>
			{/each}
			<div class="small">Or use another one: <a href="/sandboxes">see all sandboxes</a>.</div>
		</section>
	{/if}

	<div class="grid">
		<section class="stack">
			<div class="spread">
				<h1>Environments</h1>
				<a class="btn primary" href="/environments/new">+ New environment</a>
			</div>

			{#if data.environments.length === 0}
				<div class="box pad stack empty">
					<h2>No environments yet</h2>
					<p>
						An environment puts a coding agent and a sandbox together: which folder it works in, and exactly which files,
						websites and keys it can use. Set it up once here, then start it from a terminal or chat with it in the browser.
					</p>
					<div><a class="btn primary" href="/environments/new">Create your first environment</a></div>
				</div>
			{/if}

			{#each data.environments as { env, access } (env.id)}
				{@const agent = data.system.harnesses.find((h) => h.id === env.harness)}
				<article class="box env">
					<div class="env-head spread">
						<div>
							<h2><a href="/environments/{env.id}">{env.name}</a></h2>
							<code class="muted">{env.workspace}</code>
						</div>
						<div class="row"><span class="tag acc">{agent?.label ?? env.harness}</span><span class="tag">{access.sandbox.label}</span></div>
					</div>
					<div class="facts">
						<div><span class="n">{access.filesystem.readWrite.length}</span> writable paths</div>
						<div><span class="n">{access.filesystem.denyRead.length}</span> hidden paths</div>
						<div><span class="n">{access.network.mode === 'open' ? 'Any' : access.network.allowed.length}</span> {access.network.mode === 'open' ? 'website' : 'domains'}</div>
						<div><span class="n">{access.credentials.direct.length + access.credentials.masked.length}</span> credentials</div>
					</div>
					{#if access.blocked}
						<div class="error small">Cannot start: {access.blocked.split('\n').slice(0, 2).join(' ')}</div>
					{:else if access.warnings.length}
						<div class="notice small">⚠ {access.warnings[0]}{access.warnings.length > 1 ? ` (+${access.warnings.length - 1} more)` : ''}</div>
					{/if}
					<div class="row actions">
						<a class="btn primary" href="/environments/{env.id}">Launch &amp; test</a>
						{#if access.sandbox.chat && agent?.chat && !access.blocked}<button onclick={() => newChat(env.id)} disabled={starting === env.id}>▶ New chat</button>{/if}
						<a class="btn" href="/environments/{env.id}/edit">Edit</a>
					</div>
				</article>
			{/each}
		</section>

		<aside class="stack">
			<h1>Recent chats</h1>
			<div class="box">
				{#if data.sessions.length === 0}
					<p class="pad muted">No chats yet.</p>
				{:else}
					<ul class="sessions">
						{#each data.sessions as s (s.id)}
							<li>
								<a href="/sessions/{s.id}">
									<strong>{s.title}</strong>
									<span class="small muted">{envName(s.environmentId)} · {s.harness} · {new Date(s.updatedAt).toLocaleString()}</span>
								</a>
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<div class="box pad stack small">
				<h3>System</h3>
				<div><strong>Sandboxes ready:</strong> {data.system.sandboxes.filter((b) => b.available).map((b) => b.label).join(', ') || 'none'}</div>
				<div><strong>Agents installed:</strong> {data.system.harnesses.filter((h) => h.installed).map((h) => h.label).join(', ') || 'none'}</div>
				{#each data.system.plugins.filter((p) => p.error) as p}<div class="error">Plugin {p.file} was not loaded: {p.error}</div>{/each}
				<div class="muted">Data folder: <code>{data.system.dataDir}</code></div>
			</div>
		</aside>
	</div>
</main>

<style>
	.grid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 24px; align-items: start; }
	@media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
	.error-box { background: var(--bad-bg); }
	.empty p { margin: 0; max-width: 60ch; }
	.env { display: flex; flex-direction: column; }
	.env > * { padding: 12px 16px; }
	.env-head { border-bottom: 2px solid var(--line); }
	.env-head h2 a { text-decoration: none; }
	.env-head code { word-break: break-all; }
	.facts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0; padding: 0; border-bottom: 2px solid var(--line); }
	.facts > div { padding: 10px 16px; border-right: 2px solid var(--line); font-size: 0.8rem; text-transform: uppercase; font-weight: 700; }
	.facts > div:last-child { border-right: 0; }
	@media (max-width: 640px) { .facts { grid-template-columns: repeat(2, 1fr); } .facts > div:nth-child(2) { border-right: 0; } .facts > div:nth-child(-n + 2) { border-bottom: 2px solid var(--line); } }
	.n { display: block; font: 900 1.4rem var(--mono); }
	.env .notice, .env .error { margin: 12px 16px 0; overflow-wrap: anywhere; }
	.sessions { list-style: none; margin: 0; padding: 0; }
	.sessions li { border-bottom: 2px solid var(--line); }
	.sessions li:last-child { border-bottom: 0; }
	.sessions a { display: flex; flex-direction: column; padding: 10px 14px; text-decoration: none; }
	.sessions a:hover { background: var(--accent); color: #111; }
	.sessions a:hover .muted { color: #333; }
</style>
