<script lang="ts">
	import { KIND } from '#lib/client.ts';
	import { CAPABILITIES, type Support } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const SIGN: Record<Support, string> = { yes: '✔', partial: '~', no: '–' };
	const WORD: Record<Support, string> = { yes: 'Yes', partial: 'Partly', no: 'No' };
	const VERIFIED = {
		run: 'Tested by running agents in it',
		config: 'Its settings file was checked by the vendor\'s own tool. Not run yet.',
		docs: 'Written from the vendor\'s documentation. Not run yet.'
	};
	const sorted = $derived([...data.sandboxes].sort((a, b) => +b.available - +a.available));
</script>

<main class="page stack">
	<div>
		<h1>Sandboxes</h1>
		<p class="muted lead">What each one can enforce. You write the rules once, and Serebro turns them into each sandbox's own settings. If a sandbox cannot enforce a rule, the environment does not start.</p>
	</div>

	<div class="box wrap">
		<table>
			<thead>
				<tr>
					<th scope="col">Sandbox</th>
					{#each CAPABILITIES as [id, label, help] (id)}<th scope="col" title={help}>{label}</th>{/each}
				</tr>
			</thead>
			<tbody>
				{#each sorted as b (b.id)}
					<tr>
						<th scope="row">
							<a href="#{b.id}">{b.label}</a>
							<span class="row"><span class="tag {b.available ? 'ok' : ''}">{b.available ? 'ready' : 'not installed'}</span><span class="small muted">{KIND[b.kind]}</span></span>
						</th>
						{#each CAPABILITIES as [id] (id)}
							{@const c = b.capabilities[id]}
							<td class={c.support} title={c.note ?? WORD[c.support]}><span aria-hidden="true">{SIGN[c.support]}</span><span class="sr">{WORD[c.support]}</span></td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<p class="small muted legend">✔ yes &nbsp; ~ partly, see below &nbsp; – no</p>

	<div class="cards">
		{#each sorted as b (b.id)}
			<article class="box pad stack" id={b.id}>
				<div class="spread">
					<h2>{b.label}</h2>
					<div class="row">
						{#if b.preferred}<span class="tag acc">used by Automatic</span>{/if}
						<span class="tag {b.available ? 'ok' : ''}">{b.available ? 'ready' : 'not installed'}</span>
					</div>
				</div>
				<p>{b.summary}</p>
				{#if b.limited}<div class="notice small">{b.limited}</div>{/if}
				{#if !b.available}
					<div class="notice small">
						{#each b.checks.filter((c) => !c.ok) as c}<div><strong>{c.name}</strong>: {c.detail}.{#if c.fix}{' '}Fix: <code>{c.fix}</code>{/if}</div>{/each}
					</div>
				{/if}
				{#if CAPABILITIES.some(([id]) => b.capabilities[id].note) || b.quirks.length}
					<ul class="small">
						{#each CAPABILITIES as [id, label] (id)}{#if b.capabilities[id].note}<li><strong>{label}:</strong> {b.capabilities[id].note}</li>{/if}{/each}
						{#each b.quirks as q}<li>{q}</li>{/each}
					</ul>
				{/if}
				<div class="small muted foot">
					{VERIFIED[b.verified]}{b.imports ? ` · Imports: ${b.imports}` : ''} · Browser chats: {b.chat ? 'yes' : 'no'}
					{#if b.plugin}{' · '}From plugin <code>{b.plugin}</code>{/if}
					{#if b.homepage}{' · '}<a href={b.homepage} target="_blank" rel="noreferrer">{b.vendor || 'Website'}</a>{/if}
				</div>
			</article>
		{/each}
	</div>

	<section class="box pad stack">
		<h2>Plugins</h2>
		<p class="small muted">Add a sandbox or a coding agent of your own by putting an <code>.mjs</code> file in <code>{data.pluginDir}</code> and restarting Serebro. A plugin runs with Serebro's full access, so only use ones you trust.</p>
		{#each data.plugins as p (p.file)}
			<div class={p.error ? 'error small' : 'small'}><code>{p.file}</code>: {p.error ? `not loaded. ${p.error}` : `adds ${[...p.sandboxes, ...p.harnesses].join(', ') || 'nothing'}`}</div>
		{:else}<div class="small">No plugins.</div>{/each}
	</section>

	<section class="box pad stack">
		<h2>Not supported yet</h2>
		<p class="small muted">Others people use, and why Serebro does not set them up itself. A plugin can add any of them.</p>
		<ul class="small others">{#each data.catalog as c (c.name)}<li><a href={c.homepage} target="_blank" rel="noreferrer">{c.name}</a> <span class="muted">{c.kind}.</span> {c.why}</li>{/each}</ul>
	</section>
</main>

<style>
	.lead { max-width: 75ch; margin: 6px 0 0; }
	.wrap { overflow-x: auto; position: relative; }
	table { border-collapse: collapse; width: 100%; min-width: 820px; }
	th, td { border: 2px solid var(--line); padding: 8px 10px; text-align: center; }
	tr > :first-child { border-left: 0; text-align: left; }
	tr > :last-child { border-right: 0; }
	thead th { border-top: 0; background: var(--accent); color: #111; font-size: 0.72rem; text-transform: uppercase; vertical-align: bottom; }
	tbody tr:last-child > * { border-bottom: 0; }
	tbody th { font-size: 0.92rem; min-width: 190px; }
	tbody th a { text-decoration: none; }
	td { font-weight: 900; font-size: 1.1rem; }
	td.yes { background: var(--ok-bg); }
	td.partial { background: var(--warn-bg); }
	td.no { color: var(--muted); }
	.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	.legend { margin: 0; }
	.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 460px), 1fr)); gap: 20px; }
	.cards p { margin: 0; }
	ul { margin: 0; padding-left: 18px; }
	li { margin-bottom: 4px; }
	.foot { margin-top: auto; }
	.others { columns: 2 420px; column-gap: 32px; }
	.others li { break-inside: avoid; }
	code { overflow-wrap: anywhere; }
	article { scroll-margin-top: 12px; }
</style>
