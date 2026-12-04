<script lang="ts">
	import Card from '../../lib/Card.svelte';
	import IconButton from '../../lib/IconButton.svelte';
	import editIcon from '@iconify-icons/mdi/pencil-outline';
	import deleteIcon from '@iconify-icons/mdi/delete-outline';
	import type { Server, ServerKind } from '../../lib/types';

	let {
		server,
		editHref,
		ondelete
	}: {
		server: Server;
		editHref: string;
		ondelete: () => void;
	} = $props();

	function kindLabel(kind: ServerKind): string {
		return kind === 'daemon' ? 'Daemon' : 'Plesk';
	}

	function seenLabel(value: number | null): string {
		if (!value) return 'Visto nunca';
		const date = new Date(value).toLocaleString([], {
			day: '2-digit',
			month: '2-digit',
			hour: '2-digit',
			minute: '2-digit'
		});
		return `Visto ${date}`;
	}
</script>

<Card title={server.name} label={`Servidor ${server.name}`}>
	{#snippet buttons()}
		<div class="actions">
			<IconButton icon={editIcon} label={`Editar ${server.name}`} href={editHref} />
			<IconButton icon={deleteIcon} label={`Eliminar ${server.name}`} onclick={ondelete} />
		</div>
	{/snippet}

	<div class="summary">
		<span class="kind">{kindLabel(server.kind)}</span>
		<span class="url">{server.baseUrl}</span>
	</div>

	<div class="details">
		<span>Cada {server.intervalSec} s</span>
		<span class="sep" aria-hidden="true">·</span>
		<span>Latido cada {server.heartbeatSec} s</span>
		<span class="sep" aria-hidden="true">·</span>
		{#if server.kind === 'daemon'}
			<span>{seenLabel(server.lastSeenAt)}</span>
		{:else}
			<span>Suscripción {server.monitorDomainId}</span>
		{/if}
	</div>
</Card>

<style>
	.actions {
		display: flex;
		gap: 0.35rem;
	}
	.summary {
		display: flex;
		align-items: baseline;
		gap: 0.55rem;
		min-width: 0;
		flex-wrap: wrap;
	}
	.kind {
		flex: 0 0 auto;
		padding: 0.05rem 0.4rem;
		color: #bae6fd;
		font-size: 0.7rem;
		font-weight: 700;
		line-height: 1.5;
		background: rgb(56 189 248 / 12%);
		border: 1px solid rgb(56 189 248 / 30%);
		border-radius: 999px;
	}
	.url {
		min-width: 0;
		color: #cbd5e1;
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}
	.details {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
		color: #64748b;
		font-size: 0.8rem;
	}
	.sep {
		color: #334155;
	}
</style>
