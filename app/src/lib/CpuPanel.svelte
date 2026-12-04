<script lang="ts">
  import { monitor } from "./monitor.svelte";
  import { cpuPoints } from "./metrics";
  import { thresholdsOf } from "./thresholds";
  import { level } from "./format";
  import Card from "./Card.svelte";
  import UsageCard from "./UsageCard.svelte";
  import {
    breakdownOf,
    buildCpuTypeDonut,
    buildDonut,
    clampPct,
    snapshotOf,
  } from "./serverView";

  let {
    id,
    variant = "page",
  }: {
    id: number;
    /** `lane` adapta la tarjeta al carril del dashboard. */
    variant?: "page" | "lane";
  } = $props();

  /** Vista del desglose de CPU: por proceso o por tipo de consumo. */
  let cpuView = $state<"process" | "type">("process");

  const server = $derived(monitor.servers.find((s) => s.id === id) ?? null);
  const row = $derived(server ? snapshotOf(server, id) : null);
  const history = $derived(monitor.history[id] ?? []);
  const limits = $derived(server ? thresholdsOf(server) : null);

  const cpuBusy = $derived(clampPct(row?.cpuBusy));
  const cpuLvl = $derived(
    level(row?.cpuBusy ?? null, limits?.cpu.warn ?? 0, limits?.cpu.crit ?? 0),
  );

  const breakdown = $derived(breakdownOf(server));

  // La union puede tener hasta 20 procesos: cada donut usa solo su top 10.
  const cpuRows = $derived(
    [...breakdown].sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 10),
  );

  const cpuData = $derived(buildDonut(cpuRows, "cpu", cpuBusy));
  const cpuTypeData = $derived(
    buildCpuTypeDonut(row, cpuBusy, server?.kind === "daemon"),
  );
</script>

<Card title="CPU">
  {#snippet buttons()}
    <button
      type="button"
      class="swap"
      title={cpuView === "process"
        ? "Ver CPU por tipo de gasto"
        : "Ver CPU por proceso"}
      onclick={() =>
        (cpuView = cpuView === "process" ? "type" : "process")}
    >
      {cpuView === "process" ? "Por tipo" : "Por proceso"}
    </button>
  {/snippet}
  <UsageCard
    value={row?.cpuBusy ?? null}
    level={cpuLvl}
    points={cpuPoints(history)}
    warn={limits?.cpu.warn}
    crit={limits?.cpu.crit}
    donut={cpuView === "process" ? cpuData : cpuTypeData}
    {variant}
  />
</Card>

<style>
  .swap {
    margin-left: auto;
    font: inherit;
    font-size: 0.7rem;
    line-height: 1;
    padding: 0.3rem 0.55rem;
    color: #94a3b8;
    background: #16233d;
    border: 1px solid #1e293b;
    border-radius: 999px;
    cursor: pointer;
  }
  .swap:hover {
    color: #e2e8f0;
    border-color: #334155;
  }
  .swap:focus-visible {
    outline: 2px solid #38bdf8;
    outline-offset: 2px;
  }
</style>
