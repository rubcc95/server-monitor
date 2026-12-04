import type { FastifyInstance } from 'fastify';
import type {
	LogDeleteEvent,
	LogDeleteResult,
	LogEvent,
	LogReadAllEvent,
	LogReadAllResult,
	LogReadEvent,
	LogReadResult,
	LogRow
} from 'server-monitor-shared';
import type { EventHub } from '../events.js';
import type { Store } from '../store.js';
import { parseLog } from './logInput.js';

interface Deps {
	store: Store;
	events: EventHub;
}

interface LogsQuery {
	since?: string;
	limit?: string;
}

interface LogParams {
	id: string;
}

export function registerLogRoutes(app: FastifyInstance, deps: Deps): void {
	const { store, events } = deps;

	/** Alta de un log: se persiste y se difunde a las conexiones SSE. */
	app.post<{ Body: unknown }>('/api/logs', async (request, reply) => {
		const log = parseLog(request.body);
		if (!log) return reply.code(400).send({ error: 'Log invalido' });

		const row = await store.insertLog(log);
		const event: LogEvent = { ...row, event: 'log' };
		events.publish(event);
		return reply.code(201).send(row);
	});

	/** Historico de logs persistidos, en orden cronologico. */
	app.get<{ Querystring: LogsQuery }>('/api/logs', async (request): Promise<LogRow[]> => {
		const sinceRaw = Number(request.query?.since);
		const limitRaw = Number(request.query?.limit);
		const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : Date.now() - 7 * 86_400_000;
		const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 1000) : 200;

		return store.listLogs(since, limit);
	});

	/** Marca todos los logs como leidos y lo difunde a todos los clientes. */
	app.patch('/api/logs', async (): Promise<LogReadAllResult> => {
		const updated = await store.markAllLogsRead();
		const unread = await store.countUnreadLogs();

		const event: LogReadAllEvent = { event: 'log-read-all', unread };
		events.publish(event);

		return { updated, unread };
	});

	/** Cambia el estado de lectura y lo difunde a todos los clientes. */
	app.patch<{ Params: LogParams; Body: unknown }>('/api/logs/:id', async (request, reply) => {
		const id = Number(request.params.id);
		if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'id invalido' });

		const body = request.body;
		if (typeof body !== 'object' || body === null || Array.isArray(body)) {
			return reply.code(400).send({ error: 'Cuerpo invalido' });
		}
		const read = (body as { read?: unknown }).read;
		if (typeof read !== 'boolean') {
			return reply.code(400).send({ error: 'read debe ser booleano' });
		}

		const row = await store.setLogRead(id, read);
		if (!row) return reply.code(404).send({ error: 'Log no encontrado' });

		const unread = await store.countUnreadLogs();
		const event: LogReadEvent = { event: 'log-read', id: row.id, read: row.read, unread };
		events.publish(event);

		const result: LogReadResult = { log: row, unread };
		return result;
	});

	/** Elimina un log y lo difunde para que todos los clientes lo quiten. */
	app.delete<{ Params: LogParams }>('/api/logs/:id', async (request, reply) => {
		const id = Number(request.params.id);
		if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'id invalido' });

		const deleted = await store.deleteLog(id);
		if (!deleted) return reply.code(404).send({ error: 'Log no encontrado' });

		const unread = await store.countUnreadLogs();
		const event: LogDeleteEvent = { event: 'log-delete', id, unread };
		events.publish(event);

		const result: LogDeleteResult = { id, unread };
		return result;
	});
}
