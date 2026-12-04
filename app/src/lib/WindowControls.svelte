<script lang="ts">
	import Icon from '@iconify/svelte';
	import closeIcon from '@iconify-icons/mdi/close';
	import maximizeIcon from '@iconify-icons/mdi/window-maximize';
	import restoreIcon from '@iconify-icons/mdi/window-restore';
	import minimizeIcon from '@iconify-icons/mdi/window-minimize';
	import { fullWindowControls } from './platform';
	import { appWindow } from './window.svelte';
</script>

<!--
	Controles de la ventana nativa. En web no se pinta nada: la barra del
	navegador ya los tiene. En Linux, como es habitual, solo se ofrece cerrar.
-->
{#if appWindow.desktop}
	<div class="win-controls" role="group" aria-label="Controles de ventana">
		{#if fullWindowControls}
			<button
				type="button"
				class="win-btn"
				aria-label="Minimizar"
				title="Minimizar"
				onclick={() => void appWindow.minimize()}
			>
				<Icon icon={minimizeIcon} width="16" height="16" aria-hidden="true" />
			</button>
			<button
				type="button"
				class="win-btn"
				aria-label={appWindow.maximized ? 'Restaurar' : 'Maximizar'}
				title={appWindow.maximized ? 'Restaurar' : 'Maximizar'}
				onclick={() => void appWindow.toggleMaximize()}
			>
				<Icon
					icon={appWindow.maximized ? restoreIcon : maximizeIcon}
					width="16"
					height="16"
					aria-hidden="true"
				/>
			</button>
		{/if}
		<button
			type="button"
			class="win-btn close"
			aria-label="Cerrar"
			title="Cerrar"
			onclick={() => void appWindow.close()}
		>
			<Icon icon={closeIcon} width="16" height="16" aria-hidden="true" />
		</button>
	</div>
{/if}

<style>
	.win-controls {
		display: flex;
		flex: 0 0 auto;
		align-items: center;
		gap: 2px;
		box-sizing: border-box;
		user-select: none;
	}
	.win-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		box-sizing: border-box;
		width: 2.5rem;
		height: 2rem;
		padding: 0;
		color: #94a3b8;
		background: transparent;
		border: 0;
		border-radius: 6px;
		cursor: pointer;
		transition:
			color 0.12s ease,
			background-color 0.12s ease;
	}
	.win-btn:hover {
		color: #e2e8f0;
		background: #1b2a49;
	}
	.win-btn.close:hover {
		color: #fff;
		background: #e81123;
	}
	.win-btn:focus-visible {
		outline: 2px solid #38bdf8;
		outline-offset: -2px;
	}
	@media (max-width: 640px) {
		.win-btn {
			width: 2.75rem;
			height: 2.25rem;
		}
	}
</style>
