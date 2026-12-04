import type {
	AlertDeactivatedEvent,
	AlertEvent,
	StampedSnapshot
} from 'server-monitor-shared';
import type { EventHub } from './events.js';
import { generateAlertToken, hashToken, type ServerRow, type Store } from './store.js';

/** Sondeos consecutivos por encima del critico antes de avisar. */
const SNAPSHOTS_TO_ALERT = 2;
/** Cada cuanto se renueva el heartbeat de una alerta de umbral. */
const HEARTBEAT_MS = 60_000;

type AlertServer = Pick<ServerRow, 'id' | 'name'>;
type ThresholdServer = Pick<
	ServerRow,
	'id' | 'name' | 'cpuCrit' | 'memCrit' | 'diskCrit' | 'loadCrit'
>;

type MetricKey = 'cpu' | 'mem' | 'disk' | 'load';

interface Metric {
	key: MetricKey;
	/** Valor comparable con el umbral; `null` si el sondeo no lo trae. */
	value: (snapshot: StampedSnapshot) => number | null;
	/** Umbral critico del servidor. */
	crit: (server: ThresholdServer) => number;
	message: (server: AlertServer) => string;
}

const METRICS: Metric[] = [
	{
		key: 'cpu',
		value: (snapshot) => snapshot.cpuBusy ?? null,
		crit: (server) => server.cpuCrit,
		message: (server) => `El uso de CPU del servidor ${server.name} supera el umbral critico`
	},
	{
		key: 'mem',
		value: (snapshot) =>
			snapshot.memTotalMb != null &&
			snapshot.memTotalMb > 0 &&
			snapshot.memUsedMb != null
				? (snapshot.memUsedMb / snapshot.memTotalMb) * 100
				: null,
		crit: (server) => server.memCrit,
		message: (server) => `El uso de RAM del servidor ${server.name} supera el umbral critico`
	},
	{
		key: 'disk',
		value: (snapshot) =>
			snapshot.diskTotalMb != null &&
			snapshot.diskTotalMb > 0 &&
			snapshot.diskUsedMb != null
				? (snapshot.diskUsedMb / snapshot.diskTotalMb) * 100
				: null,
		crit: (server) => server.diskCrit,
		message: (server) => `El uso de disco del servidor ${server.name} supera el umbral critico`
	},
	{
		key: 'load',
		value: (snapshot) =>
			snapshot.load1 != null && snapshot.cores != null && snapshot.cores > 0
				? snapshot.load1 / snapshot.cores
				: null,
		crit: (server) => server.loadCrit,
		message: (server) => `La carga por nucleo del servidor ${server.name} supera el umbral critico`
	}
];

interface MetricState {
	/** Sondeos consecutivos por encima del critico. */
	streak: number;
}

/**
 * Alertas por umbral critico.
 *
 * En cada snapshot se compara cada metrica con el critico de su servidor. Al
 * superarlo en `SNAPSHOTS_TO_ALERT` sondeos consecutivos se abre una alerta y
 * se le mantiene el heartbeat. La alerta se retira cuando la metrica vuelve a
 * quedar por debajo del critico.
 */
export class ThresholdAlerts {
	readonly #store: Store;
	readonly #events: EventHub;
	readonly #states = new Map<string, MetricState>();
	readonly #heartbeats = new Map<number, NodeJS.Timeout>();

	constructor(store: Store, events: EventHub) {
		this.#store = store;
		this.#events = events;
	}

	/** Revisa todos los umbrales con el snapshot recien recibido. */
	async check(server: ThresholdServer, snapshot: StampedSnapshot): Promise<void> {
		for (const metric of METRICS) {
			try {
				await this.#checkMetric(server, metric, snapshot);
			} catch (error) {
				console.error(
					`[alerts] no se pudo revisar ${metric.key} del servidor ${server.id}:`,
					error
				);
			}
		}
	}

	/** Retira todas las alertas de umbral del servidor y olvida su estado. */
	async clearAll(server: AlertServer): Promise<void> {
		for (const metric of METRICS) {
			this.#forget(server.id, metric.key);
			try {
				await this.#clear(server, metric);
			} catch (error) {
				console.error(
					`[alerts] no se pudo retirar ${metric.key} del servidor ${server.id}:`,
					error
				);
			}
		}
	}

	/** Detiene todos los heartbeats (apagado del servidor central). */
	stopAll(): void {
		for (const id of [...this.#heartbeats.keys()]) this.#stopHeartbeat(id);
	}

	async #checkMetric(
		server: ThresholdServer,
		metric: Metric,
		snapshot: StampedSnapshot
	): Promise<void> {
		const state = this.#state(server.id, metric.key);
		const value = metric.value(snapshot);

		// Sin dato no se puede confirmar la racha ni dar la alerta por resuelta.
		if (value === null) {
			state.streak = 0;
			return;
		}

		if (value >= metric.crit(server)) {
			state.streak += 1;
			if (state.streak >= SNAPSHOTS_TO_ALERT) await this.#raise(server, metric);
			return;
		}

		state.streak = 0;
		await this.#clear(server, metric);
	}

	async #raise(server: AlertServer, metric: Metric): Promise<void> {
		const message = metric.message(server);
		const existing = await this.#store.findActiveServerAlert(server.name, message);
		if (existing) {
			// Tras un reinicio la alerta sigue en BD: se renueva y se retoma su
			// heartbeat. Si se cerro en la carrera con el barrido, se crea otra.
			const alive = await this.#store.touchAlertById(existing.id, Date.now());
			if (alive) {
				this.#startHeartbeat(existing.id);
				return;
			}
		}

		// El token no se entrega: esta alerta solo la cierra el sistema interno.
		const token = generateAlertToken();
		const alert = await this.#store.insertAlert(
			{
				mode: 'warn',
				source: server.name,
				message
			},
			hashToken(token)
		);

		this.#startHeartbeat(alert.id);
		const event: AlertEvent = { ...alert, event: 'alert' };
		this.#events.publish(event);
	}

	async #clear(server: AlertServer, metric: Metric): Promise<void> {
		const active = await this.#store.findActiveServerAlert(
			server.name,
			metric.message(server)
		);
		if (!active) return;

		this.#stopHeartbeat(active.id);
		const now = Date.now();
		if (!(await this.#store.deactivateAlertById(active.id, now))) return;

		const event: AlertDeactivatedEvent = {
			event: 'alert-deactivated',
			alertId: active.id,
			deactivatedAt: now
		};
		this.#events.publish(event);
	}

	#state(serverId: number, metric: MetricKey): MetricState {
		const key = `${serverId}:${metric}`;
		let state = this.#states.get(key);
		if (!state) {
			state = { streak: 0 };
			this.#states.set(key, state);
		}
		return state;
	}

	#forget(serverId: number, metric: MetricKey): void {
		this.#states.delete(`${serverId}:${metric}`);
	}

	#startHeartbeat(alertId: number): void {
		if (this.#heartbeats.has(alertId)) return;

		const timer = setInterval(() => {
			void this.#beat(alertId);
		}, HEARTBEAT_MS);
		this.#heartbeats.set(alertId, timer);

		// Latido inmediato: cubre reinicios donde el ultimo heartbeat ya es viejo.
		void this.#beat(alertId);
	}

	async #beat(alertId: number): Promise<void> {
		try {
			const alive = await this.#store.touchAlertById(alertId, Date.now());
			if (!alive) this.#stopHeartbeat(alertId);
		} catch (error) {
			console.error(`[alerts] no se pudo renovar la alerta ${alertId}:`, error);
		}
	}

	#stopHeartbeat(alertId: number): void {
		const timer = this.#heartbeats.get(alertId);
		if (timer) clearInterval(timer);
		this.#heartbeats.delete(alertId);
	}
}
