import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from './config.js';
import { hashToken, type SessionInfo, type Store } from './store.js';

/** Vigencia de cada token desde que se emite. 30 dias, con renovacion
 * deslizante: cada peticion autenticada consume el token y emite uno nuevo
 * con este plazo, de modo que una sesion activa no expira. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Usuario ficticio con el que se identifican las peticiones con ADMIN_TOKEN. */
const ADMIN_USERNAME = 'admin';

declare module 'fastify' {
	interface FastifyRequest {
		/** Sesion ya consumida por el hook de autenticacion. */
		auth?: SessionInfo;
		/** Token nuevo que hay que entregar al cliente. */
		newSession?: { token: string; hash: string; expiresAt: number };
		/** La peticion se autentico con ADMIN_TOKEN en lugar de una sesion. */
		adminToken?: string;
	}
}

/**
 * Rutas que no exigen sesion. Login y signup se autentican con credenciales
 * propias: el signup ademas exige `X-Admin-Token`.
 */
const PUBLIC_PATHS = new Set(['/api/auth/login', '/api/auth/signup']);

/**
 * Rutas que usan su propio token en lugar de la sesion: las alertas se
 * desactivan con el token que devuelve su alta.
 */
const ALERT_TOKEN_PATHS = new Set(['/api/alerts/heartbeat', '/api/alerts/deactivate']);

/** Al cerrar sesion no se emite token nuevo. */
const LOGOUT_PATH = '/api/auth/logout';

/** Ruta sin query, para decidir el esquema de autenticacion. */
function pathnameOf(url: string): string {
	const separator = url.indexOf('?');
	return separator === -1 ? url : url.slice(0, separator);
}

function bearerToken(request: FastifyRequest): string | null {
	const match = /^Bearer\s+(.+)$/i.exec(request.headers.authorization?.trim() ?? '');
	return match?.[1]?.trim() || null;
}

/** `EventSource` no permite cabeceras: el SSE admite ademas `?token=`. */
function queryToken(url: string): string | null {
	try {
		return new URL(url, 'http://localhost').searchParams.get('token');
	} catch {
		return null;
	}
}

/** Comparacion en tiempo constante con ADMIN_TOKEN. */
function isAdminToken(token: string): boolean {
	const admin = config.adminToken;
	if (admin === null) return false;
	const left = Buffer.from(token);
	const right = Buffer.from(admin);
	return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Autenticacion por token de un solo uso.
 *
 * Cada peticion consume el token recibido y emite uno nuevo en
 * `X-Auth-Token`. El SSE, que no puede leer cabeceras, recibe el token nuevo
 * en su primer evento (`init`).
 *
 * `ADMIN_TOKEN` vale como sustituto de la sesion: las aplicaciones internas
 * pueden llamar a los mismos endpoints sin hacer login. Ese token no se rota;
 * se devuelve tal cual en cada respuesta.
 */
export function registerAuth(app: FastifyInstance, store: Store): void {
	app.addHook('onRequest', async (request, reply) => {
		const pathname = pathnameOf(request.url);
		if (
			!pathname.startsWith('/api/') ||
			request.method === 'OPTIONS' ||
			PUBLIC_PATHS.has(pathname) ||
			ALERT_TOKEN_PATHS.has(pathname)
		) {
			return;
		}

		const token = bearerToken(request) ?? (pathname === '/api/events' ? queryToken(request.url) : null);
		if (!token) return reply.code(401).send({ error: 'No autorizado' });

		// ADMIN_TOKEN: misma autorizacion que una sesion, sin consumirse ni
		// rotar. No hay usuario real detras, asi que tampoco esta ligado a un
		// servidor Daemon.
		if (isAdminToken(token)) {
			request.auth = { username: ADMIN_USERNAME, serverId: null };
			request.adminToken = token;
			reply.header('X-Auth-Token', token);
			return;
		}

		const now = Date.now();
		const session = await store.consumeSession(hashToken(token), now);
		if (!session) return reply.code(401).send({ error: 'No autorizado' });

		request.auth = session;
		if (pathname === LOGOUT_PATH) return;

		const created = await store.createSession(session.username, session.serverId, SESSION_TTL_MS, now);
		request.newSession = {
			token: created.token,
			hash: hashToken(created.token),
			expiresAt: created.expiresAt
		};
		reply
			.header('X-Auth-Token', created.token)
			.header('X-Auth-Token-Expires', String(created.expiresAt));
	});
}
