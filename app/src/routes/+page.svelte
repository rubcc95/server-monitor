<script lang="ts">
	import { monitor } from '../lib/monitor.svelte';
	import { logs } from '../lib/logs.svelte';
	import { alerts } from '../lib/alerts.svelte';
	import PageHeader from '../lib/PageHeader.svelte';
	import PageScroll from '../lib/PageScroll.svelte';
	import ServerSummaryCard from '../lib/ServerSummaryCard.svelte';
	import alertIcon from '@iconify-icons/mdi/alert-outline';
	import settingsIcon from '@iconify-icons/mdi/cog';
	import dashboardIcon from '@iconify-icons/mdi/television';

	function onCardClick(event: MouseEvent): void {
		// El click sobre una gráfica cambia su ventana temporal; no debe abrir la ficha.
		if ((event.target as Element | null)?.closest('[data-chart]')) event.preventDefault();
	}
</script>

<PageHeader
	title="Server Monitor"
	nav={[
		{ href: '/dashboard', label: 'Dashboard', icon: dashboardIcon, desktopOnly: true },
		{ href: '/settings', label: 'Ajustes', icon: settingsIcon },
		{ href: '/alerts', label: 'Alertas', icon: alertIcon, badge: logs.unread + alerts.active.length }
	]}
/>


<PageScroll>
{#if monitor.error}
	<p class="error">Error: {monitor.error}</p>
{/if}

{#if monitor.servers.length === 0 && !monitor.loading}
	<div class="empty">
		<p>No hay servidores configurados.</p>
		<a href="/settings/new">Añadir un servidor</a>
	</div>
{:else}
	<div class="grid">
		{#each monitor.servers as server, i (server.id)}
			<a
				class="server-link"
				href={`/detail/${server.id}`}
				onclick={onCardClick}
				aria-label={`Ver detalle de ${server.name}`}
			>
				<ServerSummaryCard {server} />
			</a>
			{#if i < monitor.servers.length - 1}
				<hr class="separator" />
			{/if}
		{/each}
	</div>
{/if}
</PageScroll>

<style>
	.empty a {
		background: #1e293b;
		border: 1px solid #334155;
		color: #e2e8f0;
		border-radius: 6px;
		padding: 0.35rem 0.75rem;
		cursor: pointer;
		text-decoration: none;
		font-size: 0.9rem;
	}
	.empty a:hover {
		border-color: #38bdf8;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
		gap: 1rem;
	}
	.server-link {
		display: block;
		color: inherit;
		text-decoration: none;
		border-radius: 12px;
	}
	.server-link :global(.card) {
		transition:
			border-color 0.15s ease,
			background 0.15s ease;
	}
	.server-link:focus:not(:focus-visible) {
		outline: none;
	}
	.server-link:focus-visible {
		outline: 2px solid #38bdf8;
		outline-offset: 2px;
	}
	.separator {
		display: none;
		margin: 0;
		border: 0;
	}
	@media (max-width: 640px) {
		.separator {
			display: block;
			width: 100%;
			border-top: 1px solid #1e293b;
		}
	}
	@media (min-width: 641px) {
		.server-link:hover :global(.card) {
			border-color: #38bdf8;
			background: #132143;
		}
		.server-link:hover :global(.card-title) {
			color: #38bdf8;
		}
	}
	.error {
		color: #f87171;
	}
	.empty {
		text-align: center;
		padding: 3rem;
		color: #94a3b8;
	}
</style>
