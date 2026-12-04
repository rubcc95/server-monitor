<script lang="ts">
  import { onMount, tick } from "svelte";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import { monitor } from "../../../lib/monitor.svelte";
  import { logs } from "../../../lib/logs.svelte";
  import { alerts } from "../../../lib/alerts.svelte";
  import PageHeader from "../../../lib/PageHeader.svelte";
  import alertIcon from "@iconify-icons/mdi/alert-outline";
  import ServerDetail from "./ServerDetail.svelte";
  import PageScroll from "../../../lib/PageScroll.svelte";

  /** Duracion del desplazamiento entre fichas (debe coincidir con el CSS). */
  const DURATION = 280;
  /** Tiempo de inactividad antes de pasar solo a la ficha siguiente. */
  const AUTOPLAY_MS = 30_000;
  /** Porcentaje del ancho que hay que arrastrar para cambiar de ficha. */
  const DRAG_RATIO = 0.2;
  /** Velocidad (px/ms) a partir de la cual un gesto corto tambien cambia. */
  const DRAG_VELOCITY = 0.5;

  const id = $derived(Number(page.params.id));

  /**
   * Pestaña visible en movil. Vive aqui, fuera del carrusel, para que la barra
   * pueda quedarse fija junto a la cabecera y sea unica para todas las fichas.
   */
  let mobileTab = $state<"cpu" | "ram" | "datos">("cpu");

  /** Servidor que ocupa el centro de la pista. Manda el carrusel, no la URL. */
  let shownId = $state(Number(page.params.id));
  /** Desplazamiento temporal de la pista respecto al centro, en px. */
  let dragPx = $state(0);
  let width = $state(0);
  /** Activa la transicion CSS solo durante un cambio de ficha. */
  let animated = $state(false);
  let dragging = $state(false);
  let animating = $state(false);
  /** El puntero esta sobre el carrusel (incluye tooltips y flechas). */
  let hovering = $state(false);
  /** La pestaña esta visible: con la app en segundo plano no se pasa solo. */
  let visible = $state(true);
  /** Cambia con cada click/tecla para reiniciar la cuenta atras del autoplay. */
  let interactionTick = $state(0);
  /** Evita que un click posterior a un arrastre active controles del contenido. */
  let suppressClick = false;

  let viewportEl: HTMLDivElement;
  let trackEl: HTMLDivElement;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let navSeq = 0;
  /**
   * Id hacia el que navega el propio carrusel. Mientras la URL no lo refleje,
   * el efecto de sincronizacion no debe interpretarlo como navegacion externa.
   */
  let pendingNavId = $state<number | null>(null);

  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastT = 0;
  let velocity = 0;

  const servers = $derived(monitor.servers);
  const index = $derived(servers.findIndex((s) => s.id === shownId));
  const current = $derived(index >= 0 ? servers[index] : null);
  const canSlide = $derived(servers.length > 1 && index >= 0);

  /**
   * Pista de tres fichas: anterior, central y siguiente. Con 2 servidores el
   * anterior y el siguiente son el mismo, asi que las claves incluyen la ranura
   * (esas fichas se remontan al cambiar, algo aceptable en ese caso limite).
   */
  const slides = $derived.by<{ key: string; id: number }[]>(() => {
    if (index < 0) return [{ key: `current:${shownId}`, id: shownId }];
    const count = servers.length;
    if (count <= 1) return [{ key: `current:${shownId}`, id: shownId }];

    const prevId = servers[(index - 1 + count) % count]!.id;
    const nextId = servers[(index + 1) % count]!.id;

    if (count === 2) {
      return [
        { key: `prev:${shownId}:${prevId}`, id: prevId },
        { key: `current:${shownId}`, id: shownId },
        { key: `next:${shownId}:${nextId}`, id: nextId },
      ];
    }

    return [
      { key: String(prevId), id: prevId },
      { key: String(shownId), id: shownId },
      { key: String(nextId), id: nextId },
    ];
  });

  /** Ranura ocupada por la ficha central de la pista. */
  const centerSlot = $derived(slides.length > 1 ? 1 : 0);

  /** Nombre del servidor vecino, para el tooltip de las flechas. */
  function neighborName(dir: 1 | -1): string | null {
    if (!canSlide) return null;
    const count = servers.length;
    return servers[(index + dir + count) % count]?.name ?? null;
  }

  /**
   * Desplaza la pista hasta `target` px.
   *
   * La transicion se activa en un fotograma aparte y se fuerza un recalculo de
   * estilo antes de mover el transform: si el navegador ve el cambio de clase y
   * el del transform en el mismo recalculo, aplica el salto sin animar.
   */
  async function animateTo(target: number): Promise<void> {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    animated = true;
    await tick();
    if (trackEl) void trackEl.offsetWidth;
    dragPx = target;
    await new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        timer = null;
        animated = false;
        resolve();
      }, DURATION);
    });
  }

  function commit(targetId: number): void {
    // Recoloca la pista y recoloca las fichas en el mismo fotograma: la ficha
    // que acaba de entrar al centro es la misma que queda centrada tras el salto.
    dragPx = 0;
    pendingNavId = targetId;
    shownId = targetId;
    // reset:false conserva el scroll: la ficha se sustituye en el sitio.
    void goto(`/detalle/${targetId}`, { replace: true, reset: false });
  }

  /** Cambia de ficha en la direccion indicada (1 = siguiente, -1 = anterior). */
  async function slideTo(dir: 1 | -1): Promise<void> {
    if (!canSlide || animating) return;
    const count = servers.length;
    const target = servers[(index + dir + count) % count];
    if (!target) return;

    const token = ++navSeq;
    animating = true;
    await animateTo(-dir * (viewportEl?.clientWidth ?? 0));
    if (token !== navSeq) return;
    commit(target.id);
    animating = false;
  }

  function snapBack(): void {
    animating = true;
    const token = ++navSeq;
    void animateTo(0).then(() => {
      if (token === navSeq) animating = false;
    });
  }

  function onPointerDown(event: PointerEvent): void {
    if (!canSlide || animating) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest("button, a, input, select, textarea, label")) return;

    pointerId = event.pointerId;
    startX = lastX = event.clientX;
    startY = event.clientY;
    lastT = event.timeStamp;
    velocity = 0;
    suppressClick = false;
  }

  function onPointerMove(event: PointerEvent): void {
    if (pointerId !== event.pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;

    if (!dragging) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      // Si el gesto es mas vertical que horizontal, se deja el scroll nativo.
      if (Math.abs(dx) <= Math.abs(dy)) {
        pointerId = null;
        return;
      }
      dragging = true;
      viewportEl?.setPointerCapture(event.pointerId);
    }

    const dt = event.timeStamp - lastT;
    if (dt > 0) velocity = (event.clientX - lastX) / dt;
    lastX = event.clientX;
    lastT = event.timeStamp;
    dragPx = dx;
  }

  function onPointerUp(event: PointerEvent): void {
    if (pointerId !== event.pointerId) return;
    pointerId = null;
    if (!dragging) return;
    dragging = false;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);

    const dx = dragPx;
    const travelled = Math.abs(dx);
    const fast = Math.abs(velocity) > DRAG_VELOCITY;
    const far = travelled > width * DRAG_RATIO;
    const dir: 1 | -1 = (dx !== 0 ? dx : velocity) < 0 ? 1 : -1;

    if (canSlide && (far || (fast && travelled > 0))) {
      void slideTo(dir);
    } else {
      snapBack();
    }
  }

  function onPointerCancel(event: PointerEvent): void {
    if (pointerId !== event.pointerId) return;
    pointerId = null;
    if (!dragging) return;
    dragging = false;
    snapBack();
  }

  function onClickCapture(event: MouseEvent): void {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!canSlide || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]'))
      return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      void slideTo(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      void slideTo(1);
    }
  }

  // Navegacion externa (atras/adelante, enlace directo): adoptar el id de la URL.
  $effect(() => {
    const target = id;
    if (pendingNavId !== null) {
      // La URL aun no refleja el cambio hecho por el carrusel.
      if (target !== pendingNavId) return;
      pendingNavId = null;
      return;
    }
    if (!Number.isFinite(target) || target === shownId) return;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    navSeq += 1;
    animated = false;
    animating = false;
    dragPx = 0;
    shownId = target;
  });

  /**
   * Avance automatico cada 30 s. La cuenta se reinicia con cada cambio de
   * ficha, click o tecla, y no corre mientras haya un arrastre, una animacion,
   * el puntero sobre el carrusel (tooltips incluidos) o la pestaña en segundo plano.
   */
  $effect(() => {
    const tick = interactionTick;
    const target = shownId;
    if (!canSlide || dragging || animating || hovering || !visible) return;
    const autoTimer = setTimeout(() => {
      // Si algo reinicio la cuenta mientras el temporizador estaba en cola, se ignora.
      if (tick !== interactionTick || target !== shownId) return;
      void slideTo(1);
    }, AUTOPLAY_MS);
    return () => clearTimeout(autoTimer);
  });

  onMount(() => {
    window.addEventListener("keydown", onKeydown);

    visible = document.visibilityState === "visible";
    const onVisibility = (): void => {
      visible = document.visibilityState === "visible";
    };
    document.addEventListener("visibilitychange", onVisibility);

    // Cualquier click en la pantalla reinicia la cuenta atras.
    const onInteraction = (): void => {
      interactionTick += 1;
    };
    window.addEventListener("pointerdown", onInteraction, { passive: true });

    return () => {
      window.removeEventListener("keydown", onKeydown);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointerdown", onInteraction);
      if (timer !== null) clearTimeout(timer);
      navSeq += 1;
    };
  });
</script>

<PageHeader
  title={current?.name ?? "Servidor"}
  back="/"
  nav={[{ href: "/alerts", label: "Alertas", icon: alertIcon, badge: logs.unread + alerts.active.length }]}
>
  {#snippet below()}
    {#if current}
      <div class="tabs" role="tablist" aria-label="Secciones del servidor">
        <button
          type="button"
          role="tab"
          id="tab-cpu"
          class="tab"
          class:active={mobileTab === "cpu"}
          aria-selected={mobileTab === "cpu"}
          aria-controls="panel-cpu"
          onclick={() => (mobileTab = "cpu")}
        >
          CPU
        </button>
        <button
          type="button"
          role="tab"
          id="tab-ram"
          class="tab"
          class:active={mobileTab === "ram"}
          aria-selected={mobileTab === "ram"}
          aria-controls="panel-ram"
          onclick={() => (mobileTab = "ram")}
        >
          RAM
        </button>
        <button
          type="button"
          role="tab"
          id="tab-datos"
          class="tab"
          class:active={mobileTab === "datos"}
          aria-selected={mobileTab === "datos"}
          aria-controls="panel-datos"
          onclick={() => (mobileTab = "datos")}
        >
          Datos
        </button>
      </div>
    {/if}
  {/snippet}
</PageHeader>

<PageScroll>
<div
  class="carousel"
  onmouseenter={() => (hovering = true)}
  onmouseleave={() => (hovering = false)}
>
  <div
    class="viewport"
    class:dragging
    bind:this={viewportEl}
    bind:clientWidth={width}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerCancel}
    onclickcapture={onClickCapture}
  >
    <div
      class="track"
      class:animated
      bind:this={trackEl}
      style={`visibility:${width > 0 ? "visible" : "hidden"};transform:translate3d(${-centerSlot * width + dragPx}px, 0, 0)`}
      role="group"
      aria-roledescription="carrusel"
      aria-label="Servidores"
    >
      {#each slides as slide (slide.key)}
        {@const isCurrent = slide.id === shownId}
        <div class="slide" aria-hidden={!isCurrent} inert={!isCurrent}>
          <ServerDetail id={slide.id} tab={mobileTab} />
        </div>
      {/each}
    </div>
  </div>

  {#if canSlide}
    <button
      type="button"
      class="arrow prev"
      aria-label="Servidor anterior"
      title={neighborName(-1) ?? "Servidor anterior"}
      onclick={() => void slideTo(-1)}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path
          d="M10 3 5 8l5 5"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
    <button
      type="button"
      class="arrow next"
      aria-label="Servidor siguiente"
      title={neighborName(1) ?? "Servidor siguiente"}
      onclick={() => void slideTo(1)}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path
          d="M6 3l5 5-5 5"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
  {/if}
</div>
</PageScroll>

<style>
  /*
   * Barra de pestañas de movil. Se cuelga del snippet `below` de la cabecera,
   * dentro del bloque fijo, asi que no hace falta calcular su altura.
   */
  .tabs {
    display: none;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.4rem;
    padding-top: 0.75rem;
  }
  .tab {
    font: inherit;
    font-size: 0.75rem;
    font-weight: 600;
    padding: 0.45rem 0.5rem;
    color: #94a3b8;
    background: #16233d;
    border: 1px solid #1e293b;
    border-radius: 8px;
    cursor: pointer;
  }
  .tab.active {
    color: #e2e8f0;
    border-color: #38bdf8;
    background: #1b2a49;
  }
  .tab:focus-visible {
    outline: 2px solid #38bdf8;
    outline-offset: 2px;
  }

  @media (max-width: 640px) {
    .tabs {
      display: grid;
    }
  }

  .carousel {
    position: relative;
  }
  .viewport {
    overflow: hidden;
    touch-action: pan-y;
  }
  .viewport.dragging {
    cursor: grabbing;
    user-select: none;
  }
  .track {
    display: flex;
    align-items: flex-start;
    will-change: transform;
  }
  .track.animated {
    transition: transform 280ms cubic-bezier(0.22, 0.61, 0.36, 1);
  }
  .slide {
    flex: 0 0 100%;
    min-width: 0;
  }
  .arrow {
    position: absolute;
    top: 50%;
    z-index: 3;
    display: none;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    color: #cbd5e1;
    background: rgba(15, 23, 42, 0.82);
    border: 1px solid #334155;
    border-radius: 50%;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
    cursor: pointer;
    transform: translateY(-50%);
  }
  .arrow:hover {
    color: #38bdf8;
    border-color: #38bdf8;
  }
  .arrow:focus-visible {
    outline: 2px solid #38bdf8;
    outline-offset: 2px;
  }

  /*
   * Solo se muestran si el viewport deja margen suficiente a los lados de la
   * columna (1200px + 1rem de padding por lado). Por debajo, se ocultan en vez
   * de tapar las tarjetas; el arrastre y el teclado siguen funcionando.
   */
  @media (min-width: 1330px) {
    .arrow {
      display: grid;
    }
    .arrow.prev {
      left: -2.85rem;
    }
    .arrow.next {
      right: -2.85rem;
    }
  }
</style>
