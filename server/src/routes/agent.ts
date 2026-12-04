import type { FastifyInstance } from 'fastify';
import type {
	AccProcess,
	AgentHeartbeatResponse,
	AgentSnapshotResponse,
	PctProcess,
	Processes,
	SnapshotInput,
	StampedSnapshot
} from 'server-monitor-shared';
import type { CpuTracker } from '../cpuTracker.js';
import { isAgentStale } from '../agentHealth.js';
import type { EventHub } from '../events.js';
import type { ProcessTracker } from '../processTracker.js';
import type { ServerMonitor } from '../serverMonitor.js';
import { loadServerInfo } from '../services/serverInfo.js';
import type { ServerRow, Store } from '../store.js';
import type { ThresholdAlerts } from '../thresholdAlerts.js';

/**
 * Endpoints del agente Daemon. El agente inicia siempre la conexion y usa la
 * misma sesion de un solo uso que el resto de la API; el auto-registro liga la
 * sesion a su servidor.
 */

const NUMBER_FIELDS = [
	'uptimeSec',
	'cores',
	'load1',
	'load5',
	'procsRunning',
	'procsTotal',
	'cpuBusy',
	'cpuUser',
	'cpuSystem',
	'cpuIowait',
	'cpuUserJiffies',
	'cpuSystemJiffies',
	'cpuIdleJiffies',
	'cpuIowaitJiffies',
	'cpuTotalJiffies',
	'memTotalMb',
	'memUsedMb',
	'swapTotalMb',
	'swapUsedMb',
	'diskTotalMb',
	'diskUsedMb',
	'tcpTotal',
	'tcpEstablished'
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Las metricas ausentes o invalidas quedan fuera del payload. */
function optionalNumber(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optionalString(value: unknown): string | undefined {
	return typeof value === 'string' ? value : undefined;
}

function normalizePctProcesses(value: unknown): PctProcess[] {
	if (!Array.isArray(value)) return [];
	const result: PctProcess[] = [];
	for (const item of value) {
		if (!isRecord(item)) continue;
		const pid = optionalNumber(item.pid);
		const pct = optionalNumber(item.pct);
		if (pid === undefined || pct === undefined) continue;
		result.push({
			user: typeof item.user === 'string' ? item.user : '',
			pid,
			pct: Math.min(100, Math.max(0, pct)),
			command: typeof item.command === 'string' ? item.command : ''
		});
	}
	return result.slice(0, 10);
}

function normalizeAccProcesses(value: unknown): AccProcess[] {
	if (!Array.isArray(value)) return [];
	const result: AccProcess[] = [];
	for (const item of value) {
		if (!isRecord(item)) continue;
		const pid = optionalNumber(item.pid);
		const cpu = optionalNumber(item.cpu);
		const ram = optionalNumber(item.ram);
		if (pid === undefined || cpu === undefined || ram === undefined) continue;
		result.push({
			user: typeof item.user === 'string' ? item.user : '',
			pid,
			startTime: optionalNumber(item.startTime),
			cpu: Math.max(0, cpu),
			ram: Math.max(0, ram),
			command: typeof item.command === 'string' ? item.command : ''
		});
	}
	return result;
}

function normalizeProcesses(value: unknown): Processes | undefined {
	if (!isRecord(value)) return undefined;
	if (value.type === 'pct') {
		return {
			type: 'pct',
			cpu: normalizePctProcesses(value.cpu),
			ram: normalizePctProcesses(value.ram)
		};
	}
	if (value.type === 'acc') {
		return { type: 'acc', processes: normalizeAccProcesses(value.processes) };
	}
	return undefined;
}

/**
 * Normaliza el snapshot del agente: exige los campos imprescindibles y deja
 * fuera cualquier metrica ausente o con tipo incorrecto.
 */
function normalizeSnapshot(body: unknown): SnapshotInput | null {
	if (!isRecord(body)) return null;
	if (typeof body.reachable !== 'boolean') return null;

	const data: Record<string, unknown> = {
		reachable: body.reachable
	};
	for (const field of NUMBER_FIELDS) data[field] = optionalNumber(body[field]);
	data.error = optionalString(body.error);
	const processes = normalizeProcesses(body.processes);
	if (processes) data.processes = processes;
	return data as unknown as SnapshotInput;
}

/**
 * Servidor vinculado a la sesion del agente. Devuelve un error si la sesion no
 * esta ligada a ningun servidor (el agente debe registrarse antes).
 */
async function resolveAgentServer(
	serverId: number | null | undefined,
	store: Store
): Promise<{ server: ServerRow } | { error: string }> {
	if (!serverId) return { error: 'La sesion no esta asociada a ningun servidor' };
	const server = await store.getServer(serverId);
	if (!server) return { error: 'Servidor no encontrado' };
	if (server.kind !== 'daemon') return { error: 'La sesion no pertenece a un servidor Daemon' };
	return { server };
}

export function registerAgentRoutes(
	app: FastifyInstance,
	deps: {
		store: Store;
		cpuTracker: CpuTracker;
		processTracker: ProcessTracker;
		serverMonitor: ServerMonitor;
		thresholdAlerts: ThresholdAlerts;
		events: EventHub;
	}
): void {
	const { store, cpuTracker, processTracker, serverMonitor, thresholdAlerts, events } = deps;

	app.post<{ Body: unknown }>('/api/agent/snapshots', async (request, reply) => {
		const resolved = await resolveAgentServer(request.auth?.serverId, store);
		if ('error' in resolved) return reply.code(401).send({ error: resolved.error });
		const server = resolved.server;

		const snapshot = normalizeSnapshot(request.body);
		if (!snapshot) {
			return reply.code(400).send({ error: 'Snapshot invalido: falta reachable' });
		}

		// La hora la pone el servidor al recibir el snapshot, nunca el agente.
		const stamped: StampedSnapshot = { ...snapshot, collectedAt: Date.now() };
		const withCpu = cpuTracker.apply(server.id, stamped);
		const normalized = processTracker.apply(server.id, withCpu);
		const rowId = await store.insertSnapshot(server.id, normalized);
		await store.touchServer(server.id);
		await serverMonitor.touch(server, normalized.reachable);
		await thresholdAlerts.check(server, normalized);

		const { processes, ...rest } = normalized;
		events.publish({
			event: 'snapshot',
			snapshot: { ...rest, id: rowId, serverId: server.id },
			processes: processes?.type === 'pct' ? processes : undefined
		});

		const response: AgentSnapshotResponse = {
			ok: true,
			intervalSec: server.intervalSec,
			heartbeatSec: server.heartbeatSec
		};
		return response;
	});

	/**
	 * Latido del agente: confirma que sigue vivo sin enviar snapshot. Renueva
	 * `last_seen_at` y rearma el vigilante; no escribe en `snapshots` ni
	 * difunde un evento salvo que sea una recuperacion.
	 */
	app.post('/api/agent/heartbeat', async (request, reply) => {
		const resolved = await resolveAgentServer(request.auth?.serverId, store);
		if ('error' in resolved) return reply.code(401).send({ error: resolved.error });
		const server = resolved.server;

		// Si el latido llega tras un silencio superior al permitido, es una
		// recuperacion: hay que refrescar la ficha, no solo la alerta.
		const recovered = isAgentStale(server, Date.now());

		await store.touchServer(server.id);
		await serverMonitor.touch(server, true);

		if (recovered) {
			try {
				const info = await loadServerInfo(store, server, undefined, true);
				events.publish({ event: 'server-change', info });
			} catch (error) {
				console.error(`[agent] no se pudo publicar la recuperacion de ${server.id}:`, error);
			}
		}

		const response: AgentHeartbeatResponse = {
			ok: true,
			intervalSec: server.intervalSec,
			heartbeatSec: server.heartbeatSec
		};
		return response;
	});
}
