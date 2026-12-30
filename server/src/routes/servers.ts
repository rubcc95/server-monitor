import type { FastifyInstance } from 'fastify';
import type {
	AgentRegisterResult,
	AppSettings,
	ServerCreateResult,
	ServerKind,
	ServerPublic,
	ServerSettings
} from 'server-monitor-shared';
import { createApiKey, deleteApiKey, discoverMonitorDomain } from '../collectors/pleskApi.js';
import type { EventHub } from '../events.js';
import type { PleskHeartbeat } from '../pleskHeartbeat.js';
import type { Scheduler } from '../scheduler.js';
import type { ServerAlerts } from '../serverAlerts.js';
import type { ServerMonitor } from '../serverMonitor.js';
import { loadServerInfo, toPublic } from '../services/serverInfo.js';
import type { ServerRow, ServerWrite, Store } from '../store.js';
import type { ThresholdAlerts } from '../thresholdAlerts.js';

interface IdParams {
	id: string;
}

interface Deps {
	store: Store;
	scheduler: Scheduler;
	serverMonitor: ServerMonitor;
	serverAlerts: ServerAlerts;
	thresholdAlerts: ThresholdAlerts;
	pleskHeartbeat: PleskHeartbeat;
	events: EventHub;
}

const THRESHOLD_BASES = ['cpu', 'mem', 'disk', 'load'] as const;
const PERCENT_BASES = new Set(['cpu', 'mem', 'disk']);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isDuplicateEntry(error: unknown): boolean {
	return isRecord(error) && error.code === 'ER_DUP_ENTRY';
}

/** Nombre valido para un servidor registrado por un agente. */
function parseAgentName(body: unknown): string | null {
	if (!isRecord(body)) return null;
	const name = typeof body.name === 'string' ? body.name.trim() : '';
	if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(name)) return null;
	return name;
}

/** Valores por defecto de un servidor Daemon que se auto-registra. */
function agentSettings(name: string, defaults: AppSettings): ServerSettings {
	return {
		kind: 'daemon',
		name,
		baseUrl: name,
		winUser: '',
		intervalSec: defaults.intervalSec,
		heartbeatSec: defaults.heartbeatSec,
		warnAfterMisses: defaults.warnAfterMisses,
		errorAfterMisses: defaults.errorAfterMisses,
		cpuWarn: defaults.cpuWarn,
		cpuCrit: defaults.cpuCrit,
		memWarn: defaults.memWarn,
		memCrit: defaults.memCrit,
		diskWarn: defaults.diskWarn,
		diskCrit: defaults.diskCrit,
		loadWarn: defaults.loadWarn,
		loadCrit: defaults.loadCrit
	};
}

function parseId(params: IdParams): number | null {
	const id = Number(params.id);
	return Number.isInteger(id) && id > 0 ? id : null;
}

function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === 'https:' || url.protocol === 'http:';
	} catch {
		return false;
	}
}

/**
 * Valida el cuerpo y lo reduce a `ServerSettings`. Devuelve `null` si falta
 * cualquier campo o los umbrales no son coherentes (misma regla que la app:
 * `warn < crit`, no negativos y porcentajes <= 100).
 */
function parseSettings(body: unknown): ServerSettings | null {
	if (!isRecord(body)) return null;

	const kind = body.kind;
	if (kind !== 'plesk' && kind !== 'daemon') return null;

	const name = typeof body.name === 'string' ? body.name.trim() : '';
	const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
	if (!name || !baseUrl) return null;

	const winUser = typeof body.winUser === 'string' ? body.winUser.trim() : '';

	const intervalSec = body.intervalSec;
	if (
		typeof intervalSec !== 'number' ||
		!Number.isInteger(intervalSec) ||
		intervalSec < 36 ||
		intervalSec > 3600
	) {
		return null;
	}

	const heartbeatSec = body.heartbeatSec;
	if (
		typeof heartbeatSec !== 'number' ||
		!Number.isInteger(heartbeatSec) ||
		heartbeatSec < 5 ||
		heartbeatSec > 3600
	) {
		return null;
	}

	const warnAfterMisses = body.warnAfterMisses;
	const errorAfterMisses = body.errorAfterMisses;
	if (
		typeof warnAfterMisses !== 'number' ||
		!Number.isInteger(warnAfterMisses) ||
		warnAfterMisses < 1 ||
		warnAfterMisses > 100
	) {
		return null;
	}
	if (
		typeof errorAfterMisses !== 'number' ||
		!Number.isInteger(errorAfterMisses) ||
		errorAfterMisses < 2 ||
		errorAfterMisses > 100 ||
		warnAfterMisses >= errorAfterMisses
	) {
		return null;
	}

	const values: Record<string, number> = {};
	for (const base of THRESHOLD_BASES) {
		const warn = body[`${base}Warn`];
		const crit = body[`${base}Crit`];
		if (typeof warn !== 'number' || !Number.isFinite(warn) || warn < 0) return null;
		if (typeof crit !== 'number' || !Number.isFinite(crit) || crit < 0) return null;
		if (warn >= crit) return null;
		if (PERCENT_BASES.has(base) && (warn > 100 || crit > 100)) return null;
		values[`${base}Warn`] = warn;
		values[`${base}Crit`] = crit;
	}

	return {
		kind: kind as ServerKind,
		name,
		baseUrl,
		winUser,
		intervalSec,
		heartbeatSec,
		warnAfterMisses,
		errorAfterMisses,
		cpuWarn: values.cpuWarn!,
		cpuCrit: values.cpuCrit!,
		memWarn: values.memWarn!,
		memCrit: values.memCrit!,
		diskWarn: values.diskWarn!,
		diskCrit: values.diskCrit!,
		loadWarn: values.loadWarn!,
		loadCrit: values.loadCrit!
	};
}

function parseCredentials(body: unknown): { login: string; password: string } | null {
	if (!isRecord(body)) return null;
	const login = typeof body.login === 'string' ? body.login.trim() : '';
	const password = typeof body.password === 'string' ? body.password : '';
	return login && password ? { login, password } : null;
}

function writeOf(settings: ServerSettings, apiKey: string, monitorDomainId: number): ServerWrite {
	return {
		...settings,
		apiKey,
		monitorDomainId
	};
}

/**
 * Difunde el estado completo de un servidor. Es best-effort: un fallo al
 * componer el evento no debe tumbar el alta o la edicion ya guardada.
 */
async function publishServerChange(store: Store, events: EventHub, server: ServerRow): Promise<void> {
	try {
		const info = await loadServerInfo(store, server);
		events.publish({ event: 'server-change', info });
	} catch (error) {
		console.error(`[events] no se pudo publicar el cambio del servidor ${server.id}:`, error);
	}
}

export function registerServerRoutes(app: FastifyInstance, deps: Deps): void {
	const { store, scheduler, serverMonitor, serverAlerts, thresholdAlerts, pleskHeartbeat, events } =
		deps;

	/**
	 * Alta de servidor o auto-registro de agente Daemon.
	 *
	 * - Cuerpo `{ name }`: el agente Daemon se registra con el nombre que trae
	 *   de su entorno. Se crea si no existe y su sesion queda ligada al
	 *   servidor para `/api/agent/*`.
	 * - Cuerpo con `kind`: alta administrativa.
	 *   - Plesk: descubre la suscripcion y crea la API key.
	 *   - Daemon: crea el servidor; el agente se registra despues.
	 */
	app.post<{ Body: unknown }>(
		'/api/servers',
		async (request, reply): Promise<ServerCreateResult | AgentRegisterResult> => {
			const body = request.body;

			// Auto-registro de agente Daemon: cuerpo { name } y sin `kind`.
			// La sesion ya la valida el hook de autenticacion.
			if (isRecord(body) && body.kind === undefined && 'name' in body) {
				const name = parseAgentName(body);
				if (!name) {
					return reply.code(400).send({ error: 'Nombre de servidor invalido' });
				}

				let server = await store.getServerByName(name);
				let created = false;

				if (!server) {
					try {
						server = await store.insertServer({
							...agentSettings(name, await store.getSettings()),
							apiKey: '',
							monitorDomainId: 0
						});
						created = true;
					} catch (error) {
						if (!isDuplicateEntry(error)) throw error;
						// Otro registro gano la carrera; se reutiliza esa fila.
						server = await store.getServerByName(name);
					}
				}

				if (!server) {
					return reply.code(500).send({ error: 'No se pudo registrar el agente' });
				}
				if (server.kind !== 'daemon') {
					return reply
						.code(409)
						.send({ error: 'Ya existe un servidor con ese nombre y no es Daemon' });
				}

				// La sesion del agente queda ligada a su servidor: /api/agent/*
				// resuelve el servidor a partir del token, sin token propio.
				if (request.newSession) {
					await store.bindSession(request.newSession.hash, server.id);
				}
				await store.touchServer(server.id);

				const updated = await store.getServer(server.id);
				if (!updated) {
					return reply.code(500).send({ error: 'No se pudo leer el servidor registrado' });
				}
				await publishServerChange(store, events, updated);

				const result: AgentRegisterResult = {
					server: toPublic(updated),
					intervalSec: updated.intervalSec,
					heartbeatSec: updated.heartbeatSec
				};
				return reply.code(created ? 201 : 200).send(result);
			}

			const settings = parseSettings(body);
			if (!settings) {
				return reply.code(400).send({ error: 'Configuracion de servidor invalida' });
			}

			if (settings.kind === 'daemon') {
				try {
					const server = await store.insertServer({
						...settings,
						apiKey: '',
						monitorDomainId: 0
					});
					serverMonitor.schedule(server);
					await publishServerChange(store, events, server);
					const result: ServerCreateResult = { server: toPublic(server) };
					return reply.code(201).send(result);
				} catch (error) {
					if (isDuplicateEntry(error)) {
						return reply.code(409).send({ error: 'Ya existe un servidor con ese nombre' });
					}
					throw error;
				}
			}

		if (!isHttpUrl(settings.baseUrl)) {
			return reply.code(400).send({ error: 'La URL de Plesk no es valida' });
		}

		const credentials = parseCredentials(request.body);
		if (!credentials) {
			return reply.code(400).send({ error: 'Plesk requiere login y password para crear la API key' });
		}

		let monitorDomainId: number;
		let apiKey: string;
		try {
			monitorDomainId = await discoverMonitorDomain(
				settings.baseUrl,
				credentials.login,
				credentials.password
			);
			apiKey = await createApiKey(settings.baseUrl, credentials.login, credentials.password);
		} catch (error) {
			return reply.code(502).send({ error: errorMessage(error) });
		}

		try {
			const server = await store.insertServer({ ...settings, apiKey, monitorDomainId });
			await publishServerChange(store, events, server);
			scheduler.schedule(server);
			pleskHeartbeat.schedule(server);
			const result: ServerCreateResult = { server: toPublic(server) };
			return reply.code(201).send(result);
		} catch (error) {
			// No dejar huerfana la key si falla el guardado.
			await deleteApiKey(settings.baseUrl, apiKey).catch(() => { });
			if (isDuplicateEntry(error)) {
				return reply.code(409).send({ error: 'Ya existe un servidor con ese nombre' });
			}
			return reply.code(500).send({ error: errorMessage(error) });
		}
	});

	/**
	 * Edicion.
	 *
	 * - Plesk con `login` + `password`: vuelve a descubrir el dominio y crea
	 *   una key nueva; la anterior se revoca.
	 * - Plesk sin credenciales: solo se permiten cambios de configuracion; si
	 *   cambia `baseUrl`, se exigen credenciales.
	 * - Daemon: configuracion y umbrales.
	 */
	app.put<{ Params: IdParams; Body: unknown }>('/api/servers/:id', async (request, reply): Promise<ServerPublic> => {
		const id = parseId(request.params);
		if (id === null) return reply.code(400).send({ error: 'id invalido' });

		const current = await store.getServer(id);
		if (!current) return reply.code(404).send({ error: 'Servidor no encontrado' });

		const settings = parseSettings(request.body);
		if (!settings) return reply.code(400).send({ error: 'Configuracion de servidor invalida' });
		if (settings.kind !== current.kind) {
			return reply.code(400).send({ error: 'No se puede cambiar el tipo de un servidor existente' });
		}

		if (current.kind === 'daemon') {
			const updated = await store.updateServer(
				id,
				writeOf(settings, '', 0)
			);
			scheduler.unschedule(id);
			serverMonitor.schedule(updated);
			await publishServerChange(store, events, updated);
			return toPublic(updated);
		}

		if (!isHttpUrl(settings.baseUrl)) {
			return reply.code(400).send({ error: 'La URL de Plesk no es valida' });
		}

		const credentials = parseCredentials(request.body);
		let apiKey = current.apiKey;
		let monitorDomainId = current.monitorDomainId;
		let createdKey: string | null = null;

		if (credentials) {
			try {
				monitorDomainId = await discoverMonitorDomain(
					settings.baseUrl,
					credentials.login,
					credentials.password
				);
				createdKey = await createApiKey(settings.baseUrl, credentials.login, credentials.password);
				apiKey = createdKey;
			} catch (error) {
				return reply.code(502).send({ error: errorMessage(error) });
			}
		} else if (settings.baseUrl !== current.baseUrl) {
			return reply
				.code(400)
				.send({ error: 'Cambiar la URL de un servidor Plesk requiere login y password' });
		}

		try {
			const updated = await store.updateServer(
				id,
				writeOf(settings, apiKey, monitorDomainId)
			);
			if (createdKey) {
				await deleteApiKey(current.baseUrl, current.apiKey).catch(() => { });
			}
			await publishServerChange(store, events, updated);
			scheduler.schedule(updated);
			pleskHeartbeat.schedule(updated);
			return toPublic(updated);
		} catch (error) {
			if (createdKey) await deleteApiKey(settings.baseUrl, createdKey).catch(() => { });
			return reply.code(500).send({ error: errorMessage(error) });
		}
	});

	app.delete<{ Params: IdParams }>('/api/servers/:id', async (request, reply): Promise<void> => {
		const id = parseId(request.params);
		if (id === null) return reply.code(400).send({ error: 'id invalido' });

		const current = await store.getServer(id);
		if (!current) return reply.code(404).send({ error: 'Servidor no encontrado' });

		scheduler.unschedule(id);
		serverMonitor.unschedule(id);
		pleskHeartbeat.unschedule(id);
		await serverAlerts.sync(current, true);
		await thresholdAlerts.clearAll(current);
		if (current.kind === 'plesk') {
			await deleteApiKey(current.baseUrl, current.apiKey).catch(() => { });
		}
		await store.deleteServer(id);
		events.publish({ event: 'server-delete', serverId: id });
		return reply.code(204).send();
	});

	// /** Fuerza un sondeo inmediato. En Daemon se espera al agente (202). */
	// app.post<{ Params: IdParams }>('/api/servers/:id/refresh', async (request, reply) => {
	// 	const id = parseId(request.params);
	// 	if (id === null) return reply.code(400).send({ error: 'id invalido' });

	// 	const server = await store.getServer(id);
	// 	if (!server) return reply.code(404).send({ error: 'Servidor no encontrado' });
	// 	if (server.kind === 'daemon') return reply.code(202).send({ queued: true });

	// 	const snapshot = await scheduler.refresh(id);
	// 	if (!snapshot) return reply.code(500).send({ error: 'No se pudo recolectar el servidor' });
	// 	return snapshot;
	// });

	// /** Recolecta procesos ahora. Plesk responde con la lista; Daemon espera al agente. */
	// app.post<{ Params: IdParams }>('/api/servers/:id/processes/refresh', async (request, reply) => {
	// 	const id = parseId(request.params);
	// 	if (id === null) return reply.code(400).send({ error: 'id invalido' });

	// 	const server = await store.getServer(id);
	// 	if (!server) return reply.code(404).send({ error: 'Servidor no encontrado' });
	// 	if (server.kind === 'daemon') return reply.code(202).send({ queued: true });

	// 	try {
	// 		const processes = await collectProcesses(server);
	// 		const collectedAt = Date.now();
	// 		await store.upsertProcesses(id, collectedAt, processes);
	// 		const result: ProcessSnapshot = { collectedAt, processes };
	// 		return result;
	// 	} catch (error) {
	// 		return reply.code(502).send({ error: errorMessage(error) });
	// 	}
	// });

}
