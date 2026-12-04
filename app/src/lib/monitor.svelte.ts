import { api } from '$storage';
import { alerts } from './alerts.svelte';
import { ApiError, performRequest } from './api/client';
import { subscribeEvents } from './api/events';
import { auth } from './auth.svelte';
import type { Bus } from './bus.svelte';
import { getApiUrl } from './config';
import { logs } from './logs.svelte';
import {
	notifyAlert,
	notifyLog,
	shouldNotify,
	shouldNotifyAlert,
	shouldSendSystemNotification
} from './notifications';
import { toasts } from './toasts.svelte';
import type {
	AppSettings,
	HistoryPoint,
	OverviewResponse,
	PctProcesses,
	ServerCreateRequest,
	ServerCreateResult,
	ServerEvent,
	ServerInfoResponse,
	ServerPublic,
	ServerUpdateRequest,
	SnapshotRow,
	UsageSnapshotResponse
} from './types';

/** Limite de puntos si aun no ha llegado la configuracion del servidor. */
const FALLBACK_HISTORY_POINTS = 300;

/**
 * Estado global de servidores y snapshots.
 *
 * Todo llega por un unico SSE (`/api/events`): el primer evento (`init`) trae
 * la carga inicial y despues los cambios en vivo. Reconectar equivale a
 * resincronizar, porque cada conexion vuelve a recibir el estado completo.
 */
class Monitor {
	servers = $state<ServerInfoResponse[]>([]);
	history = $state<Record<number, HistoryPoint[]>>({});
	/** Configuracion persistida recibida en el `init` del SSE. */
	settings = $state<AppSettings | null>(null);
	loading = $state(false);
	error = $state<string | null>(null);
	lastTick = $state<number | null>(null);
	/** Hay una conexion SSE activa con el servidor central. */
	eventsConnected = $state(false);

	#pending: Promise<void> | null = null;
	#eventsClose: (() => void) | null = null;
	#eventsKey: string | null = null;
	/** Conexion en curso, mientras no llega el `init`. */
	#connectPromise: Promise<void> | null = null;
	#visibilityHandler: (() => void) | null = null;
	#reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	/** Escritorio: handlers del bus ya registrados. */
	#desktopStarted = false;
	#syncTimer: ReturnType<typeof setTimeout> | null = null;
	#bus: Bus | null = null;
	/** El token ya se recupero para esta legislatura como lider. */
	#leaderTokenLoaded = false;

	load(): Promise<void> {
		if (!__WEB__) return this.#loadDesktop();
		if (!auth.authenticated) {
			this.stopAll();
			return Promise.resolve();
		}
		this.#bindVisibility();
		if (this.#pending !== null) return this.#pending;

		this.loading = true;
		this.#pending = this.#connect()
			.catch((error) => {
				this.error = errorMessage(error);
			})
			.finally(() => {
				this.loading = false;
				this.#pending = null;
			});
		return this.#pending;
	}

	/**
	 * Escritorio: registra los handlers del bus y decide si esta ventana abre
	 * el SSE (lider) o espera los datos de la lider (seguidora).
	 */
	async #loadDesktop(): Promise<void> {
		let bus: Bus;
		try {
			const module = await import('./bus.svelte');
			bus = module.bus;
		} catch (error) {
			this.error = errorMessage(error);
			this.loading = false;
			return;
		}
		this.#bus = bus;

		if (!this.#desktopStarted) {
			this.#desktopStarted = true;
			bus.setMonitorHandlers({
				onInit: (overview, username) => {
					this.#clearSync();
					this.loading = false;
					if (username && auth.username === null) auth.username = username;
					if (overview) this.#applyOverview(overview);
					this.error = null;
				},
				onEvent: (event) => this.#onEvent(event),
				onStatus: (connected, error) => {
					this.eventsConnected = connected;
					this.error = error;
					if (connected) {
						this.loading = false;
						this.#clearSync();
					}
				},
				snapshot: () => this.#snapshot(),
				onBecomeLeader: () => void this.#becomeLeader(),
				onLoseLeadership: () => {
					this.#leaderTokenLoaded = false;
					this.#disconnectEvents();
					this.#clearSync();
				}
			});

			bus.setRequestRpcHandler(async (message) => {
				try {
					const body = await performRequest(message.path ?? '', {
						method: message.method ?? 'GET',
						body: message.body ?? undefined
					});
					return { status: 200, body };
				} catch (error) {
					if (error instanceof ApiError) {
						return { status: error.status, error: error.message };
					}
					return {
						status: 500,
						error: error instanceof Error ? error.message : String(error)
					};
				}
			});
		}

		try {
			await bus.ensureStarted();
		} catch (error) {
			this.error = errorMessage(error);
			this.loading = false;
			return;
		}

		if (!auth.authenticated) return;

		if (bus.isLeader) {
			await this.#becomeLeader();
			return;
		}

		if (this.settings === null) this.loading = true;
		this.#requestSyncLoop();
	}

	/** Esta ventana pasa a ser la lider: recupera el token y abre el SSE. */
	async #becomeLeader(): Promise<void> {
		// Solo se relee el token al pasar a lider: hacerlo en cada `load()`
		// podria recuperar uno ya consumido por una peticion en vuelo.
		if (!this.#leaderTokenLoaded) {
			auth.reloadTokenFromStorage();
		}
		if (!auth.authenticated || !auth.token) return;
		this.#leaderTokenLoaded = true;

		this.#clearSync();
		this.loading = true;
		try {
			await this.#connect();
		} catch (error) {
			this.error = errorMessage(error);
		} finally {
			this.loading = false;
		}
	}

	/** Seguidora: pide el estado completo hasta que la lider conteste. */
	#requestSyncLoop(): void {
		if (this.#syncTimer !== null) return;

		const tick = async (): Promise<void> => {
			if (this.eventsConnected) {
				this.#syncTimer = null;
				return;
			}
			const bus = this.#bus;
			if (!bus || bus.isLeader) {
				this.#syncTimer = null;
				return;
			}
			bus.requestSync();
			this.#syncTimer = setTimeout(() => void tick(), 1500);
		};

		this.#syncTimer = setTimeout(() => void tick(), 500);
	}

	#clearSync(): void {
		if (this.#syncTimer !== null) {
			clearTimeout(this.#syncTimer);
			this.#syncTimer = null;
		}
	}

	/** Estado completo que la lider reparte a las seguidoras. */
	#snapshot(): { overview: OverviewResponse | null; username: string | null } {
		const settings = this.settings;
		if (!settings) return { overview: null, username: auth.username };

		return {
			overview: {
				servers: this.servers,
				alerts: alerts.active,
				unreadLogs: logs.unread,
				settings
			},
			username: auth.username
		};
	}

	/** Al volver a primer plano se recupera lo que el SSE pudiera haber perdido. */
	#bindVisibility(): void {
		if (this.#visibilityHandler !== null) return;

		this.#visibilityHandler = () => {
			if (document.visibilityState !== 'visible') return;
			void this.#resync();
		};
		document.addEventListener('visibilitychange', this.#visibilityHandler);
	}

	/**
	 * Abre el SSE si hace falta. La conexion se rehace cuando cambia la URL o
	 * el usuario, y tras cualquier corte: cada conexion consume un token nuevo.
	 * Resuelve cuando llega el `init` con la carga inicial.
	 */
	#connect(): Promise<void> {
		if (!auth.authenticated || (!__WEB__ && !auth.token)) {
			if (!__WEB__ && auth.authenticated) auth.clear();
			this.#disconnectEvents();
			return Promise.resolve();
		}

		const key = `${getApiUrl()}|${auth.username ?? ''}`;
		if (this.#eventsClose !== null && this.#eventsKey === key) return Promise.resolve();
		if (this.#connectPromise !== null && this.#eventsKey === key) return this.#connectPromise;

		this.#disconnectEvents();
		this.#eventsKey = key;
		const connectKey = key;

		const connecting = new Promise<void>((resolve, reject) => {
			void subscribeEvents({
				onInit: (event) => {
					if (this.#eventsKey !== connectKey) {
						resolve();
						return;
					}
					this.#connectPromise = null;
					this.eventsConnected = true;
					if (event.overview) this.#applyOverview(event.overview);
					this.error = event.error ?? null;
					if (!__WEB__) {
						this.#bus?.publishInit();
						this.#bus?.publishStatus(true, this.error);
					}
					resolve();
				},
				onError: () => {
					this.eventsConnected = false;
					this.#eventsClose = null;
					if (!__WEB__) this.#bus?.publishStatus(false, this.error);
					if (this.#eventsKey !== connectKey) return;
					this.#scheduleReconnect();
				},
				onEvent: (event) => {
					this.#onEvent(event);
					if (!__WEB__) this.#bus?.publishEvent(event);
				}
			})
				.then((close) => {
					if (this.#eventsKey !== connectKey || !auth.authenticated) {
						close();
						return;
					}
					this.#eventsClose = close;
				})
				.catch((error) => {
					if (this.#eventsKey !== connectKey) {
						resolve();
						return;
					}
					this.#connectPromise = null;
					this.eventsConnected = false;
					if (!__WEB__) this.#bus?.publishStatus(false, errorMessage(error));
					if (auth.authenticated) {
						// Un token caducado debe cerrar la sesion en vez de dejar
						// la app reintentando el SSE en bucle.
						void this.#verifySession();
						this.#scheduleReconnect();
						reject(error);
					} else {
						resolve();
					}
				});
		});

		this.#connectPromise = connecting;
		return connecting;
	}

	/** Fuerza una reconexion: el `init` reemplaza el estado completo. */
	async #resync(): Promise<void> {
		if (!auth.authenticated) return;

		// Una seguidora no abre su propio SSE: pide el estado a la lider.
		if (!__WEB__ && !this.#bus?.isLeader) {
			this.#bus?.requestSync();
			return;
		}

		this.#disconnectEvents();
		try {
			await this.#connect();
		} catch (error) {
			this.error = errorMessage(error);
		}
	}

	#scheduleReconnect(): void {
		if (this.#reconnectTimer !== null || !auth.authenticated) return;
		this.#reconnectTimer = setTimeout(() => {
			this.#reconnectTimer = null;
			void this.#connect().catch(() => {});
		}, 5000);
	}

	/**
	 * Comprueba la sesion cuando el SSE no puede abrirse. Si el token caduco,
	 * `request` la cierra y la app vuelve al login; si fue un fallo de red,
	 * se ignora y la reconexion programada se encarga.
	 */
	async #verifySession(): Promise<void> {
		try {
			await api.me();
		} catch {
			// Sin sesion no hay nada mas que hacer aqui.
		}
	}

	#disconnectEvents(): void {
		if (this.#reconnectTimer !== null) {
			clearTimeout(this.#reconnectTimer);
			this.#reconnectTimer = null;
		}
		this.#eventsClose?.();
		this.#eventsClose = null;
		this.#eventsKey = null;
		this.#connectPromise = null;
		this.eventsConnected = false;
	}

	/** Reemplaza el estado completo con la carga inicial del servidor. */
	#applyOverview(data: OverviewResponse): void {
		const history: Record<number, HistoryPoint[]> = {};

		for (const server of data.servers) {
			history[server.id] = usagesToHistory(server.usages, data.settings.historyPoints);
		}

		this.settings = data.settings;
		this.servers = data.servers;
		this.history = history;
		this.lastTick = lastTickOf(data.servers);
		alerts.setActive(data.alerts);
		logs.setUnread(data.unreadLogs);
	}

	#onEvent(event: ServerEvent): void {
		switch (event.event) {
			case 'server-change':
				this.#applyServerChange(event.info);
				break;
			case 'server-delete':
				this.#applyServerDelete(event.serverId);
				break;
			case 'snapshot':
				this.#applySnapshot(event.snapshot, event.processes);
				break;
			case 'log':
				logs.push(event);
				if (
					(event.mode === 'error' || event.mode === 'warn') &&
					shouldNotify(event)
				) {
					toasts.push(event);
					if (shouldSendSystemNotification()) void notifyLog(event);
				}
				break;
			case 'log-read':
				logs.applyRead(event.id, event.read, event.unread);
				break;
			case 'log-read-all':
				logs.applyReadAll(event.unread);
				break;
			case 'log-delete':
				logs.applyDelete(event.id, event.unread);
				break;
			case 'alert':
				alerts.push(event);
				toasts.pushAlert(event);
				if (shouldSendSystemNotification() && shouldNotifyAlert(event)) void notifyAlert(event);
				break;
			case 'alert-deactivated':
				alerts.deactivate(event.alertId);
				break;
		}
	}

	/** Alta o edicion: reemplaza la ficha completa del servidor. */
	#applyServerChange(info: ServerInfoResponse): void {
		const servers = this.servers.slice();
		const index = servers.findIndex((server) => server.id === info.id);
		if (index === -1) servers.push(info);
		else servers[index] = info;
		servers.sort((a, b) => a.name.localeCompare(b.name));

		this.servers = servers;
		this.history = {
			...this.history,
			[info.id]: usagesToHistory(
				info.usages,
				this.settings?.historyPoints ?? FALLBACK_HISTORY_POINTS
			)
		};
		this.lastTick = lastTickOf(servers);
	}

	#applyServerDelete(id: number): void {
		this.servers = this.servers.filter((server) => server.id !== id);

		if (id in this.history) {
			const history = { ...this.history };
			delete history[id];
			this.history = history;
		}
		this.lastTick = lastTickOf(this.servers);
	}

	/** Un sondeo nuevo: actualiza la ficha, el historico y los procesos. */
	#applySnapshot(snapshot: SnapshotRow, processes?: PctProcesses): void {
		const index = this.servers.findIndex((server) => server.id === snapshot.serverId);
		if (index === -1) {
			// Servidor desconocido (alta perdida): se resincroniza el estado.
			void this.#resync();
			return;
		}

		const current = this.servers[index]!;
		const usages = [...current.usages];
		const point = usageOf(snapshot);
		const last = usages[usages.length - 1];
		const historyPoints = this.settings?.historyPoints ?? FALLBACK_HISTORY_POINTS;

		if (last?.collectedAt === point.collectedAt) usages[usages.length - 1] = point;
		else usages.push(point);
		while (usages.length > historyPoints) usages.shift();

		const updated: ServerInfoResponse = {
			...current,
			collectedAt: snapshot.collectedAt,
			reachable: snapshot.reachable,
			error: snapshot.error,
			uptimeSec: snapshot.uptimeSec,
			cores: snapshot.cores,
			load1: snapshot.load1,
			load5: snapshot.load5,
			procsRunning: snapshot.procsRunning,
			cpuBusy: snapshot.cpuBusy,
			cpuUser: snapshot.cpuUser,
			cpuSystem: snapshot.cpuSystem,
			cpuIowait: snapshot.cpuIowait,
			memTotalMb: snapshot.memTotalMb,
			memUsedMb: snapshot.memUsedMb,
			swapTotalMb: snapshot.swapTotalMb,
			swapUsedMb: snapshot.swapUsedMb,
			diskTotalMb: snapshot.diskTotalMb,
			diskUsedMb: snapshot.diskUsedMb,
			tcpTotal: snapshot.tcpTotal,
			tcpEstablished: snapshot.tcpEstablished,
			usages
		};

		if (processes) {
			updated.cpuProcesses = processes.cpu;
			updated.ramProcesses = processes.ram;
			updated.processesAt = snapshot.collectedAt;
		} else if (!snapshot.reachable) {
			// Caida: no se conservan los procesos del ultimo sondeo valido.
			updated.cpuProcesses = [];
			updated.ramProcesses = [];
			updated.processesAt = undefined;
		}

		const servers = this.servers.slice();
		servers[index] = updated;
		this.servers = servers;
		this.history = {
			...this.history,
			[snapshot.serverId]: appendPoint(
				this.history[snapshot.serverId] ?? [],
				snapshot,
				historyPoints
			)
		};
		this.lastTick =
			this.lastTick === null ? snapshot.collectedAt : Math.max(this.lastTick, snapshot.collectedAt);
	}

	stopAll(): void {
		if (!__WEB__) {
			this.#clearSync();
			this.#disconnectEvents();
			return;
		}

		this.#disconnectEvents();
		if (this.#visibilityHandler !== null) {
			document.removeEventListener('visibilitychange', this.#visibilityHandler);
			this.#visibilityHandler = null;
		}
	}

	/** Descarta el estado al cerrar sesion. */
	reset(): void {
		this.#leaderTokenLoaded = false;
		this.stopAll();
		this.servers = [];
		this.history = {};
		this.settings = null;
		this.lastTick = null;
		this.error = null;
		alerts.setActive([]);
		logs.clear();
		logs.setUnread(0);
	}

	async addServer(input: ServerCreateRequest): Promise<ServerCreateResult> {
		const result = await api.createServer(input);
		await this.#reload();
		return result;
	}

	async updateServer(id: number, input: ServerUpdateRequest): Promise<ServerPublic> {
		const updated = await api.updateServer(id, input);
		await this.#reload();
		return updated;
	}

	async removeServer(id: number): Promise<void> {
		await api.deleteServer(id);
		this.#applyServerDelete(id);
		await this.#reload();
	}

	async #reload(): Promise<void> {
		if (!__WEB__ && !this.#bus?.isLeader) return;
		await this.#resync();
	}
}

function clampPct(value: number): number {
	return Math.min(100, Math.max(0, value));
}

/** Punto de uso equivalente al que compone `buildServerInfo` en el servidor. */
function usageOf(snapshot: SnapshotRow): UsageSnapshotResponse {
	const idle =
		snapshot.cpuBusy === undefined || snapshot.cpuIowait === undefined
			? undefined
			: clampPct(100 - snapshot.cpuBusy - snapshot.cpuIowait);

	return {
		collectedAt: snapshot.collectedAt,
		cpuUser: snapshot.cpuUser,
		cpuSystem: snapshot.cpuSystem,
		cpuIdle: idle,
		cpuIo: snapshot.cpuIowait,
		memTotalMb: snapshot.memTotalMb,
		memUsedMb: snapshot.memUsedMb
	};
}

function usageToPoint(usage: UsageSnapshotResponse): HistoryPoint {
	const cpu =
		usage.cpuIdle == null || usage.cpuIo == null
			? null
			: Math.max(0, 100 - usage.cpuIdle - usage.cpuIo);
	const mem =
		usage.memTotalMb && usage.memUsedMb != null
			? clampPct((usage.memUsedMb / usage.memTotalMb) * 100)
			: null;
	return { t: usage.collectedAt, cpu, mem };
}

function usagesToHistory(usages: UsageSnapshotResponse[], points: number): HistoryPoint[] {
	return usages.map(usageToPoint).slice(-points);
}

function appendPoint(points: HistoryPoint[], row: SnapshotRow, limit: number): HistoryPoint[] {
	const last = points[points.length - 1];
	if (last?.t === row.collectedAt) return points;

	const cpu = row.reachable && row.cpuBusy !== undefined ? row.cpuBusy : null;
	const mem =
		row.reachable && row.memTotalMb && row.memUsedMb != null
			? clampPct((row.memUsedMb / row.memTotalMb) * 100)
			: null;

	return [...points, { t: row.collectedAt, cpu, mem }].slice(-limit);
}

function lastTickOf(servers: ServerInfoResponse[]): number | null {
	return servers.reduce<number | null>(
		(newest, server) =>
			server.collectedAt === undefined
				? newest
				: newest === null || server.collectedAt > newest
					? server.collectedAt
					: newest,
		null
	);
}

export const monitor = new Monitor();

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
