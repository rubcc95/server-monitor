<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		label,
		buttons,
		children
	}: {
		/** Titulo de la card; si se omite no se pinta la cabecera. */
		title?: string;
		/** Nombre accesible del contenedor. */
		label?: string;
		/** Controles a la derecha del titulo. */
		buttons?: Snippet;
		children: Snippet;
	} = $props();
</script>

<section class="card" aria-label={label}>
	{#if title || buttons}
		<div class="card-head">
			{#if title}<h2 class="card-title">{title}</h2>{/if}
			{#if buttons}<div class="card-actions">{@render buttons()}</div>{/if}
		</div>
	{/if}
	{@render children()}
</section>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		min-width: 0;
		background: #111c33;
		border: 1px solid #1e293b;
		border-radius: 12px;
		padding: 0.9rem 1rem;
	}
	.card-title {
		margin: 0;
		min-width: 0;
		overflow: hidden;
		font-size: 0.72rem;
		font-weight: 600;
		color: #94a3b8;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		/* Reserva el alto de un control (padding + borde incluidos) para que
		   las cabeceras con botones y sin ellos midan lo mismo. */
		min-height: 1.75rem;
	}
	.card-actions {
		display: flex;
		align-items: center;
		flex: 0 0 auto;
		/* Sin titulo, los botones siguen quedando arriba a la derecha. */
		margin-left: auto;
	}
	@media (max-width: 640px) {
		.card {
			border: none;
			border-radius: 0;
			padding-inline: 0;
			background: none;
		}
	}
</style>
