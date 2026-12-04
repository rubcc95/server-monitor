import { httpFetch as fetch } from '$http';
import type { LoginResult } from 'server-monitor-shared';
import { getApiUrl } from './config';

const TOKEN_KEY = 'server-monitor.session-token';
const USER_KEY = 'server-monitor.session-user';

function read(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function write(key: string, value: string | null): void {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {
		// Sin almacenamiento la sesion dura lo que la pestana.
	}
}

async function readError(response: Response): Promise<string> {
	try {
		const body = (await response.json()) as { error?: unknown };
		if (typeof body.error === 'string' && body.error) return body.error;
	} catch {
		// Respuesta sin JSON.
	}
	return `HTTP ${response.status} ${response.statusText}`;
}

/**
 * Sesion del usuario.
 *
 * En web no cambia nada: el token de un solo uso vive aqui y una cola serializa
 * las peticiones. En escritorio el token sigue siendo de esta ventana cuando es
 * la lider; las demas lo reciben del bus y le piden a la lider las peticiones
 * autenticadas.
 */
class Auth {
	token = $state(read(TOKEN_KEY));
	username = $state(read(USER_KEY));
	error = $state<string | null>(null);
	loading = $state(false);
	/** Evita pintar el login mientras se inicializa la coordinacion. */
	ready = $state(__WEB__);

	#queue: Promise<void> = Promise.resolve();

	get authenticated(): boolean {
		return this.username !== null;
	}

	/** En escritorio escucha los cambios de sesion que difunde la lider. */
	async init(): Promise<void> {
		if (__WEB__) {
			this.ready = true;
			return;
		}

		try {
			const { bus } = await import('./bus.svelte');
			bus.setSessionHandler((username) => {
				this.username = username;
			});
			bus.setAuthRpcHandlers({
				login: (username, password) => this.loginLocal(username, password),
				logout: () => this.logoutLocal()
			});
			await bus.ensureStarted();
		} catch {
			// Sin coordinacion disponible se mantiene la sesion de localStorage.
		} finally {
			this.ready = true;
		}
	}

	setToken(token: string): void {
		this.token = token;
		write(TOKEN_KEY, token);
	}

	setSession(token: string, username: string): void {
		this.username = username;
		write(USER_KEY, username);
		this.setToken(token);
		this.#publishSession();
	}

	clear(): void {
		this.token = null;
		this.username = null;
		this.error = null;
		write(TOKEN_KEY, null);
		write(USER_KEY, null);
		this.#publishSession();
	}

	/** La ventana que pasa a ser lider recupera el token que dejo la anterior. */
	reloadTokenFromStorage(): void {
		this.token = read(TOKEN_KEY);
	}

	async login(username: string, password: string): Promise<void> {
		this.loading = true;
		this.error = null;
		try {
			if (__WEB__) {
				await this.loginLocal(username, password);
			} else {
				const { bus } = await import('./bus.svelte');
				if (bus.isLeader) {
					await this.loginLocal(username, password);
				} else {
					const reply = await bus.rpcLogin(username, password);
					if (reply.error) throw new Error(reply.error);
					if (this.username === null) this.username = username;
				}
			}
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
			throw error;
		} finally {
			this.loading = false;
		}
	}

	/** Login real contra el servidor. Solo lo ejecuta la ventana lider. */
	async loginLocal(username: string, password: string): Promise<void> {
		const response = await fetch(`${getApiUrl()}/api/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ username, password })
		});
		if (!response.ok) throw new Error(await readError(response));

		const result = (await response.json()) as LoginResult;
		if (!result.token || !result.username) {
			throw new Error('Respuesta de login invalida');
		}
		this.setSession(result.token, result.username);
	}

	/** Alta de usuario. No inicia sesion: despues hay que hacer login. */
	async signup(username: string, password: string, adminToken: string): Promise<void> {
		this.loading = true;
		this.error = null;
		try {
			const response = await fetch(`${getApiUrl()}/api/auth/signup`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Accept: 'application/json',
					'X-Admin-Token': adminToken
				},
				body: JSON.stringify({ username, password })
			});
			if (!response.ok) throw new Error(await readError(response));
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
			throw error;
		} finally {
			this.loading = false;
		}
	}

	async logout(): Promise<void> {
		if (!__WEB__) {
			try {
				const { bus } = await import('./bus.svelte');
				if (bus.isLeader) {
					await this.logoutLocal();
				} else {
					const reply = await bus.rpcLogout();
					if (reply.error) throw new Error(reply.error);
					if (this.username !== null) this.clear();
				}
			} catch (error) {
				this.error = error instanceof Error ? error.message : String(error);
				throw error;
			}
			return;
		}

		try {
			await this.logoutLocal();
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
			throw error;
		}
	}

	/** Logout real contra el servidor. Solo lo ejecuta la ventana lider. */
	async logoutLocal(): Promise<void> {
		try {
			await this.run((token) =>
				fetch(`${getApiUrl()}/api/auth/logout`, {
					method: 'POST',
					headers: { Authorization: `Bearer ${token}` }
				})
			);
		} catch {
			// Aunque falle, la sesion local se cierra igualmente.
		} finally {
			this.clear();
		}
	}

	/** Reserva la cola de peticiones autenticadas. */
	async acquire(): Promise<() => void> {
		let release!: () => void;
		const next = new Promise<void>((resolve) => {
			release = resolve;
		});
		const previous = this.#queue;
		this.#queue = previous.then(() => next);
		await previous;
		return release;
	}

	/** Ejecuta una peticion autenticada en exclusiva. */
	async run<T>(fn: (token: string) => Promise<T>): Promise<T> {
		const release = await this.acquire();
		try {
			const token = this.token;
			if (!token) throw new Error('Sesion no iniciada');
			return await fn(token);
		} finally {
			release();
		}
	}

	/** Token para abrir el SSE; la cola no se libera hasta `release()`. */
	async takeStreamToken(): Promise<{ token: string; release: () => void }> {
		const release = await this.acquire();
		const token = this.token;
		if (!token) {
			release();
			throw new Error('Sesion no iniciada');
		}
		return { token, release };
	}

	#publishSession(): void {
		if (__WEB__) return;
		void import('./bus.svelte')
			.then(({ bus }) => {
				if (bus.isLeader) bus.publishSession(this.username);
			})
			.catch(() => {});
	}
}

export const auth = new Auth();
