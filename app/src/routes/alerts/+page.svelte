<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '@iconify/svelte';
	import dotsIcon from '@iconify-icons/mdi/dots-horizontal';
	import readIcon from '@iconify-icons/mdi/email-open-outline';
	import PageHeader from '../../lib/PageHeader.svelte'; 
	import PageScroll from '../../lib/PageScroll.svelte';
	import { alerts } from '../../lib/alerts.svelte';
	import { logs } from '../../lib/logs.svelte';
	import { toasts } from '../../lib/toasts.svelte';
	import type { AlertRow, LogRow } from '../../lib/types';

	type ModeFilter = 'all' | 'error' | 'warn' | 'info';

	let mode = $state<ModeFilter>('all');
	let search = $state('');
	let openMenu = $state<number | null>(null);
	let expanded = $state<Record<string, boolean>>({});

	function toggleExpanded(event: MouseEvent, key: string): void {
		const target = event.target as Element | null;
		if (target?.closest('button, [role="menu"]')) return;
		expanded = { ...expanded, [key]: !expanded[key] };
	}

	/**
	 * Anima el mensaje entre una linea y su altura real. La clase solo cambia
	 * el estado; los estilos concretos se aplican aqui para poder medir.
	 */
	function animateMessage(node: HTMLElement) {
		let cancel: (() => void) | null = null;

		const finish = (callback: () => void): void => {
			cancel?.();
			let done = false;

			const run = (): void => {
				if (done) return;
				done = true;
				node.removeEventListener('transitionend', onEnd);
				window.clearTimeout(timer);
				if (cancel === cancelCurrent) cancel = null;
				callback();
			};

			const onEnd = (event: TransitionEvent): void => {
				if (event.target === node && event.propertyName === 'height') run();
			};

			const cancelCurrent = (): void => {
				done = true;
				node.removeEventListener('transitionend', onEnd);
				window.clearTimeout(timer);
			};

			node.addEventListener('transitionend', onEnd);
			const timer = window.setTimeout(run, 300);
			cancel = cancelCurrent;
		};

		return {
			update(value: boolean): void {
				cancel?.();
				cancel = null;

				const lineHeight = parseFloat(getComputedStyle(node).lineHeight) || node.clientHeight;
				const start = node.getBoundingClientRect().height;

				if (value) {
					node.style.setProperty('-webkit-line-clamp', 'none');
					node.style.setProperty('line-clamp', 'none');
					node.style.height = 'auto';
					const end = node.scrollHeight;
					node.style.height = `${start}px`;
					void node.offsetHeight;
					node.style.height = `${end}px`;
					finish(() => {
						node.style.height = 'auto';
					});
				} else {
					node.style.height = `${start}px`;
					node.style.setProperty('-webkit-line-clamp', 'none');
					node.style.setProperty('line-clamp', 'none');
					void node.offsetHeight;
					node.style.height = `${lineHeight}px`;
					finish(() => {
						node.style.height = '';
						node.style.setProperty('-webkit-line-clamp', '1');
						node.style.setProperty('line-clamp', '1');
					});
				}
			},
			destroy(): void {
				cancel?.();
				node.style.height = '';
			}
		};
	}

	function toggleMenu(event: MouseEvent, id: number): void {
		event.stopPropagation();
		openMenu = openMenu === id ? null : id;
	}

	function closeMenu(): void {
		openMenu = null;
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || openMenu === null) return;
		// Cierra solo el menu: sin esto, el Esc global tambien saldria a "/".
		event.preventDefault();
		closeMenu();
	}

	function markUnread(id: number): void {
		closeMenu();
		void logs.setRead(id, false);
	}

	function markAllRead(): void {
		closeMenu();
		void logs.markAllRead();
	}

	function removeLog(id: number): void {
		closeMenu();
		void logs.remove(id);
	}

	const filtered = $derived.by<LogRow[]>(() => {
		const query = search.trim().toLowerCase();
		return logs.entries
			.filter((entry) => {
				if (mode !== 'all' && entry.mode !== mode) return false;
				if (!query) return true;
				const haystack = `${entry.source ?? ''} ${entry.domain ?? ''} ${entry.code ?? ''} ${entry.message}`;
				return haystack.toLowerCase().includes(query);
			})
			.sort((a, b) => {
				if (a.read !== b.read) return a.read ? 1 : -1;
				return b.createdAt - a.createdAt || b.id - a.id;
			});
	});

	function labelOf(value: LogRow['mode']): string {
		return value === 'error' ? 'Error' : value === 'warn' ? 'Aviso' : 'Info';
	}

	/** Tooltip de la cabecera: solo con las partes que existen. */
	function headTitle(entry: LogRow | AlertRow): string {
		return [
			labelOf(entry.mode),
			formatTime(entry.createdAt),
			entry.source,
			entry.domain,
			entry.code !== undefined ? `#${entry.code}` : null
		]
			.filter((part): part is string => Boolean(part))
			.join(' · ');
	}

	function formatTime(value: number): string {
		return new Date(value).toLocaleString([], {
			day: '2-digit',
			month: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
	}

	onMount(() => {
		void logs.load();
		return toasts.suspend();
	});
</script>

<svelte:window onclick={closeMenu} />
<!--
	En `document` (no en `window`): en fase de burbuja el evento llega antes a
	document, asi el Esc del menu se marca como consumido antes del handler
	global que devuelve a la ruta principal.
-->
<svelte:document onkeydown={onKeydown} />

<PageHeader
	title="Alertas"
	back="/"
	nav={logs.unread > 0
		? [{ label: 'Marcar todos como leído', onclick: markAllRead }]
		: []}
/>

<PageScroll>
{#if alerts.active.length > 0}
	<section class="alerts" aria-label="Alertas activas">
		<h2>Alertas activas</h2>
		<ul class="list">
			{#each alerts.active as alert (alert.id)}
				<li
					class="entry {alert.mode}"
					class:expanded={expanded[`alert-${alert.id}`]}
					onclick={(event) => toggleExpanded(event, `alert-${alert.id}`)}
				>
					<div class="head">
						<div
							class="head-info"
							title={headTitle(alert)}
						>
							<span class="mode">{labelOf(alert.mode)}</span>
							<span class="time">{formatTime(alert.createdAt)}</span>
							{#if alert.source}<span class="source">{alert.source}</span>{/if}
							{#if alert.domain}<span class="domain">{alert.domain}</span>{/if}
							{#if alert.code !== undefined}<span class="code">#{alert.code}</span>{/if}
						</div>
						<span class="kind">Alerta activa</span>
					</div>
					<p class="message" title={alert.message} use:animateMessage={expanded[`alert-${alert.id}`]}>
						{alert.message}
					</p>
				</li>
			{/each}
		</ul> 
	</section>
{/if}

<div class="toolbar">
	<input type="search" placeholder="Buscar por origen, dominio o mensaje…" bind:value={search} />
	<select bind:value={mode}>
		<option value="all">Todos</option>
		<option value="error">Errores</option>
		<option value="warn">Avisos</option>
		<option value="info">Info</option>
	</select>
</div>

{#if logs.error}
	<p class="error">{logs.error}</p>
{/if}

{#if filtered.length === 0}
	<p class="empty">
		{logs.loading ? 'Cargando logs…' : 'No hay logs que coincidan con el filtro.'}
	</p>
{:else}
	<ul class="list">
		{#each filtered as log (log.id)}
			<li
				class="entry log-entry {log.mode}"
				class:unread={!log.read}
				class:expanded={expanded[`log-${log.id}`]}
				style:border-left-color={log.read ? '#1e293b' : undefined}
				onclick={(event) => toggleExpanded(event, `log-${log.id}`)}
			>
				<div class="head">
					<div
						class="head-info"
						title={headTitle(log)}
					>
						<span class="mode">{labelOf(log.mode)}</span>
						<span class="time">{formatTime(log.createdAt)}</span>
						{#if log.source}<span class="source">{log.source}</span>{/if}
						{#if log.domain}<span class="domain">{log.domain}</span>{/if}
						{#if log.code !== undefined}<span class="code">#{log.code}</span>{/if}
					</div>
					{#if log.read}
						<div class="menu-wrap">
							<button
								type="button"
								class="icon-btn"
								aria-label="Más acciones"
								title="Más acciones"
								aria-haspopup="menu"
								aria-expanded={openMenu === log.id}
								onclick={(event) => toggleMenu(event, log.id)}
							>
								<Icon icon={dotsIcon} width="18" height="18" aria-hidden="true" />
							</button>
							{#if openMenu === log.id}
								<div class="menu" role="menu" onclick={(event) => event.stopPropagation()}>
									<button type="button" role="menuitem" onclick={() => markUnread(log.id)}>
										Marcar como no leído
									</button>
									<button
										type="button"
										role="menuitem"
										class="danger"
										onclick={() => removeLog(log.id)}
									>
										Eliminar
									</button>
								</div>
							{/if}
						</div>
					{:else}
						<button
							type="button"
							class="icon-btn read-toggle"
							aria-label="Marcar como leído"
							title="Marcar como leído"
							onclick={() => void logs.setRead(log.id, true)}
						>
							<Icon icon={readIcon} width="18" height="18" aria-hidden="true" />
						</button>
					{/if}
				</div>
				<p class="message" title={log.message} use:animateMessage={expanded[`log-${log.id}`]}>
					{log.message}
				</p>
			</li>
		{/each}
	</ul>
{/if}
</PageScroll>

<style>
	.alerts {
		margin-bottom: 1.25rem;
	}
	.alerts h2 {
		margin: 0 0 0.5rem;
		font-size: 0.85rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #f87171;
	}
	.kind {
		flex: 0 0 auto;
		white-space: nowrap;
		padding: 0.05rem 0.35rem;
		font-size: 0.7rem;
		font-weight: 700;
		color: #fecaca;
		background: rgb(248 113 113 / 15%);
		border: 1px solid rgb(248 113 113 / 35%);
		border-radius: 999px;
	}
	.entry.warn .kind {
		color: #fde68a;
		background: rgb(251 191 36 / 15%);
		border-color: rgb(251 191 36 / 35%);
	}
	.entry.info .kind {
		color: #bae6fd;
		background: rgb(56 189 248 / 15%);
		border-color: rgb(56 189 248 / 35%);
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: nowrap;
		margin-bottom: 1rem;
	}
	input,
	select,
	button {
		box-sizing: border-box;
		font: inherit;
		padding: 0.4rem 0.6rem;
		color: #e2e8f0;
		background: #16233d;
		border: 1px solid #334155;
		border-radius: 6px;
	}
	input {
		flex: 1 1 auto;
		min-width: 0;
		width: 100%;
	}
	select {
		flex: 0 0 auto;
		max-width: 45%;
	}
	@media (max-width: 360px) {
		.toolbar select {
			display: none;
		}
	}
	button {
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		border-color: #38bdf8;
	}
	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.list {
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin: 0;
		padding: 0;
	}
	.entry {
		background: #111c33;
		border: 1px solid #1e293b;
		border-left-width: 3px;
		border-radius: 8px;
		padding: 0.6rem 0.8rem;
		cursor: pointer;
	}
	.alerts .entry.error,
	.log-entry.unread.error {
		border-left-color: #f87171;
	}
	.alerts .entry.warn,
	.log-entry.unread.warn {
		border-left-color: #fbbf24;
	}
	.alerts .entry.info,
	.log-entry.unread.info {
		border-left-color: #38bdf8;
	}
	.entry.unread {
		background: #16233d;
	}
	.head-info {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
	}
	.head-info span {
		margin-right: 0.5rem;
	}
	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		width: 1.85rem;
		height: 1.85rem;
		padding: 0;
		color: #94a3b8;
		background: transparent;
		border-color: #334155;
	}
	.read-toggle {
		margin-left: auto;
	}
	.icon-btn:hover:not(:disabled) {
		color: #e2e8f0;
		border-color: #38bdf8;
	}
	.menu-wrap {
		position: relative;
		display: flex;
		flex: 0 0 auto;
		margin-left: auto;
	}
	.menu {
		position: absolute;
		top: calc(100% + 0.3rem);
		right: 0;
		z-index: 10;
		display: flex;
		flex-direction: column;
		min-width: 11rem;
		padding: 0.25rem;
		background: #16233d;
		border: 1px solid #334155;
		border-radius: 8px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
	}
	.menu button {
		width: 100%;
		padding: 0.4rem 0.6rem;
		font-size: 0.8rem;
		text-align: left;
		color: #cbd5e1;
		background: transparent;
		border: 0;
		border-radius: 5px;
	}
	.menu button:hover:not(:disabled) {
		color: #e2e8f0;
		background: #1b2a49;
	}
	.menu button.danger {
		color: #f87171;
	}
	.menu button.danger:hover:not(:disabled) {
		color: #fca5a5;
		background: rgb(248 113 113 / 12%);
	}
	.head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: nowrap;
		font-size: 0.8rem;
	}
	.mode {
		font-weight: 700;
	}
	.entry.error .mode {
		color: #f87171;
	}
	.entry.warn .mode {
		color: #fbbf24;
	}
	.entry.info .mode {
		color: #38bdf8;
	}
	.time {
		color: #64748b;
	}
	.source {
		color: #cbd5e1;
		font-weight: 600;
	}
	.domain,
	.code {
		color: #94a3b8;
	}
	.code {
		font-family: ui-monospace, monospace;
	}
	.message {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 1;
		line-clamp: 1;
		height: 1.4em;
		margin: 0.3rem 0 0;
		overflow: hidden;
		overflow-wrap: anywhere;
		color: #e2e8f0;
		font-size: 0.9rem;
		line-height: 1.4;
		transition: height 220ms ease;
		white-space: pre-wrap;
	}
	p.error {
		color: #f87171;
	}
	.empty {
		color: #94a3b8;
		padding: 2rem 0;
		text-align: center;
	}
</style>
