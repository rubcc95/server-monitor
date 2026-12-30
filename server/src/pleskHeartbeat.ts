import type { EventHub } from './events.js';
import type { Scheduler } from './scheduler.js';
import type { ServerAlerts } from './serverAlerts.js';
import { loadServerInfo } from './services/serverInfo.js';
import type { ServerRow, Store } from './store.js';

/**
 * Latido de los servidores Plesk.
 *
 * El servidor central ya no espera al snapshot completo (cada `intervalSec`)
 * para saber si un Plesk sigue vivo: cada `heartbeatSec` hace una peticion
 * barata contra su API. Al llegar a `warnAfterMisses` fallos consecutivos da
 * un aviso y al llegar a `errorAfterMisses` escala la alerta a error.
 *
 * No se guarda ningun snapshot ni estado aparte: el exito renueva
 * `last_seen_at` y el fallo deja de renovarlo, que es justo lo que consulta
 * `agentHealth`. Las alertas y el `server-change` solo se emiten en las
 * transiciones para no inundar el SSE.
 */

/** Timeout de la sonda: mas corto que un sondeo completo, que ya es barata. */
const REQUEST_TIMEOUT_MS = 5_000;

interface Entry {
	timer: NodeJS.Timeout | null;
	/** Ultima comprobacion fallo y la alerta ya esta puesta. */
	down: boolean;
}

interface ProbeResult {
	ok: boolean;
	error?: string;
}

/**
 * Comprobacion ligera: pide la suscripcion a la API de Plesk. Valida DNS,
 * HTTP, Plesk y que la API key siga siendo valida, sin abrir shell.
 */
async function probe(server: ServerRow): Promise<ProbeResult> {
	const base = server.baseUrl.replace(/\/+$/, '');
	try {
		const response = await fetch(`${base}/api/v2/domains/${server.monitorDomainId}`, {
			headers: {
				'X-API-Key': server.apiKey,
				Accept: 'application/json'
			},
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});
		if (response.ok) return { ok: true };
		return { ok: false, error: `HTTP ${response.status} ${response.statusText}` };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}

export class PleskHeartbeat {
	readonly #store: Store;
	readonly #events: EventHub;
	readonly #alerts: ServerAlerts;
	readonly #scheduler: Scheduler;
	readonly #entries = new Map<number, Entry>();

	constructor(store: Store, events: EventHub, alerts: ServerAlerts, scheduler: Scheduler) {
		this.#store = store;
		this.#events = events;
		this.#alerts = alerts;
		this.#scheduler = scheduler;
	}

	/** Arranca el latido de todos los Plesk ya configurados. */
	async startAll(): Promise<void> {
		for (const server of await this.#store.listServers()) {
			if (server.kind !== 'plesk') continue;
			this.schedule(server);
		}
	}

	/** (Re)programa el latido de un servidor Plesk. */
	schedule(server: ServerRow): void {
		if (server.kind !== 'plesk') return;
		this.unschedule(server.id);
		if (!server.apiKey || server.monitorDomainId <= 0) return;

		const entry: Entry = { timer: null, down: false };
		this.#entries.set(server.id, entry);
		// El primer latido se deja para el siguiente ciclo: al crear o editar un
		// servidor ya hay un sondeo completo inmediato que renueva `last_seen_at`.
		this.#arm(server, entry);
	}

	unschedule(id: number): void {
		const entry = this.#entries.get(id);
		if (entry?.timer) clearTimeout(entry.timer);
		this.#entries.delete(id);
	}

	stopAll(): void {
		for (const id of [...this.#entries.keys()]) this.unschedule(id);
	}

	#arm(server: ServerRow, entry: Entry): void {
		entry.timer = setTimeout(() => {
			entry.timer = null;
			void this.#check(server, entry).catch((error) =>
				console.error(`[plesk-heartbeat] servidor ${server.id}:`, error)
			);
		}, Math.max(1, server.heartbeatSec) * 1000);
	}

	async #check(server: ServerRow, entry: Entry): Promise<void> {
		if (this.#entries.get(server.id) !== entry) return;

		// Un sondeo completo en curso ya demuestra si el servidor responde.
		if (this.#scheduler.isInflight(server.id)) {
			this.#arm(server, entry);
			return;
		}

		const result = await probe(server);
		if (this.#entries.get(server.id) !== entry) return;

		if (result.ok) {
			// Renueva la marca de vida que consulta `agentHealth`.
			await this.#store.touchServer(server.id);
			if (entry.down) {
				entry.down = false;
				await this.#alerts.sync(server, true);
				await this.#publish(server, true);
			}
		} else {
			const first = !entry.down;
			entry.down = true;
			console.error(
				`[plesk-heartbeat] servidor ${server.id} sin respuesta: ${result.error ?? 'desconocido'}`
			);
			// Cada fallo cuenta: el primero da `warn` y el tercero `error`.
			await this.#alerts.sync(server, false);
			if (first) await this.#publish(server, false);
		}

		// Si el servidor se edito o se borro mientras se comprobaba, no se
		// reprograma esta entrada obsoleta.
		if (this.#entries.get(server.id) !== entry) return;
		this.#arm(server, entry);
	}

	async #publish(server: ServerRow, reachable: boolean): Promise<void> {
		try {
			const info = await loadServerInfo(this.#store, server, undefined, reachable);
			this.#events.publish({ event: 'server-change', info });
		} catch (error) {
			console.error(`[plesk-heartbeat] no se pudo publicar el servidor ${server.id}:`, error);
		}
	}
}
