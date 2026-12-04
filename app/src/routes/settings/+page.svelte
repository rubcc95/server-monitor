<script lang="ts"> 
	import { onMount } from 'svelte';
	import { monitor } from '../../lib/monitor.svelte';
	import { logs } from '../../lib/logs.svelte';
	import { alerts } from '../../lib/alerts.svelte';
	import { auth } from '../../lib/auth.svelte';
	import { getStoredApiUrl } from '../../lib/config';

	/** Escritorio y Android: servidor guardado en el dispositivo. */
	const serverUrl = getStoredApiUrl();
	import type { Server } from '../../lib/types';
	import PageHeader from '../../lib/PageHeader.svelte';
	import PageScroll from '../../lib/PageScroll.svelte';
	import Card from '../../lib/Card.svelte';
	import Button from '../../lib/Button.svelte';
	import ServerCard from './ServerCard.svelte';
	import ChangePassword from './ChangePassword.svelte';
	import alertIcon from '@iconify-icons/mdi/alert-outline';
	import plusIcon from '@iconify-icons/mdi/plus';

	let status = $state<string | null>(null);
	let error = $state<string | null>(null);

	onMount(() => {
		if (monitor.servers.length === 0) void monitor.load();
	});

	async function logout(): Promise<void> {
		await auth.logout();
		monitor.reset();
	}

	async function remove(server: Server): Promise<void> {
		if (!confirm(`¿Eliminar ${server.name}?`)) return;
		status = null;
		error = null;
		try {
			await monitor.removeServer(server.id);
			status = 'Servidor eliminado';
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}
</script>

<PageHeader
	title="Ajustes"
	back="/" 
	nav={[
    { onclick: () => void logout(), label: 'Cerrar sesión' },
    { href: '/alerts', label: 'Alertas', icon: alertIcon, badge: logs.unread + alerts.active.length }
    ]}
/>

<PageScroll>

<section class="account" aria-labelledby="account-title">
	<div class="section-head">
		<h2 id="account-title">Cuenta</h2>
	</div>
	{#if serverUrl}
		<p class="hint server-url">
			Servidor: {serverUrl}. Para cambiarlo, cierra sesión.
		</p>
	{/if}
	<ChangePassword />
</section>

<section class="servers" aria-labelledby="servers-title">
	<div class="section-head">
		<h2 id="servers-title">Servidores</h2>
		<Button icon={plusIcon} href="/settings/new">Añadir servidor</Button>
	</div>

	{#if monitor.error}
		<p class="error" role="alert">{monitor.error}</p>
	{/if}
	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}
	{#if status}
		<p class="ok">{status}</p>
	{/if}

	{#if monitor.loading && monitor.servers.length === 0}
		<p class="muted">Cargando servidores…</p>
	{:else if monitor.servers.length === 0}
		<Card label="Sin servidores">
			<p class="empty">Todavía no hay servidores configurados.</p>
		</Card>
	{:else}
		<ul class="server-list">
			{#each monitor.servers as server (server.id)}
				<li>
					<ServerCard
						{server}
						editHref={`/settings/edit/${server.id}`}
						ondelete={() => void remove(server)}
					/>
				</li>
			{/each}
		</ul>
	{/if}
</section>
</PageScroll>

<style>
	.hint,
	.muted {
		margin: 0;
		color: #94a3b8;
		font-size: 0.85rem;
	}
	.ok {
		color: #22c55e;
		font-size: 0.85rem;
	}
	.error {
		color: #f87171;
		font-size: 0.85rem;
	}
	.server-url {
		margin-bottom: 0.9rem;
		overflow-wrap: anywhere;
	}
	.config-actions {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.servers,
	.account {
		margin-top: 1.75rem;
	}
	.section-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		margin-bottom: 0.9rem;
	}
	h2 {
		margin: 0;
		color: #cbd5e1;
		font-size: 0.85rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.server-list {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
		gap: 0.75rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.server-list > li {
		min-width: 0;
	}
	.empty {
		margin: 0;
		color: #94a3b8;
		font-size: 0.9rem;
	}
	@media (max-width: 640px) {
		.servers,
		.account {
			margin-top: 1.5rem;
		}
		.section-head {
			align-items: stretch;
			flex-direction: column;
			gap: 0.6rem;
		}
		.server-list {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
		}
		.server-list > li {
			border-bottom: 1px solid #1e293b;
		}
		.server-list > li:last-child {
			border-bottom: none;
		}
	}
</style>
