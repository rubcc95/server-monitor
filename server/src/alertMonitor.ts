import type { AlertDeactivatedEvent } from 'server-monitor-shared';
import type { EventHub } from './events.js';
import type { Store } from './store.js';

/** Una alerta sin heartbeat durante este tiempo se considera caida. */
const HEARTBEAT_TIMEOUT_MS = 120_000;
/** Frecuencia del barrido; el cierre efectivo llega con hasta este retraso. */
const SWEEP_INTERVAL_MS = 10_000;

/**
 * Vigila los heartbeats de las alertas. Cada barrido cierra las que llevan mas
 * de 120 s sin latir y lo difunde por SSE.
 */
export class AlertMonitor {
	readonly #store: Store;
	readonly #events: EventHub;
	#timer: NodeJS.Timeout | null = null;
	#sweeping = false;

	constructor(store: Store, events: EventHub) {
		this.#store = store;
		this.#events = events;
	}

	start(): void {
		if (this.#timer !== null) return;
		this.#timer = setInterval(() => {
			void this.#sweep().catch((error) =>
				console.error('[alerts] barrido de heartbeats:', error)
			);
		}, SWEEP_INTERVAL_MS);
		void this.#sweep().catch((error) =>
			console.error('[alerts] barrido inicial de heartbeats:', error)
		);
	}

	stop(): void {
		if (this.#timer !== null) clearInterval(this.#timer);
		this.#timer = null;
	}

	async #sweep(): Promise<void> {
		if (this.#sweeping) return;
		this.#sweeping = true;
		try {
			const now = Date.now();
			const closed = await this.#store.deactivateStaleAlerts(
				now - HEARTBEAT_TIMEOUT_MS,
				now
			);
			for (const item of closed) {
				const event: AlertDeactivatedEvent = {
					event: 'alert-deactivated',
					alertId: item.id,
					deactivatedAt: item.deactivatedAt
				};
				this.#events.publish(event);
			}
		} finally {
			this.#sweeping = false;
		}
	}
}
