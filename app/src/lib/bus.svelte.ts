import type { OverviewResponse, ServerEvent } from 'server-monitor-shared';
import { invoke } from '@tauri-apps/api/core';
import { emit, emitTo, listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { ScreensSnapshot } from './screens.types';

/*
 * Bus entre las ventanas del escritorio.
 *
 * Solo existe fuera de la build web. Una ventana es la lider (la decide Rust):
 * es la unica que abre el SSE y hace peticiones al servidor. Las demas reciben
 * los mismos datos por eventos de Tauri y le piden las peticiones autenticadas.
 */

type InitMessage = {
	type: 'init';
	from: string;
	term: number;
	seq: number;
	overview: OverviewResponse | null;
	username: string | null;
};

type EventMessage = {
	type: 'event';
	from: string;
	term: number;
	seq: number;
	event: ServerEvent;
};

type StatusMessage = {
	type: 'status';
	from: string;
	term: number;
	seq: number;
	connected: boolean;
	error: string | null;
};

type SessionMessage = {
	type: 'session';
	from: string;
	term: number;
	seq: number;
	username: string | null;
};

type SyncMessage = {
	type: 'sync-request';
	from: string;
	term: number;
};

type RpcMessage = {
	type: 'rpc';
	from: string;
	term: number;
	id: string;
	kind: 'request' | 'login' | 'logout';
	method?: string;
	path?: string;
	body?: string | null;
	username?: string;
	password?: string;
};

export type RpcReply = {
	type: 'rpc-reply';
	to: string;
	id: string;
	status: number;
	body?: unknown;
	error?: string;
};

type BusMessage =
	| InitMessage
	| EventMessage
	| StatusMessage
	| SessionMessage
	| SyncMessage
	| RpcMessage
	| RpcReply;

type MonitorHandlers = {
	onInit(overview: OverviewResponse | null, username: string | null): void;
	onEvent(event: ServerEvent): void;
	onStatus(connected: boolean, error: string | null): void;
	snapshot(): { overview: OverviewResponse | null; username: string | null };
	onBecomeLeader(): void;
	onLoseLeadership(): void;
};

export type RpcResult = {
	status: number;
	body?: unknown;
	error?: string;
};

type AuthRpcHandlers = {
	login?: (username: string, password: string) => Promise<void>;
	logout?: () => Promise<void>;
};

type RequestRpcHandler = (message: RpcMessage) => Promise<RpcResult>;

type Pending = {
	resolve(reply: RpcReply): void;
	reject(error: Error): void;
	timer: ReturnType<typeof setTimeout>;
};

/** Emite por el bus sin dejar promesas rechazadas sin manejar. */
function publish(target: string | null, message: BusMessage): void {
	const result = target
		? emitTo(target, 'screen-bus', message)
		: emit('screen-bus', message);
	void result.catch(() => {});
}

export class Bus {
	label = '';
	leader = '';
	term = 0;
	/** Secuencia de los mensajes que emite esta ventana como lider. */
	seq = 0;
	/** Ultima secuencia aplicada como seguidora. */
	lastSeq = 0;
	isLeader = $state(false);

	#started = false;
	#starting: Promise<void> | null = null;
	#unlistenLeader: UnlistenFn | null = null;
	#unlistenBus: UnlistenFn | null = null;
	#monitor: MonitorHandlers | null = null;
	#session: ((username: string | null) => void) | null = null;
	#authRpc: AuthRpcHandlers = {};
	#requestRpc: RequestRpcHandler | null = null;
	#pending = new Map<string, Pending>();
	#syncSoon: ReturnType<typeof setTimeout> | null = null;

	async ensureStarted(): Promise<void> {
		if (this.#started) return;
		if (this.#starting) return this.#starting;

		this.#starting = (async () => {
			this.label = getCurrentWindow().label;
			this.#unlistenLeader = await listen<{ leader: string; term: number }>(
				'screens:leader',
				(event) => this.#applyLeader(event.payload.leader, event.payload.term)
			);
			this.#unlistenBus = await listen<BusMessage>('screen-bus', (event) =>
				this.#onMessage(event.payload)
			);
			const snapshot = await invoke<ScreensSnapshot>('screens_me');
			this.#applyLeader(snapshot.leader, snapshot.term);
			this.#started = true;
		})();

		try {
			await this.#starting;
		} finally {
			this.#starting = null;
		}
	}

	setMonitorHandlers(handlers: MonitorHandlers): void {
		this.#monitor = handlers;
	}

	setSessionHandler(handler: (username: string | null) => void): void {
		this.#session = handler;
	}

	setAuthRpcHandlers(handlers: AuthRpcHandlers): void {
		this.#authRpc = handlers;
	}

	setRequestRpcHandler(handler: RequestRpcHandler): void {
		this.#requestRpc = handler;
	}

	/** El lider difunde el estado completo tras conectar con el servidor. */
	publishInit(): void {
		if (!this.isLeader) return;
		const snapshot = this.#monitor?.snapshot();
		if (!snapshot?.overview) return;
		this.seq += 1;
		publish(null, this.#initMessage(snapshot, this.seq));
	}

	publishEvent(event: ServerEvent): void {
		if (!this.isLeader) return;
		this.seq += 1;
		const message: EventMessage = {
			type: 'event',
			from: this.label,
			term: this.term,
			seq: this.seq,
			event
		};
		publish(null, message);
	}

	publishStatus(connected: boolean, error: string | null): void {
		if (!this.isLeader) return;
		this.seq += 1;
		const message: StatusMessage = {
			type: 'status',
			from: this.label,
			term: this.term,
			seq: this.seq,
			connected,
			error
		};
		publish(null, message);
	}

	publishSession(username: string | null): void {
		if (!this.isLeader) return;
		this.seq += 1;
		const message: SessionMessage = {
			type: 'session',
			from: this.label,
			term: this.term,
			seq: this.seq,
			username
		};
		publish(null, message);
	}

	requestSync(): void {
		if (this.isLeader || !this.leader) return;
		const message: SyncMessage = {
			type: 'sync-request',
			from: this.label,
			term: this.term
		};
		publish(this.leader, message);
	}

	async rpcRequest(path: string, init: RequestInit): Promise<RpcReply> {
		return this.#rpcCall({
			kind: 'request',
			method: init.method ?? 'GET',
			path,
			body: typeof init.body === 'string' ? init.body : null
		});
	}

	async rpcLogin(username: string, password: string): Promise<RpcReply> {
		return this.#rpcCall({ kind: 'login', username, password });
	}

	async rpcLogout(): Promise<RpcReply> {
		return this.#rpcCall({ kind: 'logout' });
	}

	stop(): void {
		this.#unlistenLeader?.();
		this.#unlistenBus?.();
		this.#unlistenLeader = null;
		this.#unlistenBus = null;
		this.#rejectPending('Bus detenido');
		if (this.#syncSoon) {
			clearTimeout(this.#syncSoon);
			this.#syncSoon = null;
		}
		this.#started = false;
	}

	#applyLeader(leader: string, term: number): void {
		if (term < this.term) return;

		const changed = leader !== this.leader || term !== this.term;
		const wasLeader = this.isLeader;
		this.leader = leader;
		this.term = term;
		this.isLeader = leader === this.label;

		// Cada legislatura reinicia la numeracion del lider: no se pueden
		// comparar secuencias entre lideres distintos.
		if (changed) this.lastSeq = 0;

		if (this.isLeader && !wasLeader) {
			this.seq = 0;
			this.lastSeq = 0;
			this.#monitor?.onBecomeLeader();
			return;
		}

		if (!this.isLeader && wasLeader) {
			this.#monitor?.onLoseLeadership();
			this.#rejectPending('Cambio de lider');
		}

		if (!this.isLeader) this.#requestSyncSoon();
	}

	#requestSyncSoon(): void {
		if (this.#syncSoon) return;
		this.#syncSoon = setTimeout(() => {
			this.#syncSoon = null;
			this.requestSync();
		}, 300);
	}

	#onMessage(message: BusMessage): void {
		if (message.type === 'rpc-reply') {
			if (message.to !== this.label) return;
			this.#resolveReply(message);
			return;
		}

		if (message.from === this.label) return;
		if (message.term !== this.term) return;

		switch (message.type) {
			case 'init':
				this.lastSeq = Math.max(this.lastSeq, message.seq);
				this.#monitor?.onInit(message.overview, message.username);
				break;
			case 'event':
				if (message.seq <= this.lastSeq) return;
				if (message.seq !== this.lastSeq + 1) this.requestSync();
				this.lastSeq = message.seq;
				this.#monitor?.onEvent(message.event);
				break;
			case 'status':
				this.lastSeq = Math.max(this.lastSeq, message.seq);
				this.#monitor?.onStatus(message.connected, message.error);
				break;
			case 'session':
				this.lastSeq = Math.max(this.lastSeq, message.seq);
				this.#session?.(message.username);
				break;
			case 'sync-request':
				if (this.isLeader) this.#sendInitTo(message.from);
				break;
			case 'rpc':
				if (this.isLeader) void this.#handleRpc(message);
				break;
		}
	}

	#initMessage(
		snapshot: { overview: OverviewResponse | null; username: string | null },
		seq: number
	): InitMessage {
		return {
			type: 'init',
			from: this.label,
			term: this.term,
			seq,
			overview: snapshot.overview,
			username: snapshot.username
		};
	}

	#sendInitTo(to: string): void {
		const snapshot = this.#monitor?.snapshot();
		if (!snapshot?.overview) return;
		publish(to, this.#initMessage(snapshot, this.seq));
	}

	async #handleRpc(message: RpcMessage): Promise<void> {
		let result: RpcResult;
		try {
			if (message.kind === 'request') {
				const handler = this.#requestRpc;
				if (!handler) throw new Error('El lider aun no esta preparado');
				result = await handler(message);
			} else if (message.kind === 'login') {
				const login = this.#authRpc.login;
				if (!login) throw new Error('El lider aun no esta preparado');
				await login(message.username ?? '', message.password ?? '');
				result = { status: 200 };
			} else if (message.kind === 'logout') {
				const logout = this.#authRpc.logout;
				if (!logout) throw new Error('El lider aun no esta preparado');
				await logout();
				result = { status: 204 };
			} else {
				result = { status: 400, error: 'RPC desconocida' };
			}
		} catch (error) {
			result = {
				status: 500,
				error: error instanceof Error ? error.message : String(error)
			};
		}

		const reply: RpcReply = {
			type: 'rpc-reply',
			to: message.from,
			id: message.id,
			...result
		};
		publish(message.from, reply);
	}

	#rpcCall(payload: Omit<RpcMessage, 'type' | 'from' | 'id' | 'term'>): Promise<RpcReply> {
		if (this.isLeader) return Promise.reject(new Error('Esta ventana es el lider'));
		if (!this.leader) return Promise.reject(new Error('No hay ventana lider'));

		const id = crypto.randomUUID();
		return new Promise<RpcReply>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#pending.delete(id);
				reject(new Error('El lider no responde'));
			}, 20_000);

			this.#pending.set(id, { resolve, reject, timer });

			const message: RpcMessage = {
				...payload,
				type: 'rpc',
				from: this.label,
				term: this.term,
				id
			};

			void emitTo(this.leader, 'screen-bus', message).catch((error: unknown) => {
				const pending = this.#pending.get(id);
				if (!pending) return;
				clearTimeout(pending.timer);
				this.#pending.delete(id);
				pending.reject(error instanceof Error ? error : new Error(String(error)));
			});

		});
	}

	#resolveReply(reply: RpcReply): void {
		const pending = this.#pending.get(reply.id);
		if (!pending) return;
		clearTimeout(pending.timer);
		this.#pending.delete(reply.id);
		pending.resolve(reply);
	}

	#rejectPending(message: string): void {
		for (const pending of this.#pending.values()) {
			clearTimeout(pending.timer);
			pending.reject(new Error(message));
		}
		this.#pending.clear();
	}
}

export const bus = new Bus();
