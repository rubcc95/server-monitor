<script lang="ts">
	import { onMount } from 'svelte';
	import PageColumn from '../../../lib/PageColumn.svelte';
	import PageHeader from '../../../lib/PageHeader.svelte';
	import PageScroll from '../../../lib/PageScroll.svelte';
	import { alerts } from '../../../lib/alerts.svelte';
	import { logs } from '../../../lib/logs.svelte';
	import { monitor } from '../../../lib/monitor.svelte';
	import ServerForm from '../ServerForm.svelte';
	import alertIcon from '@iconify-icons/mdi/alert-outline';

	const defaults = $derived(monitor.settings);

	onMount(() => {
		if (!defaults) void monitor.load();
	});
</script>

<PageHeader
	title="Añadir servidor"
	back="/settings"
	nav={[
		{ href: '/alerts', label: 'Alertas', icon: alertIcon, badge: logs.unread + alerts.active.length }
	]}
/>

<PageScroll>
	<PageColumn>
		{#if defaults}
			<ServerForm {defaults} />
		{:else if monitor.error}
			<p class="error" role="alert">{monitor.error}</p>
		{:else}
			<p class="muted">Cargando configuración…</p>
		{/if}
	</PageColumn>
</PageScroll>

<style>
	.muted {
		margin: 0;
		color: #94a3b8;
		font-size: 0.9rem;
	}
	.error {
		margin: 0;
		color: #f87171;
		font-size: 0.9rem;
	}
</style>
