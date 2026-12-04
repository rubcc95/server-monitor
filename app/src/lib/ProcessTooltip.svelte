<script lang="ts">
	import type { ProcessTooltipData } from './processColors';

	let { data = null }: { data?: ProcessTooltipData | null } = $props();

	/**
	 * El tooltip usa `position: fixed`, pero las fichas del carrusel viven dentro
	 * de un contenedor con `transform`, que pasaria a ser su bloque contenedor y
	 * lo desplazaria fuera de la pantalla. Se mueve al `body` para que las
	 * coordenadas del puntero sigan siendo las del viewport.
	 */
	function portal(node: HTMLElement) {
		document.body.append(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	const left = $derived(data ? Math.max(8, Math.min(data.x + 14, window.innerWidth - 260)) : 0);
	const top = $derived(data ? Math.max(8, Math.min(data.y + 14, window.innerHeight - 110)) : 0);
	const identity = $derived(
		data
			? [data.user, data.pid !== null && data.pid !== undefined ? `PID ${data.pid}` : null]
					.filter(Boolean)
					.join(' · ')
			: ''
	);
</script>

{#if data}
	<div class="tooltip" role="tooltip" use:portal style={`left:${left}px; top:${top}px`}>
		<span class="tooltip-head">
			<span class="tooltip-dot" style={`background:${data.color}`}></span>
			<span class="tooltip-name">{data.label}</span>
			<span class="tooltip-value">{data.value.toFixed(1)}%</span>
		</span>
		{#if identity}
			<span class="tooltip-meta">{identity}</span>
		{/if}
		{#if data.command}
			<span class="tooltip-command">{data.command}</span>
		{/if}
		{#if data.note}
			<span class="tooltip-meta">{data.note}</span>
		{/if}
	</div>
{/if}

<style>
	.tooltip {
		position: fixed;
		z-index: 100;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		max-width: 240px;
		padding: 0.45rem 0.6rem;
		border: 1px solid #334155;
		border-radius: 8px;
		background: #0b1220;
		box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
		pointer-events: none;
	}
	.tooltip-head {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.tooltip-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		flex: none;
	}
	.tooltip-name {
		min-width: 0;
		overflow: hidden;
		color: #e2e8f0;
		font-size: 0.82rem;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tooltip-value {
		margin-left: auto;
		color: #e2e8f0;
		font-size: 0.82rem;
		font-variant-numeric: tabular-nums;
	}
	.tooltip-meta {
		overflow: hidden;
		color: #94a3b8;
		font-size: 0.72rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tooltip-command {
		display: -webkit-box;
		overflow: hidden;
		color: #cbd5e1;
		font-family: ui-monospace, monospace;
		font-size: 0.7rem;
		overflow-wrap: anywhere;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
</style>
