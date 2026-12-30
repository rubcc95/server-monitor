<script lang="ts">
	import { goto } from '$app/navigation';
	import Card from '../../lib/Card.svelte';
	import Field from '../../lib/Field.svelte';
	import Button from '../../lib/Button.svelte';
	import ThresholdRow from './ThresholdRow.svelte';
	import { monitor } from '../../lib/monitor.svelte';
	import { validateThresholds, type Thresholds } from '../../lib/thresholds';
	import type {
		AppSettings,
		Server,
		ServerCreateRequest,
		ServerKind,
		ServerSettings
	} from '../../lib/types';

	type FormState = ServerSettings & {
		login: string;
		password: string;
	};

	let { server, defaults }: { server?: Server; defaults?: AppSettings } = $props();

	function emptyForm(values: AppSettings): FormState {
		return {
			kind: 'plesk',
			name: '',
			baseUrl: 'https://',
			winUser: '',
			intervalSec: values.intervalSec,
			heartbeatSec: values.heartbeatSec,
			warnAfterMisses: values.warnAfterMisses ?? 2,
			errorAfterMisses: values.errorAfterMisses ?? 3,
			cpuWarn: values.cpuWarn,
			cpuCrit: values.cpuCrit,
			memWarn: values.memWarn,
			memCrit: values.memCrit,
			diskWarn: values.diskWarn,
			diskCrit: values.diskCrit,
			loadWarn: values.loadWarn,
			loadCrit: values.loadCrit,
			login: '',
			password: ''
		};
	}

	function formOf(current?: Server, values?: AppSettings): FormState {
		if (!current) {
			if (!values) throw new Error('Falta la configuracion por defecto del servidor');
			return emptyForm(values);
		}

		return {
			kind: current.kind,
			name: current.name,
			baseUrl: current.baseUrl,
			winUser: current.winUser,
			intervalSec: current.intervalSec,
			heartbeatSec: current.heartbeatSec,
			warnAfterMisses: current.warnAfterMisses ?? 2,
			errorAfterMisses: current.errorAfterMisses ?? 3,
			cpuWarn: current.cpuWarn,
			cpuCrit: current.cpuCrit,
			memWarn: current.memWarn,
			memCrit: current.memCrit,
			diskWarn: current.diskWarn,
			diskCrit: current.diskCrit,
			loadWarn: current.loadWarn,
			loadCrit: current.loadCrit,
			login: '',
			password: ''
		};
	}

	function settingsOf(form: FormState): ServerSettings {
		return {
			kind: form.kind,
			name: form.name.trim(),
			baseUrl: form.baseUrl.trim(),
			winUser: form.winUser.trim(),
			intervalSec: form.intervalSec,
			heartbeatSec: form.heartbeatSec,
			warnAfterMisses: form.warnAfterMisses,
			errorAfterMisses: form.errorAfterMisses,
			cpuWarn: form.cpuWarn,
			cpuCrit: form.cpuCrit,
			memWarn: form.memWarn,
			memCrit: form.memCrit,
			diskWarn: form.diskWarn,
			diskCrit: form.diskCrit,
			loadWarn: form.loadWarn,
			loadCrit: form.loadCrit
		};
	}

	function kindLabel(kind: ServerKind): string {
		return kind === 'daemon' ? 'Daemon' : 'Plesk';
	}

	let form = $state<FormState>(formOf(server, defaults));
	let saving = $state(false);
	let error = $state<string | null>(null);

	const formThresholds: Thresholds = $derived({
		cpu: { warn: form.cpuWarn, crit: form.cpuCrit },
		mem: { warn: form.memWarn, crit: form.memCrit },
		disk: { warn: form.diskWarn, crit: form.diskCrit },
		load: { warn: form.loadWarn, crit: form.loadCrit }
	});

	async function save(): Promise<void> {
		if (saving) return;
		saving = true;
		error = null;

		try {
			const invalidThresholds = validateThresholds(formThresholds);
			if (invalidThresholds) {
				error = invalidThresholds;
				return;
			}
			if (
				!Number.isFinite(form.intervalSec) ||
				form.intervalSec < 36 ||
				form.intervalSec > 300
			) {
				error = 'El intervalo debe estar entre 36 y 300 segundos';
				return;
			}
			if (
				!Number.isFinite(form.heartbeatSec) ||
				form.heartbeatSec < 5 ||
				form.heartbeatSec > 3600
			) {
				error = 'El latido debe estar entre 5 y 3600 segundos';
				return;
			}
			if (
				!Number.isInteger(form.warnAfterMisses) ||
				form.warnAfterMisses < 1 ||
				form.warnAfterMisses > 100
			) {
				error = 'Los fallos para aviso deben estar entre 1 y 100';
				return;
			}
			if (
				!Number.isInteger(form.errorAfterMisses) ||
				form.errorAfterMisses < 2 ||
				form.errorAfterMisses > 100
			) {
				error = 'Los fallos para caída deben estar entre 2 y 100';
				return;
			}
			if (form.warnAfterMisses >= form.errorAfterMisses) {
				error = 'Los fallos para aviso deben ser menores que los de caída';
				return;
			}
			if (!form.name.trim() || !form.baseUrl.trim()) {
				error = 'Indica nombre y URL/host';
				return;
			}

			const settings = settingsOf(form);
			const request: ServerCreateRequest = {
				...settings,
				...(form.kind === 'plesk' && form.login.trim()
					? { login: form.login.trim(), password: form.password }
					: {})
			};

			if (server) {
				await monitor.updateServer(server.id, request);
			} else {
				if (form.kind !== 'plesk') {
					error = 'Los servidores Daemon se registran solos desde el agente.';
					return;
				}
				if (!form.login.trim() || !form.password) {
					error = 'Indica usuario y contraseña de Plesk';
					return;
				}
				await monitor.addServer(request);
			}

			await goto('/settings');
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			saving = false;
		}
	}
</script>

<form
	onsubmit={(event) => {
		event.preventDefault();
		void save();
	}}
>
	<Card title="Datos del servidor">
		<div class="fields">
			{#if server}
				<Field label="Tipo">
					<input value={kindLabel(form.kind)} disabled />
				</Field>
			{/if}
			<div class="wide">
				<Field label="Nombre">
					<input bind:value={form.name} required autocomplete="off" />
				</Field>
			</div>
			<div class="wide">
				<Field label={form.kind === 'daemon' ? 'Host o IP' : 'URL de Plesk'}>
					<input
						bind:value={form.baseUrl}
						disabled={form.kind === 'daemon'}
						required
						autocomplete="url"
					/>
				</Field>
			</div>
			<Field label="Intervalo de sondeo (s)">
				<input type="number" min="36" max="300" step="1" bind:value={form.intervalSec} required />
			</Field>
			<Field label="Latido (s)">
				<input
					type="number"
					min="5"
					max="3600"
					step="1"
					bind:value={form.heartbeatSec}
					required
				/>
			</Field>
			<Field label="Fallos para aviso">
				<input
					type="number"
					min="1"
					max="100"
					step="1"
					bind:value={form.warnAfterMisses}
					required
				/>
			</Field>
			<Field label="Fallos para caída">
				<input
					type="number"
					min="2"
					max="100"
					step="1"
					bind:value={form.errorAfterMisses}
					required
				/>
			</Field>
		</div>

		{#if form.kind === 'daemon'}
			<p class="hint">
				Los servidores Daemon se registran automáticamente con el agente. Aquí solo puedes
				editar su nombre, umbrales, intervalo y latido.
			</p>
		{/if}
	</Card>

	{#if form.kind === 'plesk'}
		<Card title="Acceso Plesk">
			<p class="hint">
				La API key de Plesk la crea y revoca el servidor central. No se guarda en esta app.
			</p>
			<div class="fields">
				<Field label="Usuario de Plesk (administrador)">
					<input bind:value={form.login} autocomplete="username" required={!server} />
				</Field>
				<Field label="Contraseña">
					<input
						bind:value={form.password}
						type="password"
						autocomplete="current-password"
						required={!server}
					/>
				</Field>
			</div>
			{#if server}
				<p class="hint">
					Déjalos vacíos para conservar la API key actual. Si los rellenas, el servidor crea
					una key nueva y revoca la anterior.
				</p>
			{/if}
		</Card>
	{/if}

	<Card title="Umbrales">
		<div class="thresholds">
			<ThresholdRow name="CPU" bind:warn={form.cpuWarn} bind:crit={form.cpuCrit} />
			<ThresholdRow name="RAM" bind:warn={form.memWarn} bind:crit={form.memCrit} />
			<ThresholdRow name="Disco" bind:warn={form.diskWarn} bind:crit={form.diskCrit} />
			{#if form.kind !== 'daemon'}
				<ThresholdRow
					name="Carga / núcleo"
					bind:warn={form.loadWarn}
					bind:crit={form.loadCrit}
					max={100}
					step={0.1}
				/>
			{/if}
		</div>
	</Card>

	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}

	<div class="form-actions">
		<Button type="submit" variant="primary" disabled={saving} fullWidth>
			{saving ? 'Guardando…' : 'Guardar'}
		</Button>
		<Button href="/settings" fullWidth>Cancelar</Button>
	</div>
</form>

<style>
	form {
		display: grid;
		gap: 0.9rem;
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.8rem;
	}
	.wide {
		grid-column: 1 / -1;
	}
	.thresholds {
		display: grid;
		gap: 0.8rem;
	}
	.hint {
		margin: 0;
		color: #94a3b8;
		font-size: 0.82rem;
		line-height: 1.45;
	}
	.error {
		margin: 0;
		color: #f87171;
		font-size: 0.85rem;
	}
	.form-actions {
		display: flex;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	@media (max-width: 640px) {
		.fields {
			grid-template-columns: minmax(0, 1fr);
		}
		.form-actions {
			flex-direction: column-reverse;
		}
	}
</style>
