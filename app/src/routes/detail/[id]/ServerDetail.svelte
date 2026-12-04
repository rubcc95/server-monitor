<script lang="ts">
  import { monitor } from "../../../lib/monitor.svelte";
  import CpuPanel from "../../../lib/CpuPanel.svelte";
  import RamPanel from "../../../lib/RamPanel.svelte";
  import DataPanel from "../../../lib/DataPanel.svelte";

  let {
    id,
    tab = "cpu",
  }: {
    /** Servidor que muestra esta ficha. */
    id: number;
    /**
     * Pestaña activa en movil. La barra vive en la pagina, fuera del carrusel,
     * para que pueda quedarse fija junto a la cabecera.
     */
    tab?: "cpu" | "ram" | "datos";
  } = $props();

  const server = $derived(monitor.servers.find((s) => s.id === id) ?? null);
</script>

{#if !server}
  <p class="muted">Servidor no encontrado.</p>
{:else}
  <div class="content">
    <div class="usage-grid">
      <div
        id="panel-cpu"
        class="panel"
        class:active={tab === "cpu"}
        role="tabpanel"
        aria-labelledby="tab-cpu"
      >
        <CpuPanel {id} />
      </div>

      <div
        id="panel-ram"
        class="panel"
        class:active={tab === "ram"}
        role="tabpanel"
        aria-labelledby="tab-ram"
      >
        <RamPanel {id} />
      </div>

      <div
        id="panel-datos"
        class="panel panel-wide"
        class:active={tab === "datos"}
        role="tabpanel"
        aria-labelledby="tab-datos"
      >
        <DataPanel {id} />
      </div>
    </div>
  </div>
{/if}

<style>
  .content {
    display: grid;
    gap: 1rem;
  }
  .usage-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
  }
  .panel {
    display: grid;
    min-width: 0;
  }
  .panel-wide {
    grid-column: 1 / -1;
  }
  .muted {
    color: #64748b;
  }

  @media (max-width: 640px) {
    .panel {
      display: none;
    }
    .panel.active {
      display: grid;
    }
  }

  @media (min-width: 1100px) {
    .usage-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
