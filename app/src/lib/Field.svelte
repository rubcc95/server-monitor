<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		label,
		hint,
		children
	}: {
		label?: string;
		/** Texto de ayuda bajo el control. */
		hint?: string;
		children: Snippet;
	} = $props();
</script>

<label class="field">
	{#if label}<span class="label">{label}</span>{/if}
	{@render children()}
	{#if hint}<span class="hint">{hint}</span>{/if}
</label>

<style>
	.field {
		display: grid;
		gap: 0.3rem;
		min-width: 0;
		color: #94a3b8;
		font-size: 0.85rem;
	}
	.label {
		font-weight: 500;
	}
	.hint {
		color: #64748b;
		font-size: 0.78rem;
		line-height: 1.35;
	}
	.field :global(input),
	.field :global(select) {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		font: inherit;
		font-size: 0.9rem;
		padding: 0.5rem 0.6rem;
		color: #e2e8f0;
		background: #0b1425;
		border: 1px solid #334155;
		border-radius: 8px;
	}
	.field :global(input:focus-visible),
	.field :global(select:focus-visible) {
		outline: 2px solid #38bdf8;
		outline-offset: 1px;
		border-color: #38bdf8;
	}
	.field :global(input:disabled) {
		color: #64748b;
		background: #0d1729;
	}
	@media (max-width: 640px) {
		/* 16px evita el zoom automatico al enfocar en iOS. */
		.field :global(input),
		.field :global(select) {
			font-size: 1rem;
		}
	}
</style>
