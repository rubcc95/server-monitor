<script lang="ts">
	import Icon from '@iconify/svelte';
	import closeIcon from '@iconify-icons/mdi/close';
	import maximizeIcon from '@iconify-icons/mdi/window-maximize';
	import restoreIcon from '@iconify-icons/mdi/window-restore';
	import minimizeIcon from '@iconify-icons/mdi/window-minimize';
	import { fullWindowControls } from './platform';
	import { updater } from './updater.svelte';
	import { appWindow } from './window.svelte';
</script>

<!--
	Controles de la ventana nativa. En web no se pinta nada: la barra del
	navegador ya los tiene. En Linux, como es habitual, solo se ofrece cerrar.
-->
{#if appWindow.desktop}
	<div class="win-controls" role="group" aria-label="Controles de ventana">
		{#if updater.state.status === 'downloading'}
			<div
				class="update-progress"
				title={`Descargando actualización ${updater.state.version} (${updater.percent}%)`}
				aria-live="polite"
			>
				<span class="update-label">{updater.state.version}</span>
				<span class="update-track">
					<span class="update-fill" style:width={`${updater.percent}%`}></span>
				</span>
				<span class="update-pct">{updater.percent}%</span>
			</div>
		{:else if updater.state.status === 'ready'}
			<button
				type="button"
				class="update-btn"
				disabled={updater.installing}
				title={`Instalar ${updater.state.version} y reiniciar`}
				onclick={() => void updater.install()}
			>
				{updater.installing ? 'Actualizando…' : `Actualizar ${updater.state.version}`}
			</button>
		{/if}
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
	.win-btn:focus-visible,
	.update-btn:focus-visible {
		outline: 2px solid #38bdf8;
		outline-offset: -2px;
	}
	.update-progress {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		height: 1.7rem;
		margin-right: 0.35rem;
		padding: 0 0.6rem;
		color: #cbd5e1;
		font-size: 0.72rem;
		background: #16233d;
		border: 1px solid #334155;
		border-radius: 6px;
		font-variant-numeric: tabular-nums;
	}
	.update-label {
		color: #bae6fd;
		font-weight: 600;
		white-space: nowrap;
	}
	.update-track {
		position: relative;
		width: 4.5rem;
		height: 4px;
		overflow: hidden;
		background: #0f172a;
		border-radius: 999px;
	}
	.update-fill {
		position: absolute;
		inset: 0 auto 0 0;
		background: #38bdf8;
		border-radius: 999px;
		transition: width 0.15s ease;
	}
	.update-pct {
		min-width: 2.1rem;
		text-align: right;
		color: #94a3b8;
	}
	.update-btn {
		height: 1.7rem;
		margin-right: 0.35rem;
		padding: 0 0.65rem;
		color: #082f49;
		font-size: 0.72rem;
		font-weight: 700;
		white-space: nowrap;
		background: #38bdf8;
		border: 0;
		border-radius: 6px;
		cursor: pointer;
		transition: filter 0.12s ease;
	}
	.update-btn:hover:not(:disabled) {
		filter: brightness(1.08);
	}
	.update-btn:disabled {
		opacity: 0.7;
		cursor: default;
	}
	@media (max-width: 640px) {
		.win-btn {
			width: 2.75rem;
			height: 2.25rem;
		}
	}
</style>
