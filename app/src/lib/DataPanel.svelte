<script lang="ts">
  import { monitor } from "./monitor.svelte";
  import { formatUptime, mbToGb, pct, level } from "./format";
  import { thresholdsOf } from "./thresholds";
  import Card from "./Card.svelte";
  import { barWidth, clampPct, snapshotOf } from "./serverView";

  let {
    id,
    variant = "page",
  }: {
    id: number;
    /** `lane` fuerza una sola columna para el carril del dashboard. */
    variant?: "page" | "lane";
  } = $props();

  const server = $derived(monitor.servers.find((s) => s.id === id) ?? null);
  const row = $derived(server ? snapshotOf(server, id) : null);
  const limits = $derived(server ? thresholdsOf(server) : null);

  const memUsedPct = $derived(
    row?.memTotalMb && row.memUsedMb != null
      ? (row.memUsedMb / row.memTotalMb) * 100
      : null,
  );
  const swapUsedPct = $derived(
    row?.swapTotalMb && row.swapUsedMb != null
      ? (row.swapUsedMb / row.swapTotalMb) * 100
      : null,
  );

  const diskTotalMb = $derived(row?.diskTotalMb ?? 0);
  const diskUsedMb = $derived(row?.diskUsedMb ?? 0);
  const diskUsedPct = $derived(
    diskTotalMb > 0 ? (diskUsedMb / diskTotalMb) * 100 : null,
  );
  const loadPerCore = $derived(
    row && row.load1 != null && row.cores ? row.load1 / row.cores : null,
  );

  const memLvl = $derived(
    level(memUsedPct, limits?.mem.warn ?? 0, limits?.mem.crit ?? 0),
  );
  const diskLvl = $derived(
    level(diskUsedPct, limits?.disk.warn ?? 0, limits?.disk.crit ?? 0),
  );
  const loadLvl = $derived(
    level(loadPerCore, limits?.load.warn ?? 0, limits?.load.crit ?? 0),
  );

  /** Tendencia de la carga: ultimo minuto frente a la media de 5 min. */
  const loadTrend = $derived.by<{ dir: "up" | "down"; ref: string } | null>(
    () => {
      if (!row || row.load1 == null || row.load5 == null) return null;
      if (row.load1 === row.load5) return null;
      return {
        dir: row.load1 > row.load5 ? "up" : "down",
        ref: "5 min",
      };
    },
  );

  /** Uso acotado para las barras de RAM y swap. */
  const memBar = $derived(clampPct(memUsedPct));
  const swapBar = $derived(clampPct(swapUsedPct));
</script>

<Card title="Datos" label="Datos del servidor">
  <div class="data-cols" class:lane={variant === "lane"}>
    <dl>
      <div class="data-row with-bar">
        <dt>RAM total</dt>
        <div class="bar" aria-hidden="true">
          <span class="bar-fill {memLvl}" style={`width:${barWidth(memBar)}`}></span>
        </div>
        <dd class="data-value">
          {row?.memTotalMb == null ? "—" : `${mbToGb(row.memTotalMb)} GB`}
        </dd>
      </div>
      <div class="data-row sub">
        <dt>Utilizada</dt>
        <dd class="data-value {memLvl}">
          <span class="data-hint">
            {#if memUsedPct !== null}
              {pct(memUsedPct)}
            {/if}</span
          >{row?.memUsedMb == null ? "—" : `${mbToGb(row.memUsedMb)} GB`}
        </dd>
      </div>
      <div class="data-row with-bar">
        <dt>Swap total</dt>
        <div class="bar" aria-hidden="true">
          <span class="bar-fill" style={`width:${barWidth(swapBar)}`}></span>
        </div>
        <dd class="data-value">
          {row?.swapTotalMb == null ? "—" : `${mbToGb(row.swapTotalMb)} GB`}
        </dd>
      </div>
      <div class="data-row sub">
        <dt>Utilizada</dt>
        <dd class="data-value">
          {#if swapUsedPct !== null}
            <span class="data-hint">{pct(swapUsedPct)}</span>
          {/if}
          {row?.swapUsedMb == null ? "—" : `${mbToGb(row.swapUsedMb)} GB`}
        </dd>
      </div>
      <div class="data-row with-bar">
        <dt>Disco total</dt>
        <div class="bar" aria-hidden="true">
          <span class="bar-fill {diskLvl}" style={`width:${barWidth(diskUsedPct)}`}></span>
        </div>
        <dd class="data-value">
          {diskTotalMb > 0 ? `${mbToGb(diskTotalMb)} GB` : "—"}
        </dd>
      </div>
      <div class="data-row sub">
        <dt>Utilizado</dt>
        <dd class="data-value {diskLvl}">
          {#if diskUsedPct !== null}
            <span class="data-hint">{pct(diskUsedPct)}</span>
          {/if}
          {diskTotalMb > 0 ? `${mbToGb(diskUsedMb)} GB` : "—"}
        </dd>
      </div>
    </dl>

    <dl>
      <div class="data-row">
        <dt>CPUs</dt>
        <dd class="data-value">{row?.cores ?? "—"}</dd>
      </div>
      <div class="data-row">
        <dt>Procesos por minuto</dt>
        <dd class="data-value {loadLvl}">
          {row?.load1 == null ? "—" : row.load1.toFixed(2)}
          {#if loadTrend}
            <span
              class="trend {loadTrend.dir}"
              title={`Carga del sistema ${loadTrend.dir === "up" ? "aumentando" : "disminuyendo"}`}
            >
              {loadTrend.dir === "up" ? "▲" : "▼"}
            </span>
          {/if}
        </dd>
      </div>
      {#if row?.procsRunning != null}
        <div class="data-row sub">
          <dt>De los cuales activos</dt>
          <dd class="data-value">{row.procsRunning}</dd>
        </div>
      {/if}
      <div class="data-row">
        <dt>Sockets TCP</dt>
        <dd class="data-value">
          {row?.tcpTotal == null ? "—" : row.tcpTotal}
        </dd>
      </div>
      <div class="data-row sub">
        <dt>De los cuales establecidos</dt>
        <dd class="data-value">
          {row?.tcpEstablished == null ? "—" : row.tcpEstablished}
        </dd>
      </div>
      <div class="data-row">
        <dt>Encendido</dt>
        <dd class="data-value">
          {formatUptime(row?.uptimeSec)}
        </dd>
      </div>
    </dl>
  </div>
</Card>

<style>
  .data-cols {
    display: grid;
    min-width: 0;
  }
  .data-cols dl {
    min-width: 0;
    margin: 0;
  }
  .data-cols dl + dl .data-row:first-child {
    border-top: 1px solid #1e293b;
  }
  .data-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.4rem 0;
    border-bottom: 1px solid #1e293b;
  }
  .data-row:nth-child(odd) {
    background: #0e1930;
  }
  .data-row.with-bar {
    align-items: center;
  }
  .data-row:last-child {
    border-bottom: none;
  }
  .data-row dt {
    color: #94a3b8;
    font-size: 0.85rem;
  }
  .data-row dd {
    margin: 0;
  }
  .data-row.sub dt {
    padding-left: 1.25rem;
    color: #64748b;
    font-size: 0.8rem;
  }
  .data-row.sub dd:not(.ok):not(.warn):not(.crit) {
    color: #cbd5e1;
  }
  .data-value {
    display: flex;
    align-items: baseline;
    gap: 0.35rem;
    font-size: 0.85rem;
  }
  .data-value.ok {
    color: #e2e8f0;
  }
  .data-value.warn {
    color: #fbbf24;
  }
  .data-value.crit {
    color: #f87171;
  }
  .data-hint {
    color: #64748b;
    font-size: 0.75rem;
    font-weight: 400;
  }
  .trend {
    font-size: 0.8rem;
    line-height: 1;
  }
  .trend.up {
    color: #f87171;
  }
  .trend.down {
    color: #4ade80;
  }
  .bar {
    flex: 1 1 auto;
    min-width: 40px;
    height: 6px;
    background: #1e293b;
    border-radius: 999px;
    overflow: hidden;
  }
  .bar-fill {
    display: block;
    height: 100%;
    border-radius: 999px;
    background: #64748b;
    transition: width 0.3s ease;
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

  @media (min-width: 1100px) {
    .data-cols:not(.lane) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: 1.5rem;
    }
    .data-cols:not(.lane) dl + dl .data-row:first-child {
      border-top: none;
    }
  }
</style>
