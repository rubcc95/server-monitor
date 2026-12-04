<script lang="ts">
	import Metric from './Metric.svelte';
	import { monitor } from './monitor.svelte';
	import { cpuPoints, memPoints } from './metrics';
	import { level, pct } from './format';
	import { thresholdsOf } from './thresholds';
	import type { ServerInfoResponse } from './types';

	let { server }: { server: ServerInfoResponse } = $props();

	const history = $derived(monitor.history[server.id] ?? []);
	const limits = $derived(thresholdsOf(server));

	const memPct = $derived(usagePct(server.memUsedMb, server.memTotalMb));
	const diskPct = $derived(usagePct(server.diskUsedMb, server.diskTotalMb));

	const cpuLvl = $derived(
		level(
			server.reachable ? (server.cpuBusy ?? null) : null,
			limits.cpu.warn,
			limits.cpu.crit
		)
	);
	const memLvl = $derived(
		level(server.reachable ? memPct : null, limits.mem.warn, limits.mem.crit)
	);
	const diskLvl = $derived(
		level(server.reachable ? diskPct : null, limits.disk.warn, limits.disk.crit)
	);

	function usagePct(used: number | undefined, total: number | undefined): number | null {
		if (!total || used == null) return null;
		return (used / total) * 100;
	}

	function barWidth(value: number | null | undefined): string {
		const clamped = Math.min(100, Math.max(0, value ?? 0));
		return `${clamped.toFixed(1)}%`;
	}
</script>

<div class="metrics">
	<article class="metric metric-cpu">
		<div class="metric-head">
			<span class="metric-title">CPU</span>
			<span class="metric-value {cpuLvl}">{pct(server.cpuBusy)}</span>
		</div>
		<div class="bar">
			<span class="bar-fill {cpuLvl}" style:width={barWidth(server.cpuBusy)}></span>
		</div>
		<div class="spark">
			<Metric
				values={cpuPoints(history)}
				warn={limits.cpu.warn}
				crit={limits.cpu.crit}
				height={110}
				strokeWidth={2.5}
			/>
		</div>
	</article>

	<article class="metric metric-ram">
		<div class="metric-head">
			<span class="metric-title">RAM</span>
			<span class="metric-value {memLvl}">{pct(memPct)}</span>
		</div>
		<div class="bar">
			<span class="bar-fill {memLvl}" style:width={barWidth(memPct)}></span>
		</div>
		<div class="spark">
			<Metric
				values={memPoints(history)}
				color="#a78bfa"
				warn={limits.mem.warn}
				crit={limits.mem.crit}
				height={110}
				strokeWidth={2.5}
			/>
		</div>
	</article>

	<article class="metric metric-disk">
		<div class="metric-head">
			<span class="metric-title">Disco</span>
			<span class="metric-value {diskLvl}">{pct(diskPct)}</span>
		</div>
		<div class="bar">
			<span class="bar-fill {diskLvl}" style:width={barWidth(diskPct)}></span>
		</div>
	</article>
</div>

<style>
	.metrics {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		gap: clamp(0.6rem, 1.2vh, 1rem);
		min-height: 0;
	}

	.metric {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		min-width: 0;
		min-height: 0;
		padding: clamp(0.65rem, 1.3vh, 1.1rem) clamp(0.8rem, 1.1vw, 1.2rem);
		overflow: hidden;
		background: #111c33;
		border: 1px solid #1e293b;
		border-radius: 12px;
	}

	.metric-cpu,
	.metric-ram {
		flex: 1 1 0;
	}

	.metric-disk {
		flex: 0 0 auto;
	}

	.metric-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
		flex: 0 0 auto;
	}

	.metric-title {
		font-size: clamp(1.15rem, 2.6vh, 1.9rem);
		font-weight: 800;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #94a3b8;
	}

	.metric-value {
		font-size: clamp(2rem, 5.5vh, 4.2rem);
		font-weight: 800;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}

	.metric-value.ok {
		color: #4ade80;
	}

	.metric-value.warn {
		color: #fbbf24;
	}

	.metric-value.crit {
		color: #f87171;
	}

	.metric-value.unknown {
		color: #94a3b8;
	}

	.bar {
		flex: 0 0 auto;
		height: clamp(7px, 1.15vh, 12px);
		overflow: hidden;
		background: #1e293b;
		border-radius: 999px;
	}

	.bar-fill {
		display: block;
		height: 100%;
		background: #64748b;
		border-radius: 999px;
		transition: width 400ms ease;
	}

	.bar-fill.ok {
		background: #22c55e;
	}

	.bar-fill.warn {
		background: #fbbf24;
	}

	.bar-fill.crit {
		background: #f87171;
	}

	.spark {
		display: flex;
		flex: 1 1 auto;
		min-height: 0;
		margin-top: 0.2rem;
	}

	@media (max-height: 800px) {
		.metric-value {
			font-size: clamp(1.8rem, 4.8vh, 3.2rem);
		}
	}
</style>
