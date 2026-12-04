import type {
	ServerInfoResponse,
	ServerPublic,
	SnapshotRow,
	UsageSnapshotResponse
} from 'server-monitor-shared';
import { isAgentStale } from '../agentHealth.js';
import type { ProcessSnapshotRow } from '../store.js';

function clampPct(value: number): number {
	return Math.min(100, Math.max(0, value));
}

/**
 * `cpuIdle` es el tiempo que no esta ocupado ni esperando E/S. Como no se
 * persiste el porcentaje de idle, se deriva de `cpuBusy` y `cpuIowait`.
 */
function idleOf(row: SnapshotRow): number | undefined {
	if (row.cpuBusy === undefined || row.cpuIowait === undefined) return undefined;
	return clampPct(100 - row.cpuBusy - row.cpuIowait);
}

function usageOf(row: SnapshotRow): UsageSnapshotResponse {
	return {
		collectedAt: row.collectedAt,
		cpuUser: row.cpuUser,
		cpuSystem: row.cpuSystem,
		cpuIdle: idleOf(row),
		cpuIo: row.cpuIowait,
		memTotalMb: row.memTotalMb,
		memUsedMb: row.memUsedMb
	};
}

/**
 * Combina la configuracion del servidor con su ultimo snapshot, el historico
 * de uso y los ultimos procesos conocidos.
 */
export function buildServerInfo(
	server: ServerPublic,
	latest: SnapshotRow | null,
	history: SnapshotRow[],
	processes: ProcessSnapshotRow | null,
	now = Date.now(),
	reachableOverride?: boolean
): ServerInfoResponse {
	const cpuProcesses = processes?.cpuProcesses ?? [];
	const ramProcesses = processes?.ramProcesses ?? [];
	const processesAt = processes?.collectedAt;

	if (!latest) {
		return {
			...server,
			reachable: reachableOverride ?? false,
			usages: [],
			cpuProcesses: reachableOverride === false ? [] : cpuProcesses,
			ramProcesses: reachableOverride === false ? [] : ramProcesses,
			processesAt: reachableOverride === false ? undefined : processesAt
		};
	}

	const reachable =
		reachableOverride ?? (latest.reachable && !isAgentStale(server, now));
	const usages = history.length > 0 ? history.map(usageOf) : [usageOf(latest)];

	if (!reachable) {
		// Caida: la ficha queda sin metricas y el historico conserva un hueco.
		return {
			...server,
			collectedAt: latest.collectedAt,
			reachable: false,
			usages,
			cpuProcesses: [],
			ramProcesses: []
		};
	}

	return {
		...server,
		collectedAt: latest.collectedAt,
		reachable: true,
		error: latest.error,
		uptimeSec: latest.uptimeSec,
		cores: latest.cores,
		load1: latest.load1,
		load5: latest.load5,
		procsRunning: latest.procsRunning,
		cpuBusy: latest.cpuBusy,
		cpuUser: latest.cpuUser,
		cpuSystem: latest.cpuSystem,
		cpuIowait: latest.cpuIowait,
		usages,
		memTotalMb: latest.memTotalMb,
		memUsedMb: latest.memUsedMb,
		swapTotalMb: latest.swapTotalMb,
		swapUsedMb: latest.swapUsedMb,
		diskTotalMb: latest.diskTotalMb,
		diskUsedMb: latest.diskUsedMb,
		tcpTotal: latest.tcpTotal,
		tcpEstablished: latest.tcpEstablished,
		cpuProcesses,
		ramProcesses,
		processesAt
	};
}
