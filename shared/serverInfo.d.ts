/** Vista agregada del ultimo sondeo de un servidor. */

import type { AlertRow } from './alert.js';
import type { ServerPublic } from './server.js';
import type { AppSettings } from './settings.js';
import type { PctProcess } from './snapshot.js';

export interface UsageSnapshotResponse {
	collectedAt: number;
	cpuUser?: number; 
	cpuSystem?: number;
	cpuIdle?: number;
	cpuIo?: number;
	memTotalMb?: number;
	memUsedMb?: number;
}

/** Ultimo sondeo de un servidor, con su configuracion y el historico de uso. */
export interface ServerInfoResponse extends ServerPublic {
	/** Momento de recepcion del ultimo snapshot (hora del servidor); ausente si nunca ha enviado datos. */
	collectedAt?: number;
	reachable: boolean;
	error?: string;
	uptimeSec?: number;
	cores?: number;
	load1?: number;
	load5?: number;
	/** Procesos ejecutandose en el momento del sondeo. */
	procsRunning?: number;
	cpuBusy?: number;
	cpuUser?: number;
	cpuSystem?: number;
	cpuIowait?: number;
	usages: UsageSnapshotResponse[];
	memTotalMb?: number;
	memUsedMb?: number;
	swapTotalMb?: number;
	swapUsedMb?: number;
	diskTotalMb?: number;
	diskUsedMb?: number;
	tcpTotal?: number;
	tcpEstablished?: number;
	/** Top de procesos por CPU del ultimo sondeo. */
	cpuProcesses: PctProcess[];
	/** Top de procesos por RAM del ultimo sondeo. */
	ramProcesses: PctProcess[];
	/** Momento de la ultima recogida de procesos. */
	processesAt?: number;
}

/** Carga inicial del dashboard. */
export interface OverviewResponse {
	/** Un `ServerInfoResponse` por servidor, ordenados por nombre. */
	servers: ServerInfoResponse[];
	/** Alertas que aun no han sido desactivadas, mas recientes primero. */
	alerts: AlertRow[];
	/** Logs persistidos con `read` a `false`. */
	unreadLogs: number;
	/** Configuracion global persistida. */
	settings: AppSettings;
}
