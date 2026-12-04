<script lang="ts">
	import { appWindow } from './window.svelte';
	import type { ResizeDirection } from './window.svelte';
	import { screens } from './screens.svelte';

	type Zone = { dir: ResizeDirection; cls: string };

	/** Bordes y esquinas: el orden solo importa para el z-order (esquinas arriba). */
	const zones: Zone[] = [
		{ dir: 'North', cls: 'n' },
		{ dir: 'South', cls: 's' },
		{ dir: 'West', cls: 'w' },
		{ dir: 'East', cls: 'e' },
		{ dir: 'NorthWest', cls: 'nw' },
		{ dir: 'NorthEast', cls: 'ne' },
		{ dir: 'SouthWest', cls: 'sw' },
		{ dir: 'SouthEast', cls: 'se' }
	];

	function start(dir: ResizeDirection, event: PointerEvent): void {
		if (event.button !== 0) return;
		// Evita que el tirador se quede "pegado" a la seleccion de la pagina.
		event.preventDefault();
		void appWindow.startResize(dir);
	}
</script>

<!--
	Tiradores invisibles de redimensionado. Hacen falta al quitar la barra
	del sistema (sobre todo en Linux, donde la ventana ya no tiene marco).
	En maximizado desaparecen: la ventana ocupa la pantalla y no se redimensiona.
	Igual en el fullscreen del dashboard, que Rust mantiene a pantalla completa.
-->
{#if appWindow.desktop && !appWindow.maximized && !screens.role.fullscreen}
	<div class="resize-layer" aria-hidden="true">
		{#each zones as zone (zone.dir)}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="rz {zone.cls}" onpointerdown={(event) => start(zone.dir, event)}></div>
		{/each}
	</div>
{/if}

<style>
	.resize-layer {
		position: fixed;
		inset: 0;
		z-index: 900;
		pointer-events: none;
	}
	.rz {
		position: absolute;
		pointer-events: auto;
		touch-action: none;
	}
	.rz.n {
		top: 0;
		left: 0;
		right: 0;
		height: 5px;
		cursor: n-resize;
	}
	.rz.s {
		bottom: 0;
		left: 0;
		right: 0;
		height: 5px;
		cursor: s-resize;
	}
	.rz.w {
		top: 0;
		bottom: 0;
		left: 0;
		width: 5px;
		cursor: w-resize;
	}
	.rz.e {
		top: 0;
		bottom: 0;
		right: 0;
		width: 5px;
		cursor: e-resize;
	}
	.rz.nw,
	.rz.ne,
	.rz.sw,
	.rz.se {
		width: 10px;
		height: 10px;
	}
	.rz.nw {
		top: 0;
		left: 0;
		cursor: nw-resize;
	}
	.rz.ne {
		top: 0;
		right: 0;
		cursor: ne-resize;
	}
	.rz.sw {
		bottom: 0;
		left: 0;
		cursor: sw-resize;
	}
	.rz.se {
		bottom: 0;
		right: 0;
		cursor: se-resize;
	}
</style>
