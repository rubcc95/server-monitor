<script lang="ts">
  /**
   * Texto en una sola linea: si no cabe, se desplaza de ida y vuelta en lugar
   * de recortarse con puntos suspensivos.
   */
  let { text, class: className = "" }: { text: string; class?: string } =
    $props();

  /** Velocidad del desplazamiento, en px por segundo. */
  const SPEED = 60;
  /** Fraccion del ciclo que el texto se queda quieto en cada extremo. */
  const PAUSE = 0.15;

  let box = $state<HTMLElement>();
  let inner = $state<HTMLElement>();
  let overflow = $state(0);

  function measure(): void {
    if (!box || !inner) return;
    overflow = Math.max(0, Math.ceil(inner.scrollWidth - box.clientWidth));
  }

  $effect(() => {
    if (!box || !inner) return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(inner);
    return () => observer.disconnect();
  });

  // El texto puede cambiar sin que cambie el tamaño del contenedor.
  $effect(() => {
    void text;
    measure();
  });

  const duration = $derived(overflow / SPEED / (1 - 2 * PAUSE));
</script>

<span class="marquee {className}" bind:this={box} title={text}>
  <span
    class="inner"
    class:moving={overflow > 0}
    bind:this={inner}
    style:--shift={`-${overflow}px`}
    style:--duration={`${duration}s`}>{text}</span
  >
</span>

<style>
  .marquee {
    display: block;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }

  .inner {
    display: inline-block;
    white-space: nowrap;
  }

  .inner.moving {
    animation: marquee var(--duration) ease-in-out infinite alternate;
  }

  @keyframes marquee {
    0%,
    15% {
      transform: translateX(0);
    }
    85%,
    100% {
      transform: translateX(var(--shift));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .inner.moving {
      animation: none;
    }
  }
</style>
