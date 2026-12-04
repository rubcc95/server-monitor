<script lang="ts">
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();
</script>

<div class="column">
	{@render children()}
</div>

<style>
	.column {
		width: 100%;
		max-width: 40rem;
		min-width: 0;
		margin-inline: auto;
	}
</style>
