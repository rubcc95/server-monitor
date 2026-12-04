<script lang="ts">
	import Metric from './Metric.svelte';
	import ProcessDonut from './ProcessDonut.svelte';
	import ProcessTooltip from './ProcessTooltip.svelte';
	import { pct, type Level } from './format';
	import { METRIC_SCOPES } from './metrics';
	import type {
		DonutData,
		LegendEntry,
		ProcessTooltipData
	} from './processColors';
	import type { MetricPoint } from './types';

	let {
		value,
		level,
		points,
		color,
		warn,
		crit,
		donut,
		variant = 'page'
	}: {
		/** Uso total medido (0–100); se formatea como porcentaje. */
		value: number | null;
		level: Level;
		points: MetricPoint[];
		color?: string;
		warn?: number;
		crit?: number;
		donut: DonutData;
		/**
		 * `lane` prioriza el donut en el dashboard: grafica mas baja y circulo
		 * mas grande. `page` mantiene el aspecto de la vista de detalle.
		 */
		variant?: 'page' | 'lane';
	} = $props();

	let hoveredKey = $state<string | null>(null);
	let tooltip = $state<ProcessTooltipData | null>(null);

	function showTooltip(event: MouseEvent, entry: LegendEntry): void {
		tooltip = {
			label: entry.label,
			value: entry.value,
			color: entry.color,
			user: entry.user || undefined,
			pid: entry.pid,
			command: entry.command || undefined,
			note: entry.pid === null ? entry.meta : undefined,
			x: event.clientX,
			y: event.clientY
		};
	}

	function moveTooltip(event: MouseEvent): void {
		if (!tooltip) return;
		tooltip = { ...tooltip, x: event.clientX, y: event.clientY };
	}

	function hideTooltip(): void {
		tooltip = null;
	}
</script>

<div class="usage-body" class:lane={variant === 'lane'}>
	<div class="usage-main">
		<div class="usage-head">
			<span class="value {level}">{pct(value)}</span>
		</div>
		<!-- Altura mínima de la gráfica; se estira hasta llenar el alto de .usage-main. -->
		<div class="chart-box">
			<Metric
				values={points}
				{color}
				{warn}
				{crit}
				scopes={METRIC_SCOPES}
				height={variant === 'lane' ? 80 : 120}
			/>
		</div>
		<div class="donut-box">
			<ProcessDonut
				segments={donut.segments}
				activeKey={hoveredKey}
				onHover={(key) => (hoveredKey = key)}
				centerValue={pct(donut.used)}
				centerLabel="uso total"
				size={variant === 'lane' ? 240 : 130}
				thickness={variant === 'lane' ? 20 : 16}
				valueFontSize={variant === 'lane' ? 30 : undefined}
				labelFontSize={variant === 'lane' ? 12 : undefined}
			/>
		</div>
	</div>
	<div class="legend" role="list">
		{#each donut.entries as item (item.key)}
			<div
				class="legend-row"
				class:secondary={item.secondary ?? item.pid === null}
				class:active={hoveredKey === item.key}
				role="listitem"
				onmouseenter={(event) => {
					hoveredKey = item.key;
					showTooltip(event, item);
				}}
				onmousemove={moveTooltip}
				onmouseleave={() => {
					hoveredKey = null;
					hideTooltip();
				}}
			>
				<span class="dot" style={`background:${item.color}`}></span>
				<span class="legend-name">{item.label}</span>
				<span class="legend-pct">{pct(item.value)}</span>
			</div>
		{/each}
	</div>
	<ProcessTooltip data={tooltip} />
</div>

<style>
	.usage-body {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 175px;
		gap: 1rem;
		align-items: stretch;
		min-width: 0;
		flex: 1 1 auto;
	}
	.usage-main {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-width: 0;
		/*
			Alto mínimo de la columna principal (gráfica + donut). Cubre de sobra
			la leyenda más larga (12 filas: top 10 + otros + libre), así que la
			altura de la card la fija siempre esta columna y no cambia al pasar
			al desglose por tipo (5 filas). Debe ir aquí, en el item del grid:
			un min-height en la gráfica no agranda el track si el item tiene
			height:100%.
		*/
		min-height: 370px;
	}
	.chart-box {
		display: flex;
		flex: 1 1 auto;
		min-height: 0;
	}
	.usage-main :global(svg[data-chart]) {
		width: 100%;
	}
	.usage-head {
		display: flex;
		align-items: baseline;
		justify-content: flex-end;
		gap: 1rem;
	}
	.value {
		font-size: 1.35rem;
		font-weight: 700;
		line-height: 1.1;
	}
	.value.ok {
		color: #4ade80;
	}
	.value.warn {
		color: #fbbf24;
	}
	.value.crit {
		color: #f87171;
	}
	.donut-box {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.3rem;
		margin-top: 0.15rem;
	}
	/*
		Carril del dashboard: la gráfica deja de crecer y el protagonismo pasa
		al donut. El detalle conserva el layout original.
	*/
	.usage-body.lane .usage-main {
		justify-content: center;
		min-height: 0;
		gap: 0.75rem;
	}
	.usage-body.lane .chart-box {
		flex: 0 0 auto;
		height: 80px;
	}
	.usage-body.lane .donut-box {
		margin-top: 0;
	}
	.usage-body.lane .legend {
		justify-content: center;
	}
	.legend {
		display: flex;
		flex-direction: column;
		min-width: 0;
		font-size: 0.85rem;
	}
	.legend-row {
		display: grid;
		grid-template-columns: 10px minmax(0, 1fr) 62px;
		align-items: center;
		gap: 0.5rem;
		padding: 0.3rem 0.35rem;
		border-bottom: 1px solid #1e293b;
	}
	.legend-row.secondary {
		color: #94a3b8;
		font-style: italic;
	}
	.legend-row.active {
		background: #16233d;
		border-radius: 4px;
	}
	.legend-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.legend-pct {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.dot {
		width: 9px;
		height: 9px;
		border-radius: 50%;
		display: inline-block;
		flex: none;
	}
	@media (max-width: 640px) {
		.usage-body,
		.usage-body.lane {
			grid-template-columns: 1fr;
		}
		.donut-box {
			margin: 0 auto;
		}
	}
</style>
