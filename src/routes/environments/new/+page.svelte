<script lang="ts">
	import EnvironmentForm from '#lib/components/EnvironmentForm.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<main class="page">
	<EnvironmentForm harnesses={data.harnesses} sandboxes={data.sandboxes} credentialManagers={data.credentialManagers} defaults={data.defaults} baseline={data.baseline} />
</main>
