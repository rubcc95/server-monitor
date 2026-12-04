import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { LoginResult, SessionInfo } from 'server-monitor-shared';
import { SESSION_TTL_MS } from '../auth.js';
import { config } from '../config.js';
import { hashPassword, verifyPassword } from '../password.js';
import type { Store } from '../store.js';

interface Deps {
	store: Store;
}

const MAX_USERNAME = 255;
const MAX_PASSWORD = 1024;
const MIN_SIGNUP_PASSWORD = 8;
const ADMIN_TOKEN_HEADER = 'x-admin-token';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDuplicateEntry(error: unknown): boolean {
	return isRecord(error) && error.code === 'ER_DUP_ENTRY';
}

/** Comparacion en tiempo constante para el token interno. */
function safeEqual(a: string, b: string): boolean {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
}

/** Valida el cuerpo del login sin normalizar la contrasena. */
function parseLogin(body: unknown): { username: string; password: string } | null {
	if (!isRecord(body)) return null;
	const username = typeof body.username === 'string' ? body.username.trim() : '';
	const password = typeof body.password === 'string' ? body.password : '';
	if (!username || username.length > MAX_USERNAME) return null;
	if (!password || password.length > MAX_PASSWORD) return null;
	return { username, password };
}

export function registerAuthRoutes(app: FastifyInstance, deps: Deps): void {
	const { store } = deps;

	/** Login publico: valida contra la tabla `users`. */
	app.post<{ Body: unknown }>('/api/auth/login', async (request, reply) => {
		const credentials = parseLogin(request.body);
		if (!credentials) {
			return reply.code(400).send({ error: 'Usuario y contrasena son obligatorios' });
		}

		let stored: string | null = null;
		try {
			stored = await store.getUserPass(credentials.username);
		} catch (error) {
			request.log.error({ err: error }, 'no se pudo consultar la tabla users');
			return reply.code(503).send({ error: 'Base de datos no disponible' });
		}

		const valid = stored !== null && (await verifyPassword(credentials.password, stored));
		if (!valid) {
			return reply.code(401).send({ error: 'Usuario o contrasena incorrectos' });
		}

		const now = Date.now();
		await store.cleanupSessions(now);
		const session = await store.createSession(credentials.username, null, SESSION_TTL_MS, now);

		const result: LoginResult = {
			token: session.token,
			expiresAt: session.expiresAt,
			username: credentials.username
		};
		return result;
	});

	/**
	 * Alta de usuario. Es publica para la sesion, pero exige el token interno
	 * de administracion en `X-Admin-Token`.
	 */
	app.post<{ Body: unknown }>('/api/auth/signup', async (request, reply) => {
		const adminToken = config.adminToken;
		if (adminToken === null) {
			return reply.code(503).send({ error: 'Alta de usuarios deshabilitada' });
		}

		const provided = request.headers[ADMIN_TOKEN_HEADER];
		const token = Array.isArray(provided) ? provided[0] : provided;
		if (!token || !safeEqual(token, adminToken)) {
			return reply.code(401).send({ error: 'Token de administracion invalido' });
		}

		const credentials = parseLogin(request.body);
		if (!credentials) {
			return reply.code(400).send({ error: 'Usuario y contrasena son obligatorios' });
		}
		if (credentials.password.length < MIN_SIGNUP_PASSWORD) {
			return reply
				.code(400)
				.send({ error: `La contrasena debe tener al menos ${MIN_SIGNUP_PASSWORD} caracteres` });
		}

		const pass = await hashPassword(credentials.password);
		try {
			await store.createUser(credentials.username, pass);
		} catch (error) {
			if (isDuplicateEntry(error)) {
				return reply.code(409).send({ error: 'Ese usuario ya existe' });
			}
			request.log.error({ err: error }, 'no se pudo crear el usuario');
			return reply.code(500).send({ error: 'No se pudo crear el usuario' });
		}

		return reply.code(201).send({ username: credentials.username });
	});

	/**
	 * Cambio de contraseña.
	 *
	 * Con una sesion de usuario se ignora `user` y se cambia la contraseña de
	 * quien hace la peticion. Con `ADMIN_TOKEN` no hay usuario real detras, asi
	 * que `user` es obligatorio para indicar a quien se le cambia.
	 *
	 * Tras el cambio se revocan todas las sesiones del usuario salvo la que
	 * acaba de emitir el hook para esta misma peticion.
	 */
	app.post<{ Body: unknown }>('/api/auth/password', async (request, reply) => {
		if (!isRecord(request.body)) {
			return reply.code(400).send({ error: 'Cuerpo de la peticion invalido' });
		}

		const password = typeof request.body.password === 'string' ? request.body.password : '';
		if (!password.trim()) {
			return reply.code(400).send({ error: 'La contrasena no puede estar en blanco' });
		}
		if (password.length > MAX_PASSWORD) {
			return reply.code(400).send({ error: 'La contrasena es demasiado larga' });
		}

		const requestedUser =
			typeof request.body.user === 'string' ? request.body.user.trim() : '';
		const username = request.adminToken ? requestedUser : (request.auth?.username ?? '');
		if (!username) {
			return reply.code(400).send({ error: 'Indica el usuario al que se cambia la contrasena' });
		}
		if (username.length > MAX_USERNAME) {
			return reply.code(400).send({ error: 'Usuario invalido' });
		}

		const pass = await hashPassword(password);
		try {
			const updated = await store.updateUserPass(username, pass);
			if (!updated) {
				return reply.code(404).send({ error: 'Usuario no encontrado' });
			}
		} catch (error) {
			request.log.error({ err: error }, 'no se pudo cambiar la contrasena');
			return reply.code(503).send({ error: 'Base de datos no disponible' });
		}

		try {
			// Con ADMIN_TOKEN no hay sesion emitida para esta peticion: se
			// revocan todas las del usuario.
			await store.deleteUserSessions(username, request.newSession?.hash ?? null);
		} catch (error) {
			request.log.error({ err: error }, 'no se pudieron revocar las sesiones del usuario');
			return reply.code(503).send({ error: 'Base de datos no disponible' });
		}

		return reply.code(204).send();
	});

	/**
	 * Datos de la sesion. Pasa por el hook como cualquier endpoint protegido,
	 * asi que tambien rota el token.
	 */
	app.get('/api/auth/me', async (request): Promise<SessionInfo> => {
		return { username: request.auth?.username ?? '' };
	});

	/** El hook ya consumio el token; aqui solo se confirma la salida. */
	app.post('/api/auth/logout', async (_request, reply) => {
		return reply.code(204).send();
	});
}
