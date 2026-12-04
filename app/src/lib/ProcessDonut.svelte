<script lang="ts">
	import ProcessTooltip from './ProcessTooltip.svelte';
	import type { DonutSegment, ProcessTooltipData } from './processColors';

	let {
		segments = [],
		size = 170,
		thickness = 20,
		centerValue = '',
		centerLabel = '',
		valueFontSize = undefined,
		labelFontSize = undefined,
		activeKey = null,
		onHover
	}: {
		segments?: DonutSegment[];
		size?: number;
		thickness?: number;
		centerValue?: string;
		centerLabel?: string;
		/** Tamano del texto central en px; si se omite, usa el del CSS. */
		valueFontSize?: number;
		labelFontSize?: number;
		/** Segmento resaltado desde fuera (leyenda o tabla). */
		activeKey?: string | null;
		onHover?: (key: string | null) => void;
	} = $props();

	let localKey = $state<string | null>(null);
	let tooltip = $state<ProcessTooltipData | null>(null);

	const radius = $derived((size - thickness) / 2);
	const center = $derived(size / 2);
	const circumference = $derived(2 * Math.PI * radius);
	const used = $derived(segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0));

	const highlighted = $derived(activeKey ?? localKey);
	// Si el segmento activo no está en este donut, no se oscurece nada.
	const active = $derived(
		highlighted !== null && segments.some((segment) => segment.key === highlighted)
			? highlighted
			: null
	);

	const arcs = $derived.by(() => {
		let offset = 0;
		return segments.map((segment) => {
			const value = Math.min(100, Math.max(0, segment.value));
			const length = (value / 100) * circumference;
			const arc = {
				...segment,
				dashArray: `${length} ${circumference - length}`,
				dashOffset: -offset
			};
			offset += length;
			return arc;
		});
	});

	const displayValue = $derived(centerValue || `${used.toFixed(1)}%`);

	function showTooltip(event: MouseEvent, segment: DonutSegment): void {
		localKey = segment.key;
		onHover?.(segment.key);
		tooltip = {
			label: segment.label,
			value: segment.value,
			color: segment.color,
			user: segment.user,
			pid: segment.pid,
			command: segment.command,
			note: segment.meta,
			x: event.clientX,
			y: event.clientY
		};
	}

	function moveTooltip(event: MouseEvent): void {
		if (!tooltip) return;
		tooltip = { ...tooltip, x: event.clientX, y: event.clientY };
	}

	function hideTooltip(): void {
		localKey = null;
		onHover?.(null);
		tooltip = null;
	}
</script>

<div class="donut-wrap">
	<svg
		width={size}
		height={size}
		viewBox={`0 0 ${size} ${size}`}
		role="img"
		class="donut"
	>
		<circle
			cx={center}
			cy={center}
			r={radius}
			fill="none"
			stroke="#172033"
			stroke-width={thickness}
		/>
		{#each arcs as arc (arc.key)}
			<circle
				class="arc"
				class:dimmed={active !== null && active !== arc.key}
				role="presentation"
				cx={center}
				cy={center}
				r={radius}
				fill="none"
				stroke={arc.color}
				stroke-width={thickness}
				stroke-dasharray={arc.dashArray}
				stroke-dashoffset={arc.dashOffset}
				transform={`rotate(-90 ${center} ${center})`}
				onmouseenter={(event) => showTooltip(event, arc)}
				onmousemove={moveTooltip}
				onmouseleave={hideTooltip}
			/>
		{/each}
		<text
			x={center}
			y={center - 2}
			text-anchor="middle"
			dominant-baseline="middle"
			class="value"
			style:font-size={valueFontSize ? `${valueFontSize}px` : undefined}
		>
			{displayValue}
		</text>
		{#if centerLabel}
			<text
				x={center}
				y={center + (valueFontSize && valueFontSize > 24 ? 24 : 18)}
				text-anchor="middle"
				dominant-baseline="middle"
				class="label"
				style:font-size={labelFontSize ? `${labelFontSize}px` : undefined}
			>
				{centerLabel}
			</text>
		{/if}
	</svg>

	<ProcessTooltip data={tooltip} />
</div>

<style>
	.donut-wrap {
		position: relative;
		display: inline-block;
		max-width: 100%;
	}
	.donut {
		display: block;
		max-width: 100%;
		height: auto;
	}
	.arc {
		pointer-events: stroke;
		transition: opacity 0.12s ease;
	}
	.arc.dimmed {
		opacity: 0.25;
	}
	.value {
		fill: #e2e8f0;
		font-size: 1.15rem;
		font-weight: 700;
	}
	.label {
		fill: #94a3b8;
		font-size: 0.62rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
</style>
