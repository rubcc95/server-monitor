<script lang="ts">
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();

	/** Aire vertical entre el pulgar y los bordes de la caja. */
	const PAD = 4;
	/** Altura minima del pulgar para que siga siendo agarrable. */
	const MIN_THUMB = 28;

	let scrollEl = $state<HTMLDivElement>();
	let innerEl = $state<HTMLDivElement>();
	let barEl = $state<HTMLDivElement>();
	/** Altura del pulgar en px; 0 cuando no hay desbordamiento. */
	let thumbH = $state(0);
	/** Distancia del pulgar al borde superior de la caja, en px. */
	let thumbTop = $state(0);
	let hovering = $state(false);
	let dragging = $state(false);

	let pointerId: number | null = null;
	let dragStartY = 0;
	let dragStartScroll = 0;

	/** Recalcula tamano y posicion del pulgar a partir del scroll actual. */
	function update(): void {
		const el = scrollEl;
		if (!el) return;
		const view = el.clientHeight;
		const total = el.scrollHeight;
		const track = Math.max(0, view - PAD * 2);
		if (track <= 0 || total <= view + 1) {
			thumbH = 0;
			return;
		}
		const height = Math.max(MIN_THUMB, (view / total) * track);
		const maxTop = track - height;
		const progress = el.scrollTop / (total - view);
		thumbH = height;
		thumbTop = PAD + Math.min(maxTop, Math.max(0, progress * maxTop));
	}

	function onThumbDown(event: PointerEvent): void {
		if (event.button !== 0) return;
		const el = scrollEl;
		if (!el) return;
		event.preventDefault();
		pointerId = event.pointerId;
		dragStartY = event.clientY;
		dragStartScroll = el.scrollTop;
		dragging = true;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	function onThumbMove(event: PointerEvent): void {
		if (pointerId !== event.pointerId) return;
		const el = scrollEl;
		if (!el) return;
		const track = el.clientHeight - PAD * 2;
		const maxTop = track - thumbH;
		if (maxTop <= 0) return;
		const maxScroll = el.scrollHeight - el.clientHeight;
		el.scrollTop = dragStartScroll + ((event.clientY - dragStartY) / maxTop) * maxScroll;
	}

	function onThumbUp(event: PointerEvent): void {
		if (pointerId !== event.pointerId) return;
		pointerId = null;
		dragging = false;
		const target = event.currentTarget as HTMLElement;
		if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
		// Con captura activa, el puntero puede soltarse fuera de la franja: se
		// recalcula el hover para que la barra no se quede visible.
		const bar = barEl;
		if (bar) {
			const rect = bar.getBoundingClientRect();
			hovering =
				event.clientX >= rect.left &&
				event.clientX <= rect.right &&
				event.clientY >= rect.top &&
				event.clientY <= rect.bottom;
		}
	}

	/** Click en la pista: centra el pulgar en el punto pulsado. */
	function onTrackDown(event: PointerEvent): void {
		if (event.button !== 0 || event.target !== event.currentTarget) return;
		const el = scrollEl;
		if (!el) return;
		const track = (event.currentTarget as HTMLElement).clientHeight - PAD * 2;
		const maxTop = track - thumbH;
		if (maxTop <= 0) return;
		event.preventDefault();
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const top = Math.min(maxTop, Math.max(0, event.clientY - rect.top - PAD - thumbH / 2));
		const maxScroll = el.scrollHeight - el.clientHeight;
		el.scrollTop = (top / maxTop) * maxScroll;
	}

	onMount(() => {
		const el = scrollEl;
		const content = innerEl;
		if (!el || !content) return;

		update();
		el.addEventListener('scroll', update, { passive: true });
		const observer = new ResizeObserver(update);
		observer.observe(el);
		observer.observe(content);

		return () => {
			el.removeEventListener('scroll', update);
			observer.disconnect();
		};
	});
</script>

<!--
	Caja scrollable de la pagina. Es hermana de `PageHeader` dentro de `main`
	(que es una columna flex de altura fija), asi que la cabecera se queda
	fuera del scroll y la barra solo recorre la zona de contenido.

	La barra nativa se oculta y se dibuja una propia superpuesta: invisible en
	reposo y con fade al pasar el puntero, para no ensuciar el fondo.
-->
<div class="wrap">
	<div class="scroll" bind:this={scrollEl} onscroll={update}>
		<div class="inner" bind:this={innerEl}>
			{@render children()}
		</div>
	</div>

	{#if thumbH > 0}
		<div
			class="bar"
			class:visible={hovering || dragging}
			bind:this={barEl}
			role="presentation"
			aria-hidden="true"
			onpointerenter={() => (hovering = true)}
			onpointerleave={() => (hovering = false)}
			onpointerdown={onTrackDown}
		>
			<div
				class="thumb"
				class:dragging
				style={`height:${Math.round(thumbH)}px;transform:translateY(${thumbTop}px)`}
				onpointerdown={onThumbDown}
				onpointermove={onThumbMove}
				onpointerup={onThumbUp}
				onpointercancel={onThumbUp}
			></div>
		</div>
	{/if}
</div>

<style>
	.wrap {
		position: relative;
		display: flex;
		flex: 1 1 auto;
		min-height: 0;
	}
	.scroll {
		flex: 1 1 auto;
		min-width: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		/* La barra nativa no se muestra: la dibuja `.bar`. */
		scrollbar-width: none;
	}
	.scroll::-webkit-scrollbar {
		display: none;
	}
	.inner {
		box-sizing: border-box;
		width: 100%;
		max-width: 1200px;
		margin: 0 auto;
		padding:
			0
			calc(1rem + env(safe-area-inset-right, 0px))
			calc(3rem + env(safe-area-inset-bottom, 0px))
			calc(1rem + env(safe-area-inset-left, 0px));
	}

	/*
	 * Barra propia: invisible hasta que el puntero entra en su franja. Se deja
	 * con opacidad 0 (no `display: none`) para que siga recibiendo el hover.
	 * Va separada del borde derecho para no chocar con los tiradores de
	 * redimensionado de la ventana.
	 */
	.bar {
		position: absolute;
		top: 0;
		right: 8px;
		bottom: 0;
		z-index: 5;
		width: 12px;
		opacity: 0;
		transition: opacity 200ms ease;
		touch-action: none;
	}
	.bar.visible {
		opacity: 1;
	}
	.thumb {
		position: absolute;
		top: 0;
		right: 0;
		width: 8px;
		background: #334155;
		border-radius: 999px;
		cursor: grab;
		transition: background-color 150ms ease;
		will-change: transform;
	}
	.thumb:hover {
		background: #475569;
	}
	.thumb.dragging {
		background: #64748b;
		cursor: grabbing;
	}
</style>
