import type { StampedSnapshot } from 'server-monitor-shared';
import { agentTimeoutMs, isAgentStale } from './agentHealth.js';
import type { EventHub } from './events.js';
import { loadServerInfo } from './services/serverInfo.js';
import type { ServerAlerts } from './serverAlerts.js';
import type { ServerRow, Store } from './store.js';

interface Entry {
	timer: NodeJS.Timeout | null;
	/** Latidos perdidos consecutivos desde la ultima senal. */
	misses: number;
	/** La caida ya se ha difundido como `server-change`. */
	down: boolean;
}

/** Reintento si falla la composicion del evento de caida. */
const RETRY_MS = 5_000;

/**
 * Vigilante de agentes Daemon.
 *
 * Cada servidor Daemon tiene su propio temporizador, con vencimiento
 * `lastSeenAt + heartbeatSec` (mas un margen). Cada latido o snapshot recibido
 * lo rearma. Si vence sin senales, difunde `server-change` con el servidor
 * caido. Un solo latido perdido basta: no hay reintentos.
 * Al quedar caido no se reprograma: el siguiente latido o snapshot lo recupera
 * y vuelve a armar el temporizador.
 *
 * Los servidores Plesk los vigila `PleskHeartbeat`, con la misma idea.
 */
export class ServerMonitor {
	readonly #store: Store;
	readonly #events: EventHub;
	readonly #alerts: ServerAlerts;
	readonly #entries = new Map<number, Entry>();

	constructor(store: Store, events: EventHub, alerts: ServerAlerts) {
		this.#store = store;
		this.#events = events;
		this.#alerts = alerts;
	}

	/** Arma el vigilante de todos los servidores Daemon ya configurados. */
	async startAll(): Promise<void> {
		for (const server of await this.#store.listServers()) {
			if (server.kind !== 'daemon') continue;
			this.schedule(server);
		}
	}

	/**
	 * (Re)arma el vigilante a partir del ultimo latido conocido. Un servidor
	 * que aun no ha dado senales no tiene nada que vigilar hasta su primer
	 * latido o snapshot (que llega por `touch`).
	 */
	schedule(server: ServerRow): void {
		if (server.kind !== 'daemon') return;
		this.unschedule(server.id);

		const entry: Entry = { timer: null, misses: 0, down: false };
		this.#entries.set(server.id, entry);
		if (server.lastSeenAt === null) return;

		this.#arm(server.id, entry, server.lastSeenAt + agentTimeoutMs(server) - Date.now());
	}

	/** Un latido o snapshot acaba de llegar: la cuenta del silencio empieza de nuevo. */
	async touch(server: ServerRow, reachable: boolean): Promise<void> {
		if (server.kind !== 'daemon') return;
		this.unschedule(server.id);

		const entry: Entry = { timer: null, misses: 0, down: false };
		this.#entries.set(server.id, entry);
		this.#arm(server.id, entry, agentTimeoutMs(server));

		await this.#alerts.sync(server, reachable);
	}

	unschedule(id: number): void {
		const entry = this.#entries.get(id);
		if (entry?.timer) clearTimeout(entry.timer);
		this.#entries.delete(id);
	}

	stopAll(): void {
		for (const id of [...this.#entries.keys()]) this.unschedule(id);
	}

	/** Programa el aviso para dentro de `delayMs`, conservando la entrada. */
	#arm(id: number, entry: Entry, delayMs: number): void {
		entry.timer = setTimeout(() => {
			entry.timer = null;
			void this.#check(id, entry).catch((error) =>
				console.error(`[server-monitor] servidor ${id}:`, error)
			);
		}, Math.max(0, delayMs));
	}

	async #check(id: number, entry: Entry): Promise<void> {
		// Si el temporizador fue reemplazado por un snapshot o una edicion, esta
		// comprobacion queda obsoleta.
		if (this.#entries.get(id) !== entry) return;

		const server = await this.#store.getServer(id);
		if (this.#entries.get(id) !== entry) return;
		if (!server || server.kind !== 'daemon') {
			this.unschedule(id);
			return;
		}

		const now = Date.now();
		if (!isAgentStale(server, now)) {
			// Vencio antes de tiempo: queda el resto hasta el proximo aviso.
			this.#arm(id, entry, server.lastSeenAt! + agentTimeoutMs(server) - now);
			return;
		}

		try {
			// Si entretanto llego un snapshot real, su hora es posterior y manda.
			const latest = await this.#store.latestSnapshot(id);
			if (this.#entries.get(id) !== entry) return;
			if (latest && Date.now() - latest.collectedAt < agentTimeoutMs(server)) {
				this.#arm(id, entry, latest.collectedAt + agentTimeoutMs(server) - Date.now());
				return;
			}

			// Se guarda la caida como una snapshot mas. Sin metricas: la app
			// las representa como un hueco en la grafica.
			if (latest?.reachable) {
				const down: StampedSnapshot = {
					collectedAt: now,
					reachable: false
				};
				await this.#store.insertSnapshot(id, down);
			}

			await this.#alerts.sync(server, false);
			entry.misses += 1;

			const info = await loadServerInfo(this.#store, server);
			if (this.#entries.get(id) !== entry) return;
			if (info.reachable) {
				// Volvio a estar accesible sin pasar por `touch` (por ejemplo, un
				// re-registro): se conserva el vigilante con el intervalo actual.
				entry.misses = 0;
				this.#arm(id, entry, agentTimeoutMs(server));
				return;
			}
			if (!entry.down) {
				entry.down = true;
				this.#events.publish({ event: 'server-change', info });
			}

			// Se sigue contando latidos perdidos hasta que la alerta llega a `error`.
			if (entry.misses < server.errorAfterMisses) {
				this.#arm(id, entry, agentTimeoutMs(server));
			}
		} catch (error) {
			console.error(`[server-monitor] no se pudo publicar la caida del servidor ${id}:`, error);
			this.#arm(id, entry, RETRY_MS);
		}
	}
}
