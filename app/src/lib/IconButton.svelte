<script lang="ts">
	import type { IconifyIcon } from '@iconify/types';
	import Icon from '@iconify/svelte';

	let {
		icon,
		label,
		href,
		active = false,
		badge,
		desktopOnly = false,
		onclick
	}: {
		/** Si se omite, se muestra `label` como texto. */
		icon?: IconifyIcon;
		/** Nombre accesible del boton; si no hay icono, se muestra como texto. */
		label: string;
		/** Si se indica, el control se renderiza como enlace. */
		href?: string;
		active?: boolean;
		/** Numero de avisos pendientes; se muestra como burbuja. */
		badge?: number;
		/** Oculta el control en pantallas moviles. */
		desktopOnly?: boolean;
		onclick?: (event: MouseEvent) => void;
	} = $props();
</script>

{#if href}
	<a class="icon-btn {desktopOnly ? 'desktop-only' : ''}" class:active class:labeled={!icon} {href} aria-label={label} title={label} {onclick}>
		{#if icon}
			<Icon {icon} width="16" height="16" aria-hidden="true" />
		{:else}
			<span class="label" aria-hidden="true">{label}</span>
		{/if}
		{#if badge}<span class="bubble">{badge > 99 ? '99+' : badge}</span>{/if}
	</a>
{:else}
	<button type="button" class="icon-btn {desktopOnly ? 'desktop-only' : ''}" class:labeled={!icon} aria-label={label} title={label} {onclick}>
		{#if icon}
			<Icon {icon} width="16" height="16" aria-hidden="true" />
		{:else}
			<span class="label" aria-hidden="true">{label}</span>
		{/if}
		{#if badge}<span class="bubble">{badge > 99 ? '99+' : badge}</span>{/if}
	</button>
{/if}

<style>
	.icon-btn {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		box-sizing: border-box;
		width: 2rem;
		height: 2rem;
		padding: 0;
		color: #cbd5e1;
		text-decoration: none;
		background: #16233d;
		border: 1px solid #334155;
		border-radius: 6px;
		cursor: pointer;
		transition:
			color 0.15s ease,
			border-color 0.15s ease,
			background 0.15s ease;
	}
	.icon-btn.active,
	.icon-btn:hover {
		color: #e2e8f0;
		border-color: #38bdf8;
		background: #1b2a49;
	}
	.icon-btn.labeled {
		width: auto;
		padding-inline: 0.65rem;
	}
	.label {
		font-size: 0.8rem;
		font-weight: 600;
		line-height: 1;
		white-space: nowrap;
	}
	.icon-btn:focus-visible {
		outline: 2px solid #38bdf8;
		outline-offset: 2px;
	}
	.bubble {
		position: absolute;
		top: -0.4rem;
		right: -0.4rem;
		box-sizing: border-box;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.15rem;
		height: 1.15rem;
		padding: 0;
		border-radius: 50%;
		overflow: hidden;
		background: #eb4545;
		color: #cbd5e1;
		font-size: 0.6rem;
		font-weight: 700;
		line-height: 1;
		font-variant-numeric: tabular-nums;
		box-shadow: 0 0 0 1px rgb(56 189 248 / 25%);
	}
	@media (max-width: 640px) {
		.icon-btn {
			width: 2.25rem;
			height: 2.25rem;
		}
		.icon-btn.desktop-only {
			display: none;
		}
	}
</style>
