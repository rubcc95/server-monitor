import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { InitEvent, ServerEvent } from 'server-monitor-shared';
import type { EventHub } from '../events.js';
import { loadOverview } from '../services/overview.js';
import type { Store } from '../store.js';

interface Deps {
	store: Store;
	events: EventHub;
}

/** Comentario periodico para que proxies y clientes no corten la conexion. */
const HEARTBEAT_MS = 25_000;

function serialize(event: ServerEvent): string {
	return `event: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function registerEventRoutes(app: FastifyInstance, deps: Deps): void {
	const { store, events } = deps;
	/** Limpiezas de las conexiones abiertas, para cerrarlas al apagar. */
	const closers = new Set<() => void>();

	app.addHook('onClose', async () => {
		for (const close of [...closers]) close();
	});

	/**
	 * Canal SSE unico: el primer evento (`init`) trae el token nuevo de la
	 * conexion y la carga inicial; despues se entregan los eventos en vivo.
	 *
	 * La suscripcion se hace antes de leer la base para que los eventos
	 * publicados mientras se compone la carga inicial no se pierdan ni se
	 * adelanten al propio `init`.
	 */
	app.get('/api/events', async (request, reply) => {
		let stream: Readable | null = null;
		const buffered: ServerEvent[] = [];

		const unsubscribe = events.subscribe((event) => {
			if (stream) stream.push(serialize(event));
			else buffered.push(event);
		});

		let init: InitEvent;
		const token = request.newSession?.token ?? request.adminToken ?? '';
		try {
			init = {
				event: 'init',
				token,
				expiresAt: request.newSession?.expiresAt ?? 0,
				username: request.auth?.username ?? '',
				overview: await loadOverview(store)
			};
		} catch (error) {
			// El token ya se valido en el hook: se entrega igualmente para que
			// el cliente pueda reintentar sin quedarse con un token gastado.
			init = {
				event: 'init',
				token,
				expiresAt: request.newSession?.expiresAt ?? 0,
				username: request.auth?.username ?? '',
				error: errorMessage(error)
			};
		}

		// El cliente pudo irse mientras se leia la base: cerrar la suscripcion
		// ya hecha y no abrir un flujo que nadie va a leer.
		if (reply.raw.destroyed) {
			unsubscribe();
			reply.hijack();
			return;
		}

		const output = new Readable({ read() {} });
		output.push(`event: init\ndata: ${JSON.stringify(init)}\n\n`);

		// La reconexion la controla la app: cada intento consume un token nuevo.
		reply
			.code(200)
			.type('text/event-stream')
			.header('Cache-Control', 'no-cache, no-transform')
			.header('Connection', 'keep-alive')
			.header('X-Accel-Buffering', 'no');

		if (init.error) {
			// Sin carga inicial no hay nada que mantener abierto: se cierra para
			// que la app vuelva a intentarlo en unos segundos.
			unsubscribe();
			output.push(null);
			return reply.send(output);
		}

		// El `init` y lo acumulado van primero; solo despues se conecta el flujo
		// en vivo, para que ningun evento se cuele antes de la carga inicial.
		for (const event of buffered) output.push(serialize(event));
		buffered.length = 0;
		stream = output;

		let closed = false;

		const heartbeat = setInterval(() => output.push(': ping\n\n'), HEARTBEAT_MS);

		const cleanup = (): void => {
			if (closed) return;
			closed = true;
			clearInterval(heartbeat);
			unsubscribe();
			closers.delete(cleanup);
			reply.raw.off('close', cleanup);
			output.push(null);
		};

		closers.add(cleanup);

		// `ServerResponse` avisa del corte del cliente; es la senal fiable para
		// una respuesta que, por diseno, nunca termina sola.
		reply.raw.on('close', cleanup);
		output.on('close', cleanup);

		return reply.send(output);
	});
}
