<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	const at = $derived(page.url.pathname);
	const NAV = [['/', 'Environments'], ['/baseline', 'Baseline'], ['/sandboxes', 'Sandboxes'], ['/harnesses', 'Agents']] as const;
	const here = (href: string) => (href === '/' ? !NAV.some(([other]) => other !== '/' && at.startsWith(other)) : at.startsWith(href));
</script>

<svelte:head>
	<title>Serebro</title>
	<link
		rel="icon"
		href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><rect width='16' height='16' fill='%23ffd23f' stroke='%23111' stroke-width='3'/></svg>"
	/>
</svelte:head>

<header class="top">
	<a href="/" class="brand">Serebro</a>
	<nav class="row" aria-label="Main">
		{#each NAV as [href, label]}<a {href} aria-current={here(href) ? 'page' : undefined}>{label}</a>{/each}
	</nav>
	<a class="btn new" href="/environments/new">+ New environment</a>
</header>

{@render children()}

<style>
	.top {
		display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
		padding: 12px 20px; border-bottom: 2px solid var(--line); background: var(--panel);
	}
	.brand {
		font-weight: 900; font-size: 1.2rem; text-transform: uppercase; text-decoration: none;
		background: var(--accent); color: #111; border: 2px solid var(--line); padding: 2px 10px;
	}
	nav a { font-weight: 800; text-transform: uppercase; font-size: 0.85rem; text-decoration: none; padding: 4px 8px; border-bottom: 4px solid transparent; }
	nav a:hover, nav a[aria-current] { border-bottom-color: var(--accent); }
	.new { margin-left: auto; }
	@media (max-width: 640px) { .new { display: none; } .top { gap: 8px; } }
</style>
