<script lang="ts">
  import ServerSummaryCard from "./ServerSummaryCard.svelte";
  import type { ServerInfoResponse } from "./types";

  let { servers }: { servers: ServerInfoResponse[] } = $props();
</script>

<div class="grid" aria-label="Resumen de servidores">
  {#each servers as server (server.id)}
    <ServerSummaryCard {server} variant="overview" />
  {/each}
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(420px, 1fr));
    grid-auto-rows: minmax(0, 1fr);
    gap: 1rem;
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden;
    align-content: stretch;
  }

  .grid :global(.card) {
    min-height: 0;
    overflow: hidden;
  }

  @media (max-width: 900px) {
    .grid {
      grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    }
  }
</style>
