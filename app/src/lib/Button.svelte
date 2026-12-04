<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { IconifyIcon } from '@iconify/types';
	import Icon from '@iconify/svelte';

	let {
		variant = 'secondary',
		icon,
		href,
		label,
		type = 'button',
		disabled = false,
		/** Ocupa todo el ancho en pantallas de movil. */
		fullWidth = false,
		onclick,
		children
	}: {
		variant?: 'primary' | 'secondary' | 'danger';
		icon?: IconifyIcon;
		/** Si se indica, el control se renderiza como enlace. */
		href?: string;
		/** Nombre accesible; obligatorio en botones que solo muestran icono. */
		label?: string;
		type?: 'button' | 'submit';
		disabled?: boolean;
		fullWidth?: boolean;
		onclick?: (event: MouseEvent) => void;
		children?: Snippet;
	} = $props();
</script>

{#if href}
	<a
		class="btn {variant}"
		class:full={fullWidth}
		{href}
		aria-label={label}
		title={label}
		{onclick}
	>
		{#if icon}<Icon icon={icon} width="18" height="18" aria-hidden="true" />{/if}
		{#if children}{@render children()}{/if}
	</a>
{:else}
	<button
		class="btn {variant}"
		class:full={fullWidth}
		{type}
		{disabled}
		aria-label={label}
		title={label}
		{onclick}
	>
		{#if icon}<Icon icon={icon} width="18" height="18" aria-hidden="true" />{/if}
		{#if children}{@render children()}{/if}
	</button>
{/if}

<style>
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.45rem;
		box-sizing: border-box;
		min-height: 2.25rem;
		padding: 0.45rem 0.8rem;
		font: inherit;
		font-size: 0.875rem;
		font-weight: 600;
		color: #cbd5e1;
		text-align: center;
		text-decoration: none;
		background: #16233d;
		border: 1px solid #334155;
		border-radius: 6px;
		cursor: pointer;
		transition:
			color 0.15s ease,
			background 0.15s ease,
			border-color 0.15s ease;
	}
	.btn:hover {
		color: #e2e8f0;
		background: #1b2a49;
		border-color: #38bdf8;
	}
	.btn:focus-visible {
		outline: 2px solid #38bdf8;
		outline-offset: 2px;
	}
	.btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.btn.primary {
		color: #04121f;
		background: #38bdf8;
		border-color: #38bdf8;
	}
	.btn.primary:hover:not(:disabled) {
		background: #7dd3fc;
		border-color: #7dd3fc;
	}
	.btn.danger {
		color: #f87171;
	}
	.btn.danger:hover:not(:disabled) {
		background: rgb(248 113 113 / 10%);
		border-color: #f87171;
	}
	@media (max-width: 640px) {
		.btn {
			min-height: 2.6rem;
		}
		.btn.full {
			width: 100%;
		}
	}
</style>
