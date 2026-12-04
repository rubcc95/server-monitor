<script lang="ts">
  import { monitor } from "./monitor.svelte";
  import { memPoints } from "./metrics";
  import { thresholdsOf } from "./thresholds";
  import { level } from "./format";
  import Card from "./Card.svelte";
  import UsageCard from "./UsageCard.svelte";
  import { breakdownOf, buildDonut, clampPct, snapshotOf } from "./serverView";

  let {
    id,
    variant = "page",
  }: {
    id: number;
    /** `lane` adapta la tarjeta al carril del dashboard. */
    variant?: "page" | "lane";
  } = $props();

  const server = $derived(monitor.servers.find((s) => s.id === id) ?? null);
  const row = $derived(server ? snapshotOf(server, id) : null);
  const history = $derived(monitor.history[id] ?? []);
  const limits = $derived(server ? thresholdsOf(server) : null);

  const memUsedPct = $derived(
    row?.memTotalMb && row.memUsedMb != null
      ? (row.memUsedMb / row.memTotalMb) * 100
      : null,
  );
  const ramBusy = $derived(clampPct(memUsedPct));
  const memLvl = $derived(
    level(memUsedPct, limits?.mem.warn ?? 0, limits?.mem.crit ?? 0),
  );

  const breakdown = $derived(breakdownOf(server));
  const ramRows = $derived(
    [...breakdown].sort((a, b) => b.memPct - a.memPct).slice(0, 10),
  );
  const ramData = $derived(buildDonut(ramRows, "ram", ramBusy));
</script>

<Card title="RAM">
  <UsageCard
    value={memUsedPct}
    level={memLvl}
    points={memPoints(history)}
    color="#a78bfa"
    warn={limits?.mem.warn}
    crit={limits?.mem.crit}
    donut={ramData}
    {variant}
  />
</Card>
