<script lang="ts">
	import Button from './Button.svelte';
	import Card from './Card.svelte';
	import Field from './Field.svelte';
	import { auth } from './auth.svelte';
	import { getStoredApiUrl, setApiUrl } from './config';
	import logo from './assets/favicon.svg';

	let {
		onsuccess,
		oncancel
	}: {
		onsuccess: (username: string) => void;
		oncancel: () => void;
	} = $props();

	/** Solo escritorio y Android: en web la URL se fija al compilar. */
	let server = $state(getStoredApiUrl() ?? '');
	let username = $state('');
	let password = $state('');
	let adminToken = $state('');
	let submitting = $state(false);
	let error = $state<string | null>(null);

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		error = null;
		submitting = true;
		try {
			if (!__WEB__) server = setApiUrl(server);
			const name = username.trim();
			await auth.signup(name, password, adminToken.trim());
			onsuccess(name);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			submitting = false;
		}
	}
</script>

<div class="signup">
	<Card label="Crear cuenta">
		{#snippet buttons()}
			<Button onclick={oncancel}>Volver a iniciar sesión</Button>
		{/snippet}
		<div class="logo">
			<img src={logo} alt="Server Monitor" width="64" height="64" />
		</div>		

		<form onsubmit={(event) => void submit(event)}>
			{#if !__WEB__}
				<Field>
					<input
						bind:value={server}
						placeholder="Servidor (https://…)"
						inputmode="url"
						autocomplete="url"
						autocapitalize="none"
						spellcheck="false"
						aria-label="URL del servidor"
						required
					/>
				</Field>
			{/if}
			<Field>
				<input
					bind:value={username}
					placeholder="Usuario"
					autocomplete="username"
					autocapitalize="none"
					aria-label="Usuario"
					required
				/>
			</Field>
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
					bind:value={adminToken}
					placeholder="Token de administración"
					type="password"
					autocomplete="off"
					aria-label="ADMIN_TOKEN"
					required
				/>
			</Field>			

			{#if error}
				<p class="error" role="alert">{error}</p>
			{/if}

			<div class="actions">
				<Button type="submit" disabled={submitting || auth.loading}>
					{submitting || auth.loading ? 'Creando…' : 'Crear cuenta'}
				</Button>
			</div>
		</form>
	</Card>
</div>

<style>
	.signup {
		display: flex;
		align-items: center;
		justify-content: center;
		flex: 1 1 auto;
		min-height: 0;
		padding:
			calc(1rem + env(safe-area-inset-top, 0px))
			calc(1rem + env(safe-area-inset-right, 0px))
			calc(1rem + env(safe-area-inset-bottom, 0px))
			calc(1rem + env(safe-area-inset-left, 0px));
		overflow-y: auto;
	}
	.signup :global(.card) {
		width: 100%;
		max-width: 22rem;
	}
	form {
		display: grid;
		gap: 0.8rem;
	}
	.hint,
	.note {
		margin: 0;
		color: #94a3b8;
		font-size: 0.85rem;
		text-align: center;
	}
	.note {
		color: #64748b;
		font-size: 0.78rem;
	}
	.logo {
		display: flex;
		justify-content: center;
	}
	.logo img {
		display: block;
		width: 4rem;
		height: 4rem;
	}
	.actions {
		display: flex;
		justify-content: center;
		margin-top: 0.2rem;
	}
	.error {
		margin: 0;
		color: #f87171;
		font-size: 0.85rem;
	}
	@media (max-width: 640px) {
		.signup {
			position: relative;
			/* Deja sitio al boton que se saca de la card y se coloca arriba. */
			padding-top: calc(3.75rem + env(safe-area-inset-top, 0px));
		}
		.signup :global(.card .card-head) {
			position: absolute;
			top: calc(0.5rem + env(safe-area-inset-top, 0px));
			right: calc(0.5rem + env(safe-area-inset-right, 0px));
			z-index: 1;
			min-height: 0;
		}
		.signup :global(.card .card-actions) {
			margin-left: 0;
		}
	}
</style>
