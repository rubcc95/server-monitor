import type { ServerEvent } from 'server-monitor-shared';

export type EventListener = (event: ServerEvent) => void;

/**
 * Buzon de eventos en memoria que alimenta las conexiones SSE.
 *
 * No guarda historial: los eventos que no tienen ningun suscriptor se
 * descartan. El historial de logs y alertas vive en sus tablas.
 */
export class EventHub {
	readonly #listeners = new Set<EventListener>();

	/** Alta de un suscriptor. Devuelve la funcion para darse de baja. */
	subscribe(listener: EventListener): () => void {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	}

	/** Entrega el evento a todos los suscriptores; uno que falle no corta al resto. */
	publish(event: ServerEvent): void {
		for (const listener of this.#listeners) {
			try {
				listener(event);
			} catch (error) {
				console.error('[events] no se pudo entregar un evento:', error);
			}
		}
	}

	get size(): number {
		return this.#listeners.size;
	}
}
