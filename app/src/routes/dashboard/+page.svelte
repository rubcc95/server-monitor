<script lang="ts">
  import { onMount } from "svelte";
  import { fade } from "svelte/transition";
  import ServerLane from "../../lib/ServerLane.svelte";
  import ServerOverview from "../../lib/ServerOverview.svelte";
  import Marquee from "../../lib/Marquee.svelte";
  import { monitor } from "../../lib/monitor.svelte";
  import { logs } from "../../lib/logs.svelte";
  import { alerts } from "../../lib/alerts.svelte";
  import { screens } from "../../lib/screens.svelte";
  import { COLUMNS_STORAGE_KEY, webColumns } from "../../lib/displayColumns";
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

  type FeedItem = {
    kind: "alert" | "log";
    id: number;
    at: number;
    entry: AlertRow | LogRow;
  };

  /** Servidor elegido a mano que ahora mismo no ocupa ningun carril. */
  let pinned = $state<{
    lane: number;
    index: number;
    since: number;
    until: number;
  } | null>(null);
  /** Reloj unico que mueve la rotacion de los carriles y la vista general. */
  let now = $state(Date.now());
  /** Alto disponible del listado, medido del DOM. */
  let rowsHeight = $state(0);
  /** Override local de columnas en web; `null` es automatico. */
  let webOverride = $state<number | null>(__WEB__ ? webColumns() : null);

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

  /** Columnas: Rust en escritorio, ajuste local o dos por defecto en web. */
  const columns = $derived(
    managed ? screens.role.columns || 2 : (webOverride ?? 2),
  );
  const slots = $derived(Array.from({ length: columns }, (_, index) => index));

  /** El ultimo carril del presentador muestra el feed cuando hay algo. */
  const lastIsFeed = $derived(
    isPresenter && (feed.length > 0 || logs.loading || logs.error),
  );

  /** Carril global del reparto de Rust; en web los carriles son 0 y 1. */
  function globalLane(lane: number): number {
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

  function laneIndex(lane: number): number {
    const current = pinnedEntry;
    if (current && current.lane === lane) return current.index;
    if (serverCount === 0) return -1;
    if (managed) return laneIndexFor(globalLane(lane));
    if (lane >= serverCount) return -1;
    // En web los carriles arrancan repartidos por la lista.
    const offset = Math.ceil((serverCount * lane) / columns);
    return (stepAt(now, lane) + offset) % serverCount;
  }

  function laneSubstate(lane: number): Substate {
    const current = pinnedEntry;
    if (current && current.lane === lane) {
      return substateFromElapsed(now - current.since);
    }
    const laneId = managed ? globalLane(lane) : lane;
    return substateAt(now, laneId < 0 ? lane : laneId);
  }

  /** La vista general nunca tapa el feed mientras haya algo que enseñar. */
  const showOverview = $derived(
    serverCount > 0 && overviewAt(now) && !lastIsFeed,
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

  function select(lane: number, index: number): void {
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
      // Al volver a la ventana se recuperan los logs del periodo oculto y se
      // relee el ajuste local de columnas (puede haber cambiado en otra ventana).
      if (document.visibilityState === "visible") {
        void logs.load();
        if (screens.managed) void screens.reportGeometry();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    // Cambios hechos en otra pestana del navegador.
    const onStorage = (event: StorageEvent): void => {
      if (event.key === COLUMNS_STORAGE_KEY) webOverride = webColumns();
    };
    window.addEventListener("storage", onStorage);

    const clock = window.setInterval(() => (now = Date.now()), 1000);

    // La ventana acaba de entrar en fullscreen: Rust necesita el tamano real
    // para decidir cuantas columnas caben.
    const geometry = screens.managed
      ? window.setTimeout(() => void screens.reportGeometry(), 300)
      : null;

    return () => {
      resumeToasts();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("storage", onStorage);
      window.clearInterval(clock);
      if (geometry !== null) window.clearTimeout(geometry);
    };
  });
</script>

<div class="screen">
  <div class="stage">
    {#key showOverview}
      {#if showOverview}
        <div
          class="overview"
          in:fade={{ duration: 450 }}
          out:fade={{ duration: 200 }}
        >
          <ServerOverview {servers} />
        </div>
      {:else}
        <div
          class="lanes"
          style="--columns: {columns}"
          in:fade={{ duration: 450 }}
          out:fade={{ duration: 200 }}
        >
          {#each slots as slot (slot)}
            {#if slot === columns - 1 && lastIsFeed}
              <!-- El ultimo carril del presentador es el feed de alertas/logs. -->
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
                          <Marquee
                            class="source"
                            text={entry.source || entry.domain || ""}
                          />
                          <span class="time">{timeOf(entry.createdAt)}</span>
                        </div>
                        <Marquee class="message" text={entry.message} />
                      </li>
                    {/each}
                  </ul>
                {/if}
              </section>
            {:else}
              <ServerLane
                {servers}
                {elsewhere}
                index={laneIndex(slot)}
                substate={laneSubstate(slot)}
                onSelect={(index) => select(slot, index)}
              />
            {/if}
          {/each}
        </div>
      {/if}
    {/key}
  </div>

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
    display: flex;
    box-sizing: border-box;
    flex: 1 1 auto;
    min-height: 0;
    padding: 1rem 1rem;
  }

  /* Las dos capas se cruzan en el mismo sitio durante el fade. */
  .stage {
    position: relative;
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }

  .lanes,
  .overview {
    position: absolute;
    inset: 0;
    display: grid;
    gap: 1rem;
    min-height: 0;
    overflow: hidden;
  }

  .lanes {
    grid-template-columns: repeat(var(--columns, 2), minmax(0, 1fr));
  }

  .overview {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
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

  .row.alert.warn {
    background: #423822;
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
    min-width: 0;
  }

  .row-top :global(.source) {
    flex: 1 1 auto;
    color: #e2e8f0;
    font-size: 2rem;
    font-weight: 700;
  }

  .time {
    flex: 0 0 auto;
    margin-left: auto;
    color: #64748b;
    font-size: 1.5rem;
    font-variant-numeric: tabular-nums;
  }

  .row :global(.message) {
    color: #e2e8f0;
    font-size: clamp(1.55rem, 2.1vh, 2.05rem);
    line-height: 1.3;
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
