import type { AlertDeactivatedEvent, AlertEvent } from 'server-monitor-shared';
import type { EventHub } from './events.js';
import { generateAlertToken, hashToken, type ServerRow, type Store } from './store.js';

/** Cada cuanto se renueva el heartbeat de una alerta de caida. */
const HEARTBEAT_MS = 60_000;

type AlertServer = Pick<ServerRow, 'id' | 'name' | 'warnAfterMisses' | 'errorAfterMisses'>;

type DownMode = 'warn' | 'error';

function warnMessage(server: AlertServer): string {
	return `El servidor ${server.name} no ha respondido`;
}

function errorMessage(server: AlertServer): string {
	return `El servidor ${server.name} está caído`;
}

function messageFor(server: AlertServer, mode: DownMode): string {
	return mode === 'error' ? errorMessage(server) : warnMessage(server);
}

/**
 * Alertas ligadas al estado de un servidor.
 *
 * Al llegar a `warnAfterMisses` fallos consecutivos crea una alerta `warn`; al
 * llegar a `errorAfterMisses` se cierra y se abre una `error`. Se les mantiene el
 * heartbeat desde el propio servidor. Al volver a responder se desactiva la
 * que haya y se detiene su heartbeat. El contador vive en memoria: un reinicio
 * lo pone a cero. El token de alerta no se conserva: el latido va por id.
 */
export class ServerAlerts {
	readonly #store: Store;
	readonly #events: EventHub;
	readonly #heartbeats = new Map<number, NodeJS.Timeout>();
	/** Fallos consecutivos por servidor. */
	readonly #failures = new Map<number, number>();

	constructor(store: Store, events: EventHub) {
		this.#store = store;
		this.#events = events;
	}

	/** Sincroniza la alerta con el estado actual del servidor. */
	async sync(server: AlertServer, reachable: boolean): Promise<void> {
		try {
			if (reachable) {
				await this.clear(server);
				return;
			}
			const failures = (this.#failures.get(server.id) ?? 0) + 1;
			this.#failures.set(server.id, failures);
			if (failures >= server.errorAfterMisses) {
				await this.#raise(server, 'error');
			} else if (failures >= server.warnAfterMisses) {
				await this.#raise(server, 'warn');
			}
		} catch (error) {
			console.error(`[alerts] no se pudo sincronizar la alerta del servidor ${server.id}:`, error);
		}
	}

	/** Desactiva la alerta activa del servidor (warn o error), si la hay. */
	async clear(server: AlertServer): Promise<void> {
		this.#failures.delete(server.id);
		await this.#close(server, 'warn');
		await this.#close(server, 'error');
	}

	async #close(server: AlertServer, mode: DownMode): Promise<void> {
		const active = await this.#store.findActiveServerAlert(server.name, messageFor(server, mode));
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

	/** Detiene todos los heartbeats (apagado del servidor central). */
	stopAll(): void {
		for (const id of [...this.#heartbeats.keys()]) this.#stopHeartbeat(id);
	}

	async #raise(server: AlertServer, mode: DownMode): Promise<void> {
		const message = messageFor(server, mode);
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

		// Escalada (o rebaja tras un reinicio): se cierra la alerta del otro nivel.
		await this.#close(server, mode === 'error' ? 'warn' : 'error');

		// El token no se entrega: esta alerta solo la cierra el sistema interno.
		const token = generateAlertToken();
		const alert = await this.#store.insertAlert(
			{
				mode,
				source: server.name,
				message
			},
			hashToken(token)
		);

		this.#startHeartbeat(alert.id);
		const event: AlertEvent = { ...alert, event: 'alert' };
		this.#events.publish(event);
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
