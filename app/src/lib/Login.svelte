<script lang="ts">
	import Button from './Button.svelte';
	import Card from './Card.svelte';
	import Field from './Field.svelte';
	import Signup from './Signup.svelte';
	import { auth } from './auth.svelte';
	import { getStoredApiUrl, setApiUrl } from './config';
	import logo from './assets/favicon.svg';

	let mode = $state<'login' | 'signup'>('login');
	let notice = $state<string | null>(null);
	/** Solo escritorio y Android: en web la URL se fija al compilar. */
	let server = $state(getStoredApiUrl() ?? '');
	let username = $state('');
	let password = $state('');
	let submitting = $state(false);
	let error = $state<string | null>(null);

	function onSignupSuccess(name: string): void {
		username = name;
		notice = 'Cuenta creada. Ya puedes iniciar sesión.';
		mode = 'login';
	}

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		error = null;
		submitting = true;
		try {
			if (!__WEB__) server = setApiUrl(server);
			await auth.login(username.trim(), password);
			password = '';
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			submitting = false;
		}
	}
</script>

{#if mode === 'signup'}
	<Signup onsuccess={onSignupSuccess} oncancel={() => (mode = 'login')} />
{:else}
<div class="login">
	<Card label="Iniciar sesión">
		{#snippet buttons()}
			<Button onclick={() => (mode = 'signup')}>Crear una cuenta</Button>
		{/snippet}
		<div class="logo">
			<img src={logo} alt="Server Monitor" width="64" height="64" />
		</div>		

		{#if notice}
			<p class="ok" role="status">{notice}</p>
		{/if}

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
					autocomplete="current-password"
					aria-label="Contraseña"
					required
				/>
			</Field>

			{#if error}
				<p class="error" role="alert">{error}</p>
			{/if}

			<div class="actions">
				<Button type="submit" disabled={submitting || auth.loading}>
					{submitting || auth.loading ? 'Entrando…' : 'Entrar'}
				</Button>
			</div>
		</form>
	</Card>
</div>
{/if}

<style>
	.login {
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
	.login :global(.card) {
		width: 100%;
		max-width: 22rem;
	}
	form {
		display: grid;
		gap: 0.8rem;
	}
	.hint {
		margin: 0;
		color: #94a3b8;
		font-size: 0.85rem;
		text-align: center;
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
	.ok {
		margin: 0;
		color: #22c55e;
		font-size: 0.85rem;
		text-align: center;
	}
	.error {
		margin: 0;
		color: #f87171;
		font-size: 0.85rem;
	}
	@media (max-width: 640px) {
		.login {
			position: relative;
			/* Deja sitio al boton que se saca de la card y se coloca arriba. */
			padding-top: calc(3.75rem + env(safe-area-inset-top, 0px));
		}
		.login :global(.card .card-head) {
			position: absolute;
			top: calc(0.5rem + env(safe-area-inset-top, 0px));
			right: calc(0.5rem + env(safe-area-inset-right, 0px));
			z-index: 1;
			min-height: 0;
		}
		.login :global(.card .card-actions) {
			margin-left: 0;
		}
	}
</style>
