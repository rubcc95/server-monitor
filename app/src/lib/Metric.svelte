<script lang="ts">
	import { level, pct } from './format';
	import type { MetricPoint } from './types';

	let {
		values = [],
		color = '#38bdf8',
		warn,
		crit,
		max = 100,
		height = 48,
		strokeWidth = 1.5,
		scopes = []
	}: {
		values?: MetricPoint[];
		color?: string;
		warn?: number;
		crit?: number;
		max?: number;
		height?: number;
		/** Grosor de la linea, en unidades del viewBox normalizado. */
		strokeWidth?: number;
		/** Ventanas visibles en segundos; el click cicla al siguiente valor. */
		scopes?: number[];
	} = $props();

	// Sistema de coordenadas del SVG: se estira al contenedor (0–1000 × 0–100).
	const VIEW_W = 1000;
	const VIEW_H = 100;

	let scopeIndex = $state(0);
	let hoverIndex = $state<number | null>(null);
	let hovering = $state(false);

	const sorted = $derived([...values].sort((a, b) => a.date - b.date));

	const scopeSeconds = $derived(scopes.length > 0 ? scopes[scopeIndex % scopes.length] : null);
	const spanMs = $derived(scopeSeconds === null ? null : scopeSeconds * 1000);

	// "Ahora" es el último punto recibido; sin scopes se pinta todo el histórico.
	const windowEnd = $derived(sorted.at(-1)?.date ?? 0);
	const windowStart = $derived(spanMs === null ? null : windowEnd - spanMs);

	/** Valor interpolado en `time` a partir de dos muestras consecutivas. */
	function interpolateAt(points: MetricPoint[], time: number): MetricPoint | null {
		let before: MetricPoint | null = null;
		let after: MetricPoint | null = null;
		for (const point of points) {
			if (point.date <= time) {
				before = point;
			} else {
				after = point;
				break;
			}
		}
		if (
			!before ||
			!after ||
			after.date === before.date ||
			before.percentage === null ||
			after.percentage === null
		) {
			return null;
		}
		const ratio = (time - before.date) / (after.date - before.date);
		return {
			percentage: before.percentage + (after.percentage - before.percentage) * ratio,
			date: time
		};
	}

	const series = $derived.by(() => {
		if (sorted.length === 0) return [];
		const start = windowStart ?? sorted[0].date;
		const end = windowStart === null ? sorted[sorted.length - 1].date : windowEnd;

		const inside = sorted.filter((point) => point.date >= start && point.date <= end);

		// Si un borde de la ventana cae entre dos muestras, se interpola para que la línea lo alcance.
		const startPoint = interpolateAt(sorted, start);
		if (startPoint && inside[0]?.date !== start) inside.unshift(startPoint);

		const endPoint = interpolateAt(sorted, end);
		if (endPoint && inside.at(-1)?.date !== end) inside.push(endPoint);

		return inside;
	});

	const numbers = $derived(
		series.flatMap((point) => (point.percentage === null ? [] : [point.percentage]))
	);

	const hi = $derived(Math.max(max, ...numbers, 1));

	// La línea cambia de color según el último valor si se definen umbrales.
	const stroke = $derived.by(() => {
		if (warn === undefined || crit === undefined) return color;
		const lvl = level(numbers.at(-1) ?? null, warn, crit);
		if (lvl === 'crit') return '#f87171';
		if (lvl === 'warn') return '#fbbf24';
		return color;
	});

	interface Coord {
		ratioX: number;
		ratioY: number;
		point: MetricPoint;
	}

	// Coordenadas normalizadas (0–1) para que el SVG pueda estirarse sin afectar al texto.
	// Un punto con `percentage: null` corta la linea: no se interpola a traves de el.
	const segments = $derived.by<Coord[][]>(() => {
		if (series.length === 0) return [];
		const start = windowStart ?? series[0].date;
		const end = windowStart === null ? series[series.length - 1].date : windowEnd;
		const span = end - start;
		const result: Coord[][] = [];
		let current: Coord[] = [];

		series.forEach((point, i) => {
			if (point.percentage === null) {
				if (current.length > 0) result.push(current);
				current = [];
				return;
			}
			// La X refleja el tiempo transcurrido; si no hay span, se reparten equidistantes.
			const ratioX =
				span > 0 ? (point.date - start) / span : series.length > 1 ? i / (series.length - 1) : 0;
			const ratioY = 1 - point.percentage / hi;
			current.push({ ratioX, ratioY, point });
		});

		if (current.length > 0) result.push(current);
		return result;
	});

	const coords = $derived(segments.flat());

	const segmentsPoints = $derived(
		segments.map((segment) =>
			segment
				.map((c) => `${(c.ratioX * VIEW_W).toFixed(1)},${(c.ratioY * VIEW_H).toFixed(1)}`)
				.join(' ')
		)
	);

	const hovered = $derived(hoverIndex === null ? null : (coords[hoverIndex] ?? null));

	const isMultiHour = $derived(scopeSeconds !== null && scopeSeconds > 3600);

	function formatAxisLabel(ms: number): string {
		const date = new Date(ms);
		if (isMultiHour) {
			return date.toLocaleDateString([], {
				day: '2-digit',
				month: '2-digit'
			});
		}
		return date.toLocaleTimeString([], {
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	function formatHoverLabel(ms: number): string {
		const date = new Date(ms);
		const time = date.toLocaleTimeString([], {
			hour: '2-digit',
			minute: '2-digit'
		});
		if (isMultiHour) {
			const day = date.toLocaleDateString([], {
				day: '2-digit',
				month: '2-digit'
			});
			return `${day} ${time}`;
		}
		return time;
	}

	const startTime = $derived(windowStart ?? series[0]?.date ?? null);
	const startLabel = $derived(startTime === null ? '' : formatAxisLabel(startTime));

	function onPointerMove(event: PointerEvent): void {
		if (coords.length === 0) return;
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		if (rect.width === 0) return;
		const ratio = (event.clientX - rect.left) / rect.width;

		let nearest = 0;
		let distance = Infinity;
		for (let i = 0; i < coords.length; i++) {
			const d = Math.abs(coords[i].ratioX - ratio);
			if (d < distance) {
				distance = d;
				nearest = i;
			}
		}
		if (nearest !== hoverIndex) hoverIndex = nearest;
		hovering = true;
	}

	function onPointerLeave(): void {
		hovering = false;
	}

	function nextScope(): void {
		scopeIndex = (scopeIndex + 1) % scopes.length;
	}

	function onClick(event: MouseEvent): void {
		if (scopes.length === 0) return;
		// Evita que el click navegue cuando la gráfica vive dentro de un enlace.
		event.preventDefault();
		event.stopPropagation();
		nextScope();
	}

	function onKeydown(event: KeyboardEvent): void {
		if (scopes.length === 0 || (event.key !== 'Enter' && event.key !== ' ')) return;
		event.preventDefault();
		event.stopPropagation();
		nextScope();
	}
</script>

<div
	class="chart"
	class:interactive={scopes.length > 0}
	data-chart
	role="button"
	tabindex={scopes.length > 0 ? 0 : undefined}
	aria-label={scopeSeconds === null ? 'Gráfica de métrica' : `Gráfica de métrica, ventana ${scopeSeconds}s`}
	style={`--chart-min-height:${height}px`}
	onclick={onClick}
	onkeydown={onKeydown}
	onpointermove={onPointerMove}
	onpointerleave={onPointerLeave}
>
	<div class="plot">
		<svg viewBox="0 0 {VIEW_W} {VIEW_H}" preserveAspectRatio="none" aria-hidden="true">
			{#if series.length > 0}
				<line class="grid" x1="0" y1="0" x2={VIEW_W} y2="0" vector-effect="non-scaling-stroke" />
				<line
					class="grid"
					x1="0"
					y1={VIEW_H / 2}
					x2={VIEW_W}
					y2={VIEW_H / 2}
					vector-effect="non-scaling-stroke"
				/>
				<line
					class="grid"
					x1="0"
					y1={VIEW_H}
					x2={VIEW_W}
					y2={VIEW_H}
					vector-effect="non-scaling-stroke"
				/>
				<line
					class="grid edge"
					x1="0"
					y1="0"
					x2="0"
					y2={VIEW_H}
					vector-effect="non-scaling-stroke"
				/>
				<line
					class="grid edge"
					x1={VIEW_W}
					y1="0"
					x2={VIEW_W}
					y2={VIEW_H}
					vector-effect="non-scaling-stroke"
				/>
			{/if}
			{#each segmentsPoints as segmentPoints}
				<polyline
					fill="none"
					stroke={stroke}
					stroke-width={strokeWidth}
					points={segmentPoints}
					vector-effect="non-scaling-stroke"
				/>
			{/each}
		</svg>

		{#if hovered}
			<span
				class="hover-line"
				class:visible={hovering}
				style={`left:${hovered.ratioX * 100}%`}
			></span>
			<span
				class="hover-dot"
				class:visible={hovering}
				style={`left:${hovered.ratioX * 100}%; top:${hovered.ratioY * 100}%; background:${stroke}`}
			></span>
			<span
				class="tooltip"
				class:visible={hovering}
				class:right={hovered.ratioX > 0.5}
				class:below={hovered.ratioY < 0.35}
				style={`left:${hovered.ratioX * 100}%; top:${hovered.ratioY * 100}%`}
			>
				{pct(hovered.point.percentage)} · {formatHoverLabel(hovered.point.date)}
			</span>
		{/if}
	</div>

	<span class="axis-label">{startLabel}</span>
</div>

<style>
	.chart {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		width: 100%;
		min-height: var(--chart-min-height, 48px);
		line-height: 0;
	}
	.chart.interactive {
		cursor: pointer;
	}
	/* El click no debe dejar el anillo de foco; el teclado sí. */
	.chart:focus {
		outline: none;
	}
	.chart:focus-visible {
		outline: 2px solid #38bdf8;
		outline-offset: 2px;
		border-radius: 2px;
	}
	.plot {
		position: relative;
		flex: 1 1 auto;
		min-height: 0;
	}
	.plot svg {
		display: block;
		width: 100%;
		height: 100%;
	}
	.grid {
		stroke: #334155;
		stroke-width: 0.5;
	}
	.grid.edge {
		stroke: #475569;
	}
	.hover-line {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 1px;
		margin-left: -0.5px;
		background: #475569;
		opacity: 0;
		pointer-events: none;
		transition:
			left 140ms ease-out,
			opacity 140ms ease-out;
	}
	.hover-line.visible {
		opacity: 1;
	}
	.hover-dot {
		position: absolute;
		width: 5px;
		height: 5px;
		border-radius: 50%;
		transform: translate(-50%, -50%);
		opacity: 0;
		pointer-events: none;
		transition:
			left 140ms ease-out,
			top 140ms ease-out,
			opacity 140ms ease-out;
	}
	.hover-dot.visible {
		opacity: 1;
	}
	.tooltip {
		position: absolute;
		padding: 1px 4px;
		border-radius: 4px;
		background: #0b1220;
		border: 1px solid #334155;
		color: #e2e8f0;
		font-size: 10px;
		line-height: 1.3;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		white-space: nowrap;
		pointer-events: none;
		opacity: 0;
		transform: translate(5px, calc(-100% - 5px));
		transition:
			left 140ms ease-out,
			top 140ms ease-out,
			transform 140ms ease-out,
			opacity 140ms ease-out;
	}
	.tooltip.visible {
		opacity: 1;
	}
	.tooltip.right {
		transform: translate(calc(-100% - 5px), calc(-100% - 5px));
	}
	.tooltip.below {
		transform: translate(5px, 5px);
	}
	.tooltip.below.right {
		transform: translate(calc(-100% - 5px), 5px);
	}
	.axis-label {
		height: 12px;
		line-height: 12px;
		font-size: 10px;
		color: #64748b;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
	}
</style>
