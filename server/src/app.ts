import cors from '@fastify/cors';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { registerAuth } from './auth.js';
import { config } from './config.js';
import type { CpuTracker } from './cpuTracker.js';
import type { EventHub } from './events.js';
import type { ProcessTracker } from './processTracker.js';
import { registerAgentRoutes } from './routes/agent.js';
import { registerAlertRoutes } from './routes/alerts.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerEventRoutes } from './routes/events.js';
import { registerLogRoutes } from './routes/logs.js';
import { registerServerRoutes } from './routes/servers.js';
import type { PleskHeartbeat } from './pleskHeartbeat.js';
import type { Scheduler } from './scheduler.js';
import type { ServerAlerts } from './serverAlerts.js';
import type { ServerMonitor } from './serverMonitor.js';
import type { Store } from './store.js';
import type { ThresholdAlerts } from './thresholdAlerts.js';

export interface AppDeps {
	store: Store;
	scheduler: Scheduler;
	serverMonitor: ServerMonitor;
	serverAlerts: ServerAlerts;
	thresholdAlerts: ThresholdAlerts;
	pleskHeartbeat: PleskHeartbeat;
	cpuTracker: CpuTracker;
	processTracker: ProcessTracker;
	events: EventHub;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Build de la SPA. En Plesk/Passenger la app esta publicada en la raiz del
 * dominio y Apache solo sirve los archivos que existen; cualquier ruta de
 * navegacion (`/dashboard`, `/settings`, ...) llega a Fastify. Se resuelve
 * devolviendo `index.html` para que el router de SvelteKit pinte la vista.
 */
const SPA_INDEX = fileURLToPath(new URL('../public/index.html', import.meta.url));

/** Peticion de navegacion que debe recibir la SPA en lugar del 404 JSON. */
function isSpaRequest(request: FastifyRequest): boolean {
	if (request.method !== 'GET' && request.method !== 'HEAD') return false;
	const pathname = request.url.split('?')[0] ?? '';
	if (pathname === '/api' || pathname.startsWith('/api/')) return false;
	return (request.headers.accept ?? '').includes('text/html');
}

/** Construye la instancia de Fastify con todas las rutas registradas. */
export async function buildApp({
	store,
	scheduler,
	serverMonitor,
	serverAlerts,
	thresholdAlerts,
	pleskHeartbeat,
	cpuTracker,
	processTracker,
	events
}: AppDeps): Promise<FastifyInstance> {
	const app = Fastify({ logger: true });
	await app.register(cors, {
		origin: config.corsOrigin,
		// La app usa PUT y DELETE al editar/borrar servidores. Sin listarlos,
		// el preflight del navegador falla y `fetch` lanza "Failed to fetch".
		methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
		// El token rota en cada respuesta: el navegador solo puede leerlo si
		// la cabecera esta expuesta por CORS.
		exposedHeaders: ['X-Auth-Token', 'X-Auth-Token-Expires']
	});

	// Todas las rutas /api/* exigen sesion, salvo el login y los endpoints de
	// alerta (que usan el token propio de cada alerta).
	registerAuth(app, store);

	app.get('/health', async (_request, reply) => {
		try {
			await store.ping();
			return { status: 'ok', db: 'ok', uptimeSec: Math.round(process.uptime()) };
		} catch (error) {
			return reply.code(503).send({ status: 'error', db: errorMessage(error) });
		}
	});

	registerAuthRoutes(app, { store });
	registerServerRoutes(app, {
		store,
		scheduler,
		serverMonitor,
		serverAlerts,
		thresholdAlerts,
		pleskHeartbeat,
		events
	});
	registerAgentRoutes(app, {
		store,
		cpuTracker,
		processTracker,
		serverMonitor,
		thresholdAlerts,
		events
	});
	registerLogRoutes(app, { store, events });
	registerAlertRoutes(app, { store, events });
	registerEventRoutes(app, { events, store });

	// Las rutas de navegacion de la SPA no existen como archivo ni como ruta de
	// la API: se devuelve index.html para que el router del cliente las atienda.
	app.setNotFoundHandler(async (request, reply) => {
		if (isSpaRequest(request)) {
			try {
				const html = await readFile(SPA_INDEX);
				return reply
					.header('Cache-Control', 'no-store')
					.type('text/html; charset=utf-8')
					.send(html);
			} catch {
				// Sin build estatico desplegado: se mantiene el 404 normal.
			}
		}

		return reply.code(404).send({ error: 'Not Found' });
	});

	return app;
}
