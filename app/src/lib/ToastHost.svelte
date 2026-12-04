<script lang="ts">
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { fade, fly } from 'svelte/transition';
	import { toasts } from './toasts.svelte';
</script>

<!--
	`animate:flip` exige que el elemento sea hijo inmediato del `{#each}` con
	clave. Por eso hay un solo elemento por iteracion y no un `{#if}` que
	envuelva dos variantes distintas.
-->
{#if !toasts.muted}
	<div class="toasts" aria-live="polite">
		{#each toasts.items as toast (toast.id)}
			<button
				type="button"
				class="toast {toast.mode}"
				class:alert={toast.kind === 'alert'}
				style:border-left-color={toast.color}
				aria-disabled={toast.kind === 'alert' ? 'true' : undefined}
				tabindex={toast.kind === 'alert' ? -1 : undefined}
				title={toast.kind === 'alert'
					? 'Alerta activa: se cerrara cuando el servidor la desactive'
					: 'Pulsa para cerrar el aviso'}
				onclick={() => {
					if (toast.kind === 'log') toasts.remove(toast.id);
				}}
				in:fly={{ y: 32, duration: 220, easing: cubicOut }}
				out:fade={{ duration: 180 }}
				animate:flip={{ duration: 220, easing: cubicOut }}
			>
				<span class="title" style:color={toast.color}>
					{toast.kind === 'alert'
						? 'Alerta'
						: toast.mode === 'error'
							? 'Error'
							: toast.mode === 'warn'
								? 'Aviso'
								: 'Info'} · {toast.title}
				</span>
				<span class="body" title={toast.body}>{toast.body}</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	.toasts {
		position: fixed;
		right: max(1rem, env(safe-area-inset-right, 0px));
		bottom: max(1rem, env(safe-area-inset-bottom, 0px));
		z-index: 50;
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 0.5rem;
		max-width: min(22rem, calc(100vw - 2rem));
	}
	.toast {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.2rem;
		min-width: 0;
		max-width: 100%;
		padding: 0.6rem 0.8rem;
		text-align: left;
		overflow: hidden;
		color: #e2e8f0;
		background: #111c33;
		border: 1px solid #334155;
		border-left-width: 3px;
		border-radius: 8px;
		box-shadow: 0 10px 25px rgb(0 0 0 / 35%);
		cursor: pointer;
	}
	.toast.alert {
		cursor: default;
		box-shadow:
			0 10px 25px rgb(0 0 0 / 35%),
			0 0 0 1px rgb(248 113 113 / 25%);
	}
	.toast.error {
		border-left-color: #f87171;
	}
	.toast.warn {
		border-left-color: #fbbf24;
	}
	.toast.info {
		border-left-color: #38bdf8;
	}
	.title {
		max-width: 100%;
		overflow: hidden;
		font-size: 0.8rem;
		font-weight: 700;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.body {
		width: 100%;
		max-width: 100%;
		overflow: hidden;
		font-size: 0.8rem;
		color: #cbd5e1;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
