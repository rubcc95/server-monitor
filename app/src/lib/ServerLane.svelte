<script lang="ts">
	import { fade } from 'svelte/transition';
	import ServerPanel from './ServerPanel.svelte';
	import CpuPanel from './CpuPanel.svelte';
	import RamPanel from './RamPanel.svelte';
	import DataPanel from './DataPanel.svelte';
	import type { Substate } from './dashboard/rotation';
	import type { ServerInfoResponse } from './types';

	let {
		servers,
		index,
		substate,
		onSelect,
		elsewhere = new Set<number>()
	}: {
		servers: ServerInfoResponse[];
		index: number;
		substate: Substate;
		onSelect: (index: number) => void;
		/** Servidores que ya se estan mostrando en otra ventana. */
		elsewhere?: Set<number>;
	} = $props();

	const server = $derived<ServerInfoResponse | null>(servers[index] ?? null);

	const status = $derived.by<{ label: string; cls: string }>(() => {
		if (!server) return { label: 'sin servidor', cls: 'unknown' };
		if (server.collectedAt === undefined) return { label: 'sin datos', cls: 'unknown' };
		if (server.reachable) return { label: 'accesible', cls: 'ok' };
		return { label: 'caído', cls: 'crit' };
	});
</script>

<section class="server-panel" aria-label="Estado de servidores">
	{#if !server}
		<p class="empty-server">
			{servers.length === 0 ? 'No hay servidores configurados.' : 'Sin más servidores'}
		</p>
	{:else}
		<div class="server-slot">
			<div class="server-body">
				<header class="server-head">
					<div class="server-name">
						<h2>{server.name}</h2>
					</div>
					<span class="status {status.cls}">{status.label}</span>
				</header>

				<div class="lane-slot">
					{#key `${server.id}:${substate}`}
						<div
							class="lane-body"
							in:fade={{ duration: 450 }}
							out:fade={{ duration: 200 }}
						>
							{#if substate === 'summary'}
								<ServerPanel {server} />
							{:else}
								<div class="panel-body">
									{#if substate === 'cpu'}
										<CpuPanel id={server.id} variant="lane" />
									{:else if substate === 'ram'}
										<RamPanel id={server.id} variant="lane" />
									{:else}
										<DataPanel id={server.id} variant="lane" />
									{/if}
								</div>
							{/if}
						</div>
					{/key}
				</div>
			</div>
		</div>

		{#if servers.length > 1}
			<nav class="dots" aria-label="Seleccionar servidor">
				{#each servers as item, i (item.id)}
					{@const busy = elsewhere.has(item.id)}
					<button
						type="button"
						class="dot"
						class:active={i === index}
						class:elsewhere={busy}
						disabled={busy}
						aria-label={busy ? `${item.name} (en otra pantalla)` : `Ver ${item.name}`}
						title={busy ? `${item.name} (en otra pantalla)` : item.name}
						onclick={() => onSelect(i)}
					></button>
				{/each}
			</nav>
		{/if}
	{/if}
</section>

<style>
	.server-panel {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-height: 0;
	}

	.server-slot {
		position: relative;
		flex: 1 1 auto;
		min-height: 0;
	}

	.server-body {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		gap: clamp(0.6rem, 1.4vh, 1.1rem);
		min-height: 0;
	}

	.lane-slot {
		position: relative;
		flex: 1 1 auto;
		min-height: 0;
	}

	.lane-body {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.server-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
		flex: 0 0 auto;
	}

	.server-name {
		display: flex;
		align-items: center;
		gap: clamp(0.6rem, 1vw, 1rem);
		flex-wrap: wrap;
		min-width: 0;
	}

	.server-name h2 {
		margin: 0;
		font-size: clamp(1.8rem, 4vh, 3.4rem);
		font-weight: 800;
		line-height: 1.05;
		letter-spacing: -0.01em;
		overflow-wrap: anywhere;
	}

	.status {
		flex: 0 0 auto;
		padding: 0.15rem 0.7rem;
		font-size: clamp(1rem, 1.4vh, 1rem);
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		border: 1px solid;
		border-radius: 999px;
	}

	.status.ok {
		color: #4ade80;
		border-color: #166534;
		background: rgb(34 197 94 / 10%);
	}

	.status.crit {
		color: #f87171;
		border-color: #7f1d1d;
		background: rgb(248 113 113 / 12%);
	}

	.status.unknown {
		color: #94a3b8;
		border-color: #334155;
		background: rgb(148 163 184 / 8%);
	}

	.panel-body {
		display: flex;
		flex: 1 1 auto;
		min-height: 0;
		overflow: hidden;
	}

	.panel-body :global(.card) {
		flex: 1 1 auto;
		min-height: 0;
		width: 100%;
	}

	.dots {
		display: flex;
		flex: 0 0 auto;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.5rem;
	}

	.dot {
		width: 0.7rem;
		height: 0.7rem;
		padding: 0;
		background: #1e293b;
		border: 1px solid #475569;
		border-radius: 50%;
		cursor: pointer;
		transition:
			background-color 150ms ease,
			transform 150ms ease;
	}

	.dot.active {
		background: #38bdf8;
		border-color: #38bdf8;
		transform: scale(1.25);
	}

	.dot.elsewhere {
		opacity: 0.35;
		cursor: default;
	}

	.dot:focus-visible {
		outline: 2px solid #38bdf8;
		outline-offset: 2px;
	}

	.empty-server {
		margin: auto;
		color: #94a3b8;
		font-size: clamp(1.2rem, 3vh, 2rem);
		text-align: center;
	}
</style>
