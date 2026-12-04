import { httpFetch as fetch } from '$http';
import type {
	ChangePasswordRequest,
	Log,
	LogDeleteResult,
	LogReadAllResult,
	LogReadResult,
	LogRow,
	ServerCreateRequest,
	ServerCreateResult,
	ServerPublic,
	ServerUpdateRequest,
	SessionInfo
} from 'server-monitor-shared';
import { auth } from '../auth.svelte';
import { getApiUrl } from '../config';

export class ApiError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
	}

	get unauthorized(): boolean {
		return this.status === 401;
	}
}

/**
 * Peticion autenticada en la ventana actual. En escritorio solo la ejecuta la
 * ventana lider; las seguidoras se la piden por el bus.
 */
export async function performRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
	return auth.run(async (token) => {
		const headers = new Headers(init.headers);
		headers.set('Authorization', `Bearer ${token}`);
		headers.set('Accept', 'application/json');
		if (init.body) headers.set('Content-Type', 'application/json');

		const response = await fetch(`${getApiUrl()}${path}`, {
			...init,
			headers
		});

		// El token es de un solo uso: la respuesta trae el siguiente.
		const nextToken = response.headers.get('X-Auth-Token');
		if (nextToken) auth.setToken(nextToken);
		if (response.status === 401) auth.clear();

		const text = await response.text();
		let body: unknown = null;
		if (text) {
			try {
				body = JSON.parse(text) as unknown;
			} catch {
				body = text;
			}
		}

		if (!response.ok) {
			const message =
				typeof body === 'object' && body !== null && 'error' in body
					? String((body as { error: unknown }).error)
					: `HTTP ${response.status} ${response.statusText}`;
			throw new ApiError(response.status, message);
		}

		return body as T;
	});
}

let busModule: Promise<typeof import('../bus.svelte')> | null = null;

function loadBus(): Promise<typeof import('../bus.svelte')> {
	return (busModule ??= import('../bus.svelte'));
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
	if (!__WEB__) {
		const { bus } = await loadBus();
		if (!bus.isLeader) {
			const reply = await bus.rpcRequest(path, init);
			if (reply.error) throw new ApiError(reply.status, reply.error);
			return reply.body as T;
		}
	}

	return performRequest<T>(path, init);
}

export const serverApi = {
	/** Comprueba la sesion; `request` la cierra si el token ya no vale. */
	me(): Promise<SessionInfo> {
		return request<SessionInfo>('/api/auth/me');
	},

	changePassword(input: ChangePasswordRequest): Promise<void> {
		return request<void>('/api/auth/password', {
			method: 'POST',
			body: JSON.stringify(input)
		});
	},

	createServer(input: ServerCreateRequest): Promise<ServerCreateResult> {
		return request<ServerCreateResult>('/api/servers', {
			method: 'POST',
			body: JSON.stringify(input)
		});
	},

	updateServer(serverId: number, input: ServerUpdateRequest): Promise<ServerPublic> {
		return request<ServerPublic>(`/api/servers/${serverId}`, {
			method: 'PUT',
			body: JSON.stringify(input)
		});
	},

	deleteServer(serverId: number): Promise<void> {
		return request<void>(`/api/servers/${serverId}`, { method: 'DELETE' });
	},

	addLog(log: Log): Promise<LogRow> {
		return request<LogRow>('/api/logs', {
			method: 'POST',
			body: JSON.stringify(log)
		});
	},

	listLogs(since: number, limit: number): Promise<LogRow[]> {
		const query = new URLSearchParams({ since: String(since), limit: String(limit) });
		return request<LogRow[]>(`/api/logs?${query}`);
	},

	markAllLogsRead(): Promise<LogReadAllResult> {
		return request<LogReadAllResult>('/api/logs', { method: 'PATCH' });
	},

	setLogRead(id: number, read: boolean): Promise<LogReadResult> {
		return request<LogReadResult>(`/api/logs/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ read })
		});
	},

	deleteLog(id: number): Promise<LogDeleteResult> {
		return request<LogDeleteResult>(`/api/logs/${id}`, { method: 'DELETE' });
	}
};
