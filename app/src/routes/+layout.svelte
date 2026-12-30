<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { invoke } from '@tauri-apps/api/core';
	import favicon from '../lib/assets/favicon.svg';
	import { auth } from '../lib/auth.svelte';
	import Login from '../lib/Login.svelte';
	import { monitor } from '../lib/monitor.svelte';
	import { ensureNotificationPermission } from '../lib/notifications';
	import { screens } from '../lib/screens.svelte';
	import { updater } from '../lib/updater.svelte';
	import ToastHost from '../lib/ToastHost.svelte';
	import WelcomeModal from '../lib/WelcomeModal.svelte';
	import WindowControls from '../lib/WindowControls.svelte';
	import WindowFrame from '../lib/WindowFrame.svelte';
	import { appWindow } from '../lib/window.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	/** Ruta principal: destino de Esc y de los botones de volver. */
	const MAIN_ROUTE = '/';

	/** Ruta inicial pedida por linea de comandos (p. ej. `-d` / `--dashboard`). */
	let pendingInitialRoute = $state<string | null>(null);

	const currentRoute = (): string => page.url.pathname.replace(/\/+$/, '') || MAIN_ROUTE;

	/**
	 * Esc sale de cualquier ruta hacia la principal (el dashboard incluido, lo
	 * que ademas devuelve la ventana a su tamanio normal). Se respeta el evento
	 * ya gestionado por un componente, como el menu de alertas.
	 */
	function onKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		if (!auth.username) return;
		if (currentRoute() === MAIN_ROUTE) return;
		void goto(MAIN_ROUTE);
	}

	onMount(() => {
		// Estado de la ventana nativa (maximizado, controles y tiradores).
		void appWindow.start();
		void auth.init();
		void screens.start();
		void updater.start();

		if (appWindow.desktop) {
			void invoke<string | null>('take_initial_route')
				.then((route) => {
					if (route) pendingInitialRoute = route;
				})
				.catch(() => {
					// En entornos sin el comando nativo no hay ruta inicial forzada.
				});
		}

		const report = (): void => {
			const route = auth.username ? currentRoute() : '/';
			void screens.report(route, document.visibilityState === 'visible');
		};
		report();
		document.addEventListener('visibilitychange', report);

		// Las notificaciones del sistema estan siempre activas: se pide permiso
		// una vez. En web debe salir de un gesto del usuario.
		if (!__WEB__) {
			void ensureNotificationPermission();
			return () => document.removeEventListener('visibilitychange', report);
		}

		const requestPermission = (): void => {
			window.removeEventListener('pointerdown', requestPermission);
			void ensureNotificationPermission();
		};
		window.addEventListener('pointerdown', requestPermission, { passive: true, once: true });

		return () => {
			document.removeEventListener('visibilitychange', report);
			window.removeEventListener('pointerdown', requestPermission);
		};
	});

	// La ruta (o la sesion) cambia sin recargar: Rust necesita saberlo para el
	// presentador y para el reparto de carriles. En el login no cuenta como
	// dashboard aunque la URL siga apuntando alli.
	$effect(() => {
		const route = auth.username ? currentRoute() : '/';
		untrack(() => {
			void screens.report(route, document.visibilityState === 'visible');
		});
	});

	// `username` solo cambia al entrar o salir: el token rota en cada peticion.
	// `untrack` evita que el efecto dependa del token o de las escrituras de
	// `reset()` (toasts/logs), que de otro modo lo reejecutan en bucle.
	$effect(() => {
		const signedIn = auth.username !== null;

		untrack(() => {
			if (signedIn) void monitor.load();
			else monitor.reset();
		});
	});

	// Si el ejecutable se lanzo con `-d` / `--dashboard`, navega una sola vez
	// al dashboard en cuanto hay sesion activa.
	$effect(() => {
		const signedIn = auth.username !== null;
		const route = pendingInitialRoute;
		if (!signedIn || !route) return;

		untrack(() => {
			pendingInitialRoute = null;
			if (currentRoute() !== route) void goto(route, { replaceState: true });
		});
	});

	onDestroy(() => {
		appWindow.stop();
		monitor.stopAll();
		screens.stop();
		updater.stop();
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<div class="app">
	{#if appWindow.desktop && !auth.username}
		<!--
			El login no usa PageHeader: sin barra del sistema necesita su propia
			franja para arrastrar la ventana y poder cerrarla.
		-->
		<div class="win-bar" data-tauri-drag-region>
			<span class="win-bar-title" data-tauri-drag-region>Server Monitor</span>
			<WindowControls />
		</div>
	{/if}
	<main>
		{#if !auth.ready}
			<div class="boot" aria-hidden="true"></div>
		{:else if auth.username}
			{@render children()}
		{:else}
			<Login />
		{/if}
	</main>
</div>
<WindowFrame />
<ToastHost />
{#if auth.username}
	<WelcomeModal />
{/if}

<style>
	:global(html) {
		height: 100%;
	}
	:global(body) {
		height: 100%;
		margin: 0;
		/*
		 * La pagina no scrollea: el unico scroll es el de PageScroll, que vive
		 * debajo de la cabecera. Asi la barra no recorre la zona fija.
		 */
		overflow: hidden;
		font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
		background: #0f172a;
		color: #e2e8f0;
	}
	.app {
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		height: 100dvh;
		overflow: hidden;
	}
	main {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		min-height: 0;
	}
	.win-bar {
		display: flex;
		flex: 0 0 auto;
		align-items: center;
		gap: 0.75rem;
		box-sizing: border-box;
		height: 2.25rem;
		padding: 0 0.35rem 0 0.75rem;
		background: #0f172a;
		border-bottom: 1px solid #1e293b;
		user-select: none;
	}
	.win-bar-title {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		color: #94a3b8;
		font-size: 0.8rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.boot {
		flex: 1 1 auto;
	}
</style>
