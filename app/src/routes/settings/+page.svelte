<script lang="ts"> 
	import { onMount } from 'svelte';
	import { monitor } from '../../lib/monitor.svelte';
	import { logs } from '../../lib/logs.svelte';
	import { alerts } from '../../lib/alerts.svelte';
	import { auth } from '../../lib/auth.svelte';
	import { getStoredApiUrl } from '../../lib/config';
	import {
		canConfigureColumns,
		listDisplays,
		MAX_COLUMNS,
		readColumnOverride,
		setColumnOverride,
		type DisplayEntry
	} from '../../lib/displayColumns';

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
	/** Ajuste local de columnas del dashboard, por pantalla. */
	let displays = $state<DisplayEntry[]>([]);
	let columnOverrides = $state<Record<string, number>>({});
	let displayError = $state<string | null>(null);

	onMount(() => {
		if (monitor.servers.length === 0) void monitor.load();
		if (canConfigureColumns) void loadDisplays();
	});

	async function loadDisplays(): Promise<void> {
		displayError = null;
		try {
			displays = await listDisplays();
			const overrides: Record<string, number> = {};
			for (const display of displays) {
				const columns = readColumnOverride(display.key);
				if (columns !== null) overrides[display.key] = columns;
			}
			columnOverrides = overrides;
		} catch (e) {
			displayError = e instanceof Error ? e.message : String(e);
		}
	}

	/** Campo vacio = automatico. Se admite cualquier entero >= 1. */
	function onColumnsInput(display: DisplayEntry, event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const raw = input.value.trim();
		const parsed = raw === '' ? null : Number(raw);

		if (parsed !== null && (!Number.isFinite(parsed) || parsed < 1)) {
			input.value = columnOverrides[display.key]?.toString() ?? '';
			return;
		}

		const columns =
			parsed === null ? null : Math.min(MAX_COLUMNS, Math.round(parsed));

		if (columns !== null && columns !== parsed) input.value = String(columns);

		setColumnOverride(display.key, columns);

		const next = { ...columnOverrides };
		if (columns === null) delete next[display.key];
		else next[display.key] = columns;
		columnOverrides = next;
	}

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

{#if canConfigureColumns}
<section class="display-settings" aria-labelledby="display-title">
	<div class="section-head">
		<h2 id="display-title">Dashboard</h2>
	</div>
	<Card label="Columnas por pantalla">
		<p class="muted">
			Este ajuste se guarda solo en este dispositivo. Deja el campo vacío
			para usar el cálculo automático.
		</p>
		{#if displayError}
			<p class="error" role="alert">{displayError}</p>
		{:else if displays.length === 0}
			<p class="empty">No se han detectado pantallas.</p>
		{:else}
			<ul class="display-list">
				{#each displays as display (display.key)}
					<li class="display-row">
						<div class="display-info">
							<span class="display-name">
								{display.name}
								{#if display.isCurrent}
									<span class="current">actual</span>
								{/if}
							</span>
							<span class="display-meta">
								{#if display.widthMm > 0}
									{display.widthMm} × {display.heightMm} mm
								{:else}
									Tamaño físico desconocido
								{/if}
								· {display.width} × {display.height} px
							</span>
						</div>
						<label class="display-control">
							<span>Columnas</span>
							<input
								type="number"
								min="1"
								max={MAX_COLUMNS}
								step="1"
								inputmode="numeric"
								placeholder="Auto"
								value={columnOverrides[display.key] ?? ''}
								oninput={(event) => onColumnsInput(display, event)}
							/>
						</label>
					</li>
				{/each}
			</ul>
		{/if}
	</Card>
</section>
{/if}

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
	.account,
	.display-settings {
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
	.display-list {
		display: flex;
		flex-direction: column;
		gap: 0;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.display-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		padding: 0.65rem 0;
		border-bottom: 1px solid #1e293b;
	}
	.display-row:first-child {
		padding-top: 0.2rem;
	}
	.display-row:last-child {
		padding-bottom: 0;
		border-bottom: none;
	}
	.display-info {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}
	.display-name {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		color: #e2e8f0;
		font-size: 0.95rem;
		font-weight: 600;
	}
	.current {
		padding: 0 0.4rem;
		color: #38bdf8;
		border: 1px solid #0e7490;
		border-radius: 999px;
		font-size: 0.65rem;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}
	.display-meta {
		color: #94a3b8;
		font-size: 0.8rem;
	}
	.display-control {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: #cbd5e1;
		font-size: 0.85rem;
	}
	.display-control input {
		width: 5.5rem;
		box-sizing: border-box;
		padding: 0.35rem 0.5rem;
		color: #e2e8f0;
		background: #0f172a;
		border: 1px solid #334155;
		border-radius: 8px;
		font: inherit;
		font-variant-numeric: tabular-nums;
	}
	.display-control input:focus {
		outline: 2px solid #38bdf8;
		outline-offset: 1px;
	}
	@media (max-width: 640px) {
		.servers,
		.account,
		.display-settings {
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
