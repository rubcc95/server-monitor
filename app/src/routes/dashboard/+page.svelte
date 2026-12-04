<script lang="ts">
  import { onMount } from "svelte";
  import ServerLane from "../../lib/ServerLane.svelte";
  import ServerOverview from "../../lib/ServerOverview.svelte";
  import { monitor } from "../../lib/monitor.svelte";
  import { logs } from "../../lib/logs.svelte";
  import { alerts } from "../../lib/alerts.svelte";
  import { screens } from "../../lib/screens.svelte";
  import { toasts } from "../../lib/toasts.svelte";
  import {
    STEP_MS,
    overviewAt,
    stepAt,
    substateAt,
    substateFromElapsed,
    type Substate,
  } from "../../lib/dashboard/rotation";
  import type { AlertRow, LogRow } from "../../lib/types";

  /** Alto fijo de cada fila y separacion, en px (deben coincidir con el CSS). */
  const ROW_HEIGHT = 112;
  const ROW_GAP = 8;
  /** Filas a mostrar antes de poder medir el listado. */
  const FALLBACK_ROWS = 8;

  type Lane = 0 | 1;

  type FeedItem = {
    kind: "alert" | "log";
    id: number;
    at: number;
    entry: AlertRow | LogRow;
  };

  /** Servidor elegido a mano que ahora mismo no ocupa ningun carril. */
  let pinned = $state<{
    lane: Lane;
    index: number;
    since: number;
    until: number;
  } | null>(null);
  /** Reloj unico que mueve la rotacion de los carriles y la vista general. */
  let now = $state(Date.now());
  /** Alto disponible del listado, medido del DOM. */
  let rowsHeight = $state(0);

  const servers = $derived(monitor.servers);
  /** Solo cambian cuando cambia la lista, no con cada snapshot. */
  const serverCount = $derived(servers.length);

  const unread = $derived(
    logs.entries
      .filter((entry) => !entry.read)
      .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id),
  );

  /** Alertas activas y logs sin leer en un unico listado cronologico. */
  const feed = $derived.by<FeedItem[]>(() => {
    const items: FeedItem[] = [];

    for (const alert of alerts.active) {
      items.push({
        kind: "alert",
        id: alert.id,
        at: alert.createdAt,
        entry: alert,
      });
    }
    for (const log of unread) {
      items.push({ kind: "log", id: log.id, at: log.createdAt, entry: log });
    }

    return items.sort((a, b) => b.at - a.at || b.id - a.id);
  });

  /** Cuantas filas caben en el alto disponible. */
  const maxRows = $derived(
    rowsHeight > 0
      ? Math.max(
          1,
          Math.floor((rowsHeight + ROW_GAP) / (ROW_HEIGHT + ROW_GAP)),
        )
      : FALLBACK_ROWS,
  );
  const shownFeed = $derived(feed.slice(0, maxRows));

  // ---------------------------------------------------------------------------
  // Rotacion: cada carril avanza por su cuenta y, dentro de cada servidor,
  // recorre los subestados resumen, CPU, RAM y datos. Todo sale del reloj, asi
  // que el pin manual solo guarda desde cuando se fijo el servidor.
  // ---------------------------------------------------------------------------
  const managed = $derived(screens.managed);
  const isPresenter = $derived(managed ? screens.role.presenter : true);
  const secondaryIsFeed = $derived(
    isPresenter && (feed.length > 0 || logs.loading || logs.error),
  );

  /** Carril global del reparto de Rust; en web los carriles son 0 y 1. */
  function globalLane(lane: Lane): number {
    return managed ? (screens.role.lanes[lane] ?? -1) : lane;
  }

  /** Indice de servidor que ocupa un carril global en este instante. */
  function laneIndexFor(laneId: number): number {
    const laneCount = screens.role.laneCount;
    if (laneId < 0 || serverCount === 0 || laneCount === 0) return -1;
    if (laneId >= Math.min(laneCount, serverCount)) return -1;
    const step = stepAt(now, laneId);
    const offset = laneCount < serverCount ? step * laneCount : step;
    return (laneId + offset) % serverCount;
  }

  function laneForServer(index: number): number {
    for (const lanes of Object.values(screens.role.laneOwners)) {
      for (const lane of lanes) {
        if (laneIndexFor(lane) === index) return lane;
      }
    }
    return -1;
  }

  const pinnedEntry = $derived(
    pinned !== null && now < pinned.until && pinned.index < serverCount
      ? pinned
      : null,
  );

  function laneIndex(lane: Lane): number {
    const current = pinnedEntry;
    if (current && current.lane === lane) return current.index;
    if (serverCount === 0) return -1;
    if (managed) return laneIndexFor(globalLane(lane));
    // En web los dos carriles arrancan en mitades distintas de la lista.
    return lane === 0
      ? stepAt(now, 0) % serverCount
      : (stepAt(now, 1) + Math.ceil(serverCount / 2)) % serverCount;
  }

  function laneSubstate(lane: Lane): Substate {
    const current = pinnedEntry;
    if (current && current.lane === lane) {
      return substateFromElapsed(now - current.since);
    }
    const laneId = managed ? globalLane(lane) : lane;
    return substateAt(now, laneId < 0 ? lane : laneId);
  }

  const primaryIndex = $derived(laneIndex(0));
  const secondaryIndex = $derived(laneIndex(1));
  const primarySubstate = $derived(laneSubstate(0));
  const secondarySubstate = $derived(laneSubstate(1));

  /** La vista general nunca tapa el feed mientras haya algo que enseñar. */
  const showOverview = $derived(
    serverCount > 0 && overviewAt(now) && !secondaryIsFeed,
  );

  /** Servidores que ahora mismo estan en otra pantalla. */
  const elsewhere = $derived.by(() => {
    const ids = new Set<number>();
    if (!managed) return ids;

    for (const lanes of Object.values(screens.role.laneOwners)) {
      for (const lane of lanes) {
        const index = laneIndexFor(lane);
        if (index >= 0) ids.add(servers[index]!.id);
      }
    }
    for (const lane of screens.role.lanes) {
      const index = laneIndexFor(lane);
      if (index >= 0) ids.delete(servers[index]!.id);
    }
    return ids;
  });

  function timeOf(ms: number): string {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function modeLabel(mode: "error" | "warn" | "info"): string {
    return mode === "error" ? "Error" : mode === "warn" ? "Aviso" : "Info";
  }

  function select(lane: Lane, index: number): void {
    if (managed) {
      if (screens.role.laneCount === 0) return;
      const from = globalLane(lane);
      const target = laneForServer(index);
      if (from >= 0 && target >= 0) {
        void screens.select(from, target);
        return;
      }
    }

    pinned = { lane, index, since: now, until: now + STEP_MS };
  }

  // Al (re)conectar el SSE se recuperan los logs que llegaran durante el corte.
  $effect(() => {
    if (monitor.eventsConnected) void logs.load();
  });

  onMount(() => {
    const resumeToasts = toasts.suspend();
    // El dashboard puede abrirse directamente: asegura el canal SSE.
    void monitor.load();
    // El SSE solo empuja logs nuevos; aqui se recuperan los persistidos sin leer.
    void logs.load();

    const onVisibility = (): void => {
      now = Date.now();
      // Al volver a la ventana se recuperan los logs del periodo oculto.
      if (document.visibilityState === "visible") void logs.load();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const clock = window.setInterval(() => (now = Date.now()), 1000);

    return () => {
      resumeToasts();
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(clock);
    };
  });
</script>

<div class="screen">
  {#if showOverview}
    <div class="overview">
      <ServerOverview {servers} />
    </div>
  {:else}
    <ServerLane
      {servers}
      {elsewhere}
      index={primaryIndex}
      substate={primarySubstate}
      onSelect={(index) => select(0, index)}
    />

    {#if !secondaryIsFeed && servers.length > 0}
      <!-- Sin logs ni tareas pendientes: segundo carril de servidores. -->
      {#if secondaryIndex >= 0}
        <ServerLane
          {servers}
          {elsewhere}
          index={secondaryIndex}
          substate={secondarySubstate}
          onSelect={(index) => select(1, index)}
        />
      {:else}
        <p class="feed-empty">Sin más servidores</p>
      {/if}
    {:else}
      <section class="feed-panel" aria-label="Alertas">
        {#if feed.length === 0}
          {#if logs.loading}
            <p class="feed-empty">Cargando…</p>
          {:else if logs.error}
            <p class="feed-empty error">No se pudieron cargar las alertas</p>
          {:else}
            <p class="feed-empty ok">Todo en orden! (Por ahora)</p>
          {/if}
        {:else}
          <ul class="rows" bind:clientHeight={rowsHeight}>
            {#each shownFeed as item (item.kind + "-" + item.id)}
              {@const entry = item.entry}
              <li class="row {entry.mode}" class:alert={item.kind === "alert"}>
                <div class="row-top">
                  <span class="mode">{modeLabel(entry.mode)}</span>
                  <span class="source">{entry.source}</span>
                  {#if entry.domain}<span class="domain">{entry.domain}</span
                    >{/if}
                  {#if entry.code !== undefined}<span class="code"
                      >#{entry.code}</span
                    >{/if}
                  <span class="time">{timeOf(entry.createdAt)}</span>
                </div>
                <p class="message" title={entry.message}>{entry.message}</p>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  {/if}

  <!-- Flotante y oculto: aparece al acercar el raton a la esquina. -->
  <div class="more-zone">
    <a class="more" href="/">Regresar</a>
  </div>
</div>

<div class="mobile-note">
  <p>El dashboard solo está disponible en escritorio.</p>
  <a href="/">Volver al inicio</a>
</div>

<style>
  .screen {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    gap: 1rem;
    box-sizing: border-box;
    flex: 1 1 auto;
    min-height: 0;
    padding: 1rem 1rem;
  }

  .overview {
    display: grid;
    grid-column: 1 / -1;
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }

  .feed-panel {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
  }

  .feed-head {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
  }

  .feed-head h2 {
    margin: 0;
    color: #e2e8f0;
    font-size: clamp(0.95rem, 1.8vh, 1.25rem);
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .counts {
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-left: auto;
  }

  .count {
    padding: 0.15rem 0.65rem;
    color: #cbd5e1;
    background: #16233d;
    border: 1px solid #334155;
    border-radius: 999px;
    font-size: clamp(0.8rem, 1.55vh, 1rem);
    font-weight: 700;
    line-height: 1.3;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .count.crit {
    color: #fecaca;
    background: rgb(248 113 113 / 15%);
    border-color: rgb(248 113 113 / 40%);
  }

  .count.zero {
    color: #94a3b8;
    background: #16233d;
    border-color: #334155;
  }

  .rows {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow: hidden;
    list-style: none;
  }

  .row {
    display: flex;
    flex: 0 0 auto;
    flex-direction: column;
    justify-content: center;
    gap: 0.5rem;
    box-sizing: border-box;
    height: 112px;
    padding: 0.5rem 0.9rem;
    overflow: hidden;
    background: #111c33;
    border: 1px solid #1e293b;
    border-left: 5px solid #38bdf8;
    border-radius: 10px;
  }

  .row.alert {
    background: #422636;
  }

  .row.error {
    border-left-color: #f87171;
  }

  .row.warn {
    border-left-color: #fbbf24;
  }

  .row.info {
    border-left-color: #38bdf8;
  }

  .row-top {
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    overflow: hidden;
    font-size: clamp(0.8rem, 1.45vh, 1.05rem);
    white-space: nowrap;
  }

  .mode {
	font-size: 1.7rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .row.error .mode {
    color: #f87171;
  }

  .row.warn .mode {
    color: #fbbf24;
  }

  .row.info .mode {
    color: #38bdf8;
  }

  .source {
	font-size: 2rem;
    overflow: hidden;
    color: #e2e8f0;
    font-weight: 700;
    text-overflow: ellipsis;
  }

  .domain,
  .code {
	font-size: 1.5rem;
    overflow: hidden;
    color: #94a3b8;
    text-overflow: ellipsis;
  }

  .code {
    font-family: ui-monospace, monospace;
  }

  .time {
	font-size: 1.5rem;
    flex: 0 0 auto;
    margin-left: auto;
    color: #64748b;
    font-variant-numeric: tabular-nums;
  }

  .message {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
	font-size: 100px;
    overflow-wrap: anywhere;
    color: #e2e8f0;
    font-size: clamp(1.55rem, 2.1vh, 2.05rem);
    line-height: 1.3;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }

  /* Zona invisible en la esquina: da margen para "acercarse" al boton. */
  .more-zone {
    position: absolute;
    top: 0.5rem;
    right: 0.75rem;
    z-index: 5;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.4rem;
    padding: 1rem 1rem 3rem 3rem;
  }

  .more {
    display: inline-block;
    padding: 0.3rem 0.85rem;
    font-family: inherit;
    line-height: 1.2;
    cursor: pointer;
    color: #cbd5e1;
    background: rgb(15 23 42 / 88%);
    border: 1px solid #334155;
    border-radius: 999px;
    font-size: clamp(0.8rem, 1.3vh, 0.95rem);
    text-decoration: none;
    backdrop-filter: blur(4px);
    opacity: 0;
    transform: translateY(4px);
    transition:
      opacity 150ms ease,
      transform 150ms ease,
      color 150ms ease,
      border-color 150ms ease;
  }

  .more-zone:hover .more,
  .more-zone:focus-within .more {
    opacity: 1;
    transform: none;
  }

  .more:hover,
  .more:focus-visible {
    color: #38bdf8;
    border-color: #38bdf8;
  }

  .feed-empty {
    display: grid;
    flex: 1 1 auto;
    place-items: center;
    margin: 0;
    color: #94a3b8;
    font-size: clamp(2.5rem, 2.5vh, 1.8rem);
  }

  .feed-empty.ok {
    color: #505050;
    font-style: italic;
  }

  .feed-empty.error {
    color: #f87171;
    font-weight: 600;
  }

  .mobile-note {
    display: none;
  }

  @media (max-width: 640px) {
    .screen {
      display: none;
    }

    .mobile-note {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 1rem;
      padding: 2rem;
      color: #94a3b8;
      text-align: center;
    }

    .mobile-note a {
      color: #38bdf8;
    }
  }
</style>
