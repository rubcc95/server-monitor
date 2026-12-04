<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { monitor } from '../../../../lib/monitor.svelte';
	import PageColumn from '../../../../lib/PageColumn.svelte';
	import PageHeader from '../../../../lib/PageHeader.svelte';
	import PageScroll from '../../../../lib/PageScroll.svelte';
	import { alerts } from '../../../../lib/alerts.svelte';
	import { logs } from '../../../../lib/logs.svelte';
	import Card from '../../../../lib/Card.svelte';
	import Button from '../../../../lib/Button.svelte';
	import ServerForm from '../../ServerForm.svelte';
	import alertIcon from '@iconify-icons/mdi/alert-outline';

	const id = $derived(Number(page.params.id));
	const server = $derived(monitor.servers.find((item) => item.id === id) ?? null);

	onMount(() => {
		if (monitor.servers.length === 0) void monitor.load();
	});
</script>

<PageHeader
	title={server ? `Editar ${server.name}` : 'Editar servidor'}
	back="/settings"
	nav={[
		{ href: '/alerts', label: 'Alertas', icon: alertIcon, badge: logs.unread + alerts.active.length }
	]}
/>

<PageScroll>
	<PageColumn>
		{#if server}
			<ServerForm {server} />
		{:else if monitor.loading}
			<p class="muted">Cargando servidor…</p>
		{:else}
			<Card label="Servidor no encontrado">
				<p class="muted">
					{monitor.error ?? 'No se ha encontrado el servidor seleccionado.'}
				</p>
				<div>
					<Button href="/settings">Volver a Ajustes</Button>
				</div>
			</Card>
		{/if}
	</PageColumn>
</PageScroll>

<style>
	.muted {
		margin: 0;
		color: #94a3b8;
		font-size: 0.9rem;
	}
</style>
