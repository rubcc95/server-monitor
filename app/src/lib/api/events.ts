import type { InitEvent, ServerEvent } from 'server-monitor-shared';
import { auth } from '../auth.svelte';
import { getApiUrl } from '../config';

export interface EventStreamHandlers {
	onEvent(event: ServerEvent): void;
	/** Primer evento del flujo: token nuevo y carga inicial. */
	onInit(event: InitEvent): void;
	onError?(): void;
}

/**
 * Eventos que el servidor envia con nombre propio (campo SSE `event:`).
 * `init` se trata aparte: es el arranque del flujo.
 */
const EVENT_NAMES = [
	'log',
	'log-read',
	'log-read-all',
	'log-delete',
	'alert',
	'alert-deactivated',
	'server-change',
	'server-delete',
	'snapshot'
] as const;

/** Margen para recibir el evento `init` antes de dar la conexion por fallida. */
const INIT_TIMEOUT_MS = 15_000;

/**
 * Canal SSE contra `/api/events`.
 *
 * `EventSource` no permite cabeceras, asi que el token viaja en `?token=`. El
 * servidor lo consume y entrega el nuevo junto con la carga inicial en el
 * primer evento (`init`), que se guarda antes de liberar la cola de peticiones.
 *
 * Las reconexiones las controla la app: al cerrar la conexion se descarta el
 * `EventSource` para que el navegador no reutilice un token ya consumido.
 */
export async function subscribeEvents(handlers: EventStreamHandlers): Promise<() => void> {
	const { token, release } = await auth.takeStreamToken();
	const source = new EventSource(
		`${getApiUrl()}/api/events?token=${encodeURIComponent(token)}`
	);

	let closed = false;
	let settled = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let releaseLock = release;

	const releaseOnce = (): void => {
		const current = releaseLock;
		releaseLock = () => {};
		current();
	};

	const close = (): void => {
		if (closed) return;
		closed = true;
		if (timer !== null) clearTimeout(timer);
		source.close();
	};

	const onMessage = (raw: Event): void => {
		let event: ServerEvent;
		try {
			event = JSON.parse((raw as MessageEvent<string>).data) as ServerEvent;
		} catch {
			// Evento malformado: se ignora sin tumbar el flujo.
			return;
		}
		handlers.onEvent(event);
	};

	for (const name of EVENT_NAMES) source.addEventListener(name, onMessage);

	return new Promise<() => void>((resolve, reject) => {
		timer = setTimeout(() => {
			close();
			releaseOnce();
			reject(new Error('El servidor no entrego la carga inicial'));
		}, INIT_TIMEOUT_MS);

		source.addEventListener(
			'init',
			(raw) => {
				if (timer !== null) clearTimeout(timer);
				let event: InitEvent;
				try {
					event = JSON.parse((raw as MessageEvent<string>).data) as InitEvent;
				} catch {
					close();
					releaseOnce();
					reject(new Error('Evento init del SSE invalido'));
					return;
				}

				if (event.token) auth.setToken(event.token);

				settled = true;
				releaseOnce();
				try {
					handlers.onInit(event);
				} catch (error) {
					close();
					reject(error instanceof Error ? error : new Error(String(error)));
					return;
				}
				resolve(close);
			},
			{ once: true }
		);

		source.addEventListener('error', () => {
			close();
			releaseOnce();
			if (!settled) {
				reject(new Error('No se pudo abrir el canal de eventos'));
				return;
			}
			handlers.onError?.();
		});
	});
}
