<script lang="ts">
	import { api } from '$storage';
	import Button from '../../lib/Button.svelte';
	import Card from '../../lib/Card.svelte';
	import Field from '../../lib/Field.svelte';

	let password = $state('');
	let confirmation = $state('');
	let submitting = $state(false);
	let error = $state<string | null>(null);
	let status = $state<string | null>(null);

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		error = null;
		status = null;

		if (!password.trim()) {
			error = 'La contraseña no puede estar en blanco';
			return;
		}
		if (!confirmation.trim()) {
			error = 'La confirmación de contraseña no puede estar en blanco';
			return;
		}
		if (password !== confirmation) {
			error = 'Las contraseñas no coinciden';
			return;
		}

		submitting = true;
		try {
			await api.changePassword({ password });
			password = '';
			confirmation = '';
			status = 'Contraseña actualizada. Se han cerrado las demás sesiones.';
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			submitting = false;
		}
	}
</script>

<Card title="Cambiar contraseña" label="Cambiar contraseña">
	<form onsubmit={(event) => void submit(event)}>
		<Field>
			<input
				bind:value={password}
				placeholder="Contraseña"
				type="password"
				autocomplete="new-password"
				aria-label="Contraseña"
				required
			/>
		</Field>
		<Field>
			<input
				bind:value={confirmation}
				placeholder="Confirmar contraseña"
				type="password"
				autocomplete="new-password"
				aria-label="Confirmar contraseña"
				required
			/>
		</Field>

		{#if error}
			<p class="error" role="alert">{error}</p>
		{/if}
		{#if status}
			<p class="ok" role="status">{status}</p>
		{/if}

		<div class="actions">
			<Button type="submit" variant="primary" disabled={submitting}>
				{submitting ? 'Guardando…' : 'Cambiar contraseña'}
			</Button>
		</div>
	</form>
</Card>

<style>
	form {
		display: grid;
		gap: 0.8rem;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		margin-top: 0.2rem;
	}
	.ok {
		margin: 0;
		color: #22c55e;
		font-size: 0.85rem;
	}
	.error {
		margin: 0;
		color: #f87171;
		font-size: 0.85rem;
	}
	@media (max-width: 640px) {
		.actions :global(.btn) {
			width: 100%;
		}
	}
</style>
