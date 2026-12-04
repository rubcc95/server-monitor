<script lang="ts">
  import Card from "./Card.svelte";
  import Metric from "./Metric.svelte";
  import { monitor } from "./monitor.svelte";
  import { METRIC_SCOPES, cpuPoints, memPoints } from "./metrics";
  import { formatUptime, mbToGb, pct, level } from "./format";
  import type { ServerInfoResponse } from "./types";

  let {
    server,
    variant = "card",
  }: {
    server: ServerInfoResponse;
    /** `overview` reduce un poco las graficas para el estado general. */
    variant?: "card" | "overview";
  } = $props();

  function diskPct(row: ServerInfoResponse): number | null {
    if (!row.diskTotalMb || row.diskUsedMb == null) return null;
    return (row.diskUsedMb / row.diskTotalMb) * 100;
  }

  function memUsedPct(row: ServerInfoResponse): number | null {
    if (!row.memTotalMb || row.memUsedMb == null) return null;
    return (row.memUsedMb / row.memTotalMb) * 100;
  }

  function loadPerCore(row: ServerInfoResponse): number | null {
    if (!row.load1 || !row.cores) return null;
    return row.load1 / row.cores;
  }

  const row = $derived(server);
  const memPct = $derived(memUsedPct(row));
  const usedDiskPct = $derived(diskPct(row));
  const cpuLvl = $derived(
    row.reachable ? level(row.cpuBusy ?? null, server.cpuWarn, server.cpuCrit) : "unknown",
  );
  const memLvl = $derived(
    row.reachable ? level(memPct, server.memWarn, server.memCrit) : "unknown",
  );
  const diskLvl = $derived(level(usedDiskPct, server.diskWarn, server.diskCrit));
  const chartHeight = $derived(variant === "overview" ? 40 : 48);
</script>

<Card title={server.name} label={`Servidor ${server.name}`}>
  {#snippet buttons()}
    {#if row.collectedAt === undefined}
      <span class="badge unknown">sin datos</span>
    {:else if row.reachable}
      <span class="badge ok">accesible</span>
    {:else}
      <span class="badge crit">caído</span>
    {/if}
  {/snippet}

  {#if row.collectedAt === undefined}
    <p class="muted">Esperando primer sondeo…</p>
  {:else}
    <div class="metrics">
      <div class="metric">
        <span class="label">CPU</span>
        <span class="value {cpuLvl}">{pct(row.cpuBusy)}</span>
        <Metric
          values={cpuPoints(monitor.history[server.id] ?? [])}
          warn={server.cpuWarn}
          crit={server.cpuCrit}
          scopes={METRIC_SCOPES}
          height={chartHeight}
        />
      </div>
      <div class="metric">
        <span class="label">RAM</span>
        <span class="value {memLvl}"
          >{mbToGb(row.memUsedMb)} / {mbToGb(row.memTotalMb)} GB</span
        >
        <Metric
          values={memPoints(monitor.history[server.id] ?? [])}
          color="#a78bfa"
          warn={server.memWarn}
          crit={server.memCrit}
          scopes={METRIC_SCOPES}
          height={chartHeight}
        />
      </div>
      <div class="metric">
        <span class="label">Disco</span>
        <span class="value {diskLvl}">{pct(usedDiskPct)}</span>
      </div>
      <div class="metric">
        <span class="label">Carga / núcleo</span>
        <span class="value">{loadPerCore(row)?.toFixed(2) ?? "—"}</span>
      </div>
      <div class="metric">
        <span class="label">Uptime</span>
        <span class="value small-value">{formatUptime(row.uptimeSec)}</span>
      </div>
      <div class="metric">
        <span class="label">TCP</span>
        <span class="value small-value"
          >{row.tcpTotal ?? "—"} ({row.tcpEstablished ?? "—"})</span
        >
      </div>
    </div>
  {/if}
</Card>

<style>
  .muted {
    color: #64748b;
  }
  .badge {
    font-size: 0.72rem;
    padding: 0.15rem 0.5rem;
    border-radius: 999px;
    border: 1px solid;
  }
  .badge.ok {
    color: #22c55e;
    border-color: #166534;
  }
  .badge.crit {
    color: #f87171;
    border-color: #7f1d1d;
  }
  .badge.unknown {
    color: #94a3b8;
    border-color: #334155;
  }
  .metrics {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem 1rem;
  }
  .metric {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }
  .label {
    font-size: 0.72rem;
    color: #94a3b8;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .value {
    font-size: 1.05rem;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .small-value {
    font-size: 0.95rem;
    font-weight: 500;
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
</style>
