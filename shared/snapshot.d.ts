/** Metricas crudas, procesos y sondeos que envia cada servidor. */

export interface DiskUsage {
	sizeMb: number;
	usedMb: number;
}

export interface ProcessInfo {
	user: string;
	pid: number;
	cpuPct: number;
	memPct: number;
	command: string;
}

/**
 * Contenido de `/proc/loadavg`, con nombre para cada posicion.
 * Las tres primeras son medias exponenciales; las dos ultimas son conteos
 * instantaneos de procesos.
 */
export interface LoadAverage {
	/** Media de procesos en cola (runnable + uninterruptible) en 1 minuto. */
	load1?: number;
	load5?: number;
	load15?: number;
	/** Procesos ejecutandose ahora mismo (campo `running/total`). */
	running?: number;
	/** Procesos totales del sistema (ejecutandose + dormidos). */
	total?: number;
}

/**
 * Contadores crudos de `/proc/stat` (acumulados desde el arranque).
 * El porcentaje de CPU se obtiene restando dos sondeos consecutivos.
 */
export interface CpuCounters {
	/** Jiffies de `user` + `nice`. */
	user: number;
	system: number;
	idle: number;
	iowait: number;
	/** Suma de todos los campos de la linea `cpu`. */
	total: number;
	/** `btime` en segundos epoch; cambia si el servidor se reinicio. */
	bootTime: number;
}

export interface PctProcess {
	user: string;
	pid: number;
	pct: number;
	command: string;
}

export interface AccProcess {
	user: string;
	pid: number;
	/** Momento de arranque del proceso; evita confundir PIDs reutilizados. */
	startTime?: number;
	/** CPU acumulada desde el arranque del proceso, en milisegundos. */
	cpu: number;
	/** Memoria residente actual, en MB. */
	ram: number;
	command: string;
}

export interface PctProcesses {
	type: 'pct';
	cpu: PctProcess[];
	ram: PctProcess[];
}

export interface AccProcesses {
	type: 'acc';
	processes: AccProcess[];
}

export type Processes = PctProcesses | AccProcesses;

/**
 * Datos que envia cada servidor para registrar un sondeo. No incluye hora:
 * el servidor central sella `collectedAt` al recibirlos.
 */
export interface SnapshotInput {
	reachable: boolean;
	error?: string;
	uptimeSec?: number;
	cores?: number;
	load1?: number;
	load5?: number;
	/** Procesos ejecutandose en el momento del sondeo. */
	procsRunning?: number;
	/** Procesos totales del sistema en el momento del sondeo. */
	procsTotal?: number;
	cpuBusy?: number;
	cpuUser?: number;
	cpuSystem?: number;
	cpuIowait?: number;
	/** Contadores crudos del sondeo: base del delta del siguiente sondeo. */
	cpuUserJiffies?: number;
	cpuSystemJiffies?: number;
	cpuIdleJiffies?: number;
	cpuIowaitJiffies?: number;
	cpuTotalJiffies?: number;
	memTotalMb?: number;
	memUsedMb?: number;
	swapTotalMb?: number;
	swapUsedMb?: number;
	diskTotalMb?: number;
	diskUsedMb?: number;
	tcpTotal?: number;
	tcpEstablished?: number;
	processes?: Processes;
}

/**
 * Snapshot ya sellado por el servidor central. `collectedAt` es la hora de
 * recepcion en el servidor, nunca la del agente o del colector.
 */
export interface StampedSnapshot extends SnapshotInput {
	/** Epoch en milisegundos, puesta por el servidor al recibir el sondeo. */
	collectedAt: number;
}

export interface SnapshotRow extends Omit<StampedSnapshot, 'processes'> {
	id: number;
	/** Servidor al que pertenece la fila; no viaja en `SnapshotInput`. */
	serverId: number;
}
