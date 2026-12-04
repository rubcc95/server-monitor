<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { IconifyIcon } from '@iconify/types';
	import { page } from '$app/state';
	import Icon from '@iconify/svelte';
	import backIcon from '@iconify-icons/mdi/chevron-left';
	import IconButton from './IconButton.svelte';
	import WindowControls from './WindowControls.svelte';

	type NavItem = {
		/** Nombre accesible del boton; si no hay icono, se muestra como texto. */
		label: string;
		/** Si se omite, el boton muestra `label` como texto. */
		icon?: IconifyIcon;
		/** Numero de avisos pendientes; se muestra como burbuja. */
		badge?: number;
		/** Oculta el boton en pantallas moviles. */
		desktopOnly?: boolean;
	} & (
		| {
				/** Si se indica, el boton navega a esa ruta. */
				href: string;
				onclick?: (event: MouseEvent) => void;
		  }
		| {
				href?: never;
				/** Accion a ejecutar al pulsar el boton. */
				onclick: (event: MouseEvent) => void;
		  }
	);

	let {
		title,
		back = null,
		nav = [],
		children,
		below
	}: {
		title: string;
		/** Si se indica, muestra la flecha de volver hacia esa ruta. */
		back?: string | null;
		nav?: NavItem[];
		/** Contenido opcional a la derecha (badges, estado, etc.). */
		children?: Snippet;
		/** Contenido fijo bajo la cabecera (por ejemplo, una barra de pestañas). */
		below?: Snippet;
	} = $props();

	function isActive(href: string): boolean {
		return href === '/'
			? page.url.pathname === '/'
			: page.url.pathname.startsWith(href);
	}
</script>

<div class="head-wrap" data-tauri-drag-region>
	<header class="page-head">
		<div class="head-inner" data-tauri-drag-region>
			<div class="head-left" data-tauri-drag-region>
				{#if back}
					<a class="back" href={back} aria-label="Volver">
						<Icon icon={backIcon} width="16" height="16" aria-hidden="true" />
					</a>
				{/if}
				<h1 data-tauri-drag-region>{title}</h1>
			</div>

			<div class="head-actions">
				{#if nav.length > 0}
					<nav>
						{#each nav as item (item.href ?? item.label)}
							<IconButton
								icon={item.icon}
								label={item.label}
								href={item.href}
								onclick={item.onclick}
								active={item.href ? isActive(item.href) : false}
								badge={item.badge}
								desktopOnly={item.desktopOnly ?? false}
							/>
						{/each}
					</nav>
				{/if}

				{#if children}
					<div class="head-right">
						{@render children()}
					</div>
				{/if}
			</div>
		</div>

		<WindowControls />
	</header>

	{#if below}
		<div class="head-below">
			{@render below()}
		</div>
	{/if}
</div>

<style>
	/*
	 * La cabecera no scrollea: es hermana de PageScroll dentro de `main`, que
	 * es una columna flex de altura fija. Su fondo cruza la ventana entera
	 * (hace de barra de titulo) y el contenido se alinea a 1200px; los
	 * controles de ventana quedan anclados al borde derecho real.
	 */
	.head-wrap {
		flex: 0 0 auto;
		box-sizing: border-box;
		width: 100%;
		padding:
			calc(1rem + env(safe-area-inset-top, 0px))
			0
			1.25rem;
		background: #0f172a;
		user-select: none;
	}
	.page-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: nowrap;
		box-sizing: border-box;
		width: 100%;
		min-height: 2rem;
		padding:
			0
			calc(0.5rem + env(safe-area-inset-right, 0px))
			1rem
			calc(1rem + env(safe-area-inset-left, 0px));
		border-bottom: 1px solid #1e293b;
	}
	.head-inner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex: 1 1 auto;
		flex-wrap: wrap;
		box-sizing: border-box;
		width: 100%;
		max-width: 1200px;
		min-width: 0;
		margin-inline: auto;
	}
	.head-actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
		margin-left: auto;
	}
	.head-left {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-width: 0;
	}
	.back {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		box-sizing: border-box;
		width: 2rem;
		height: 2rem;
		padding: 0;
		color: #94a3b8;
		text-decoration: none;
		border: 1px solid #1e293b;
		border-radius: 6px;
	}
	.back:hover {
		color: #38bdf8;
		border-color: #334155;
	}
	h1 {
		font-size: 1rem;
		font-weight: 700;
		letter-spacing: 0.02em;
		margin: 0;
		overflow-wrap: anywhere;
	}
	nav {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.head-right {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.head-below {
		display: block;
		box-sizing: border-box;
		width: 100%;
		max-width: 1200px;
		min-width: 0;
		margin-inline: auto;
		padding:
			0
			calc(1rem + env(safe-area-inset-right, 0px))
			0
			calc(1rem + env(safe-area-inset-left, 0px));
	}
</style>
