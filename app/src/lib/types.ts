/**
 * Tipos de la app.
 *
 * El contrato compartido vive en `server-monitor-shared`. Aqui se reexporta con los
 * nombres que usan las vistas.
 */
export type {
	ServerKind,
	ServerSettings,
	ServerPublic,
	ServerPublic as Server,
	ServerCreateRequest,
	ServerUpdateRequest,
	ServerCreateResult,
	ServerInfoResponse,
	AppSettings,
	ProcessInfo,
	PctProcess,
	PctProcesses,
	AccProcess,
	UsageSnapshotResponse,
	OverviewResponse,
	SnapshotInput,
	SnapshotRow,
	Log,
	LogRow,
	LogReadResult,
	LogReadAllResult,
	LogDeleteResult,
	LogEvent,
	LogReadEvent,
	LogReadAllEvent,
	LogDeleteEvent,
	Alert,
	AlertRow,
	AlertCreateResult,
	AlertEvent,
	AlertDeactivatedEvent,
	ServerChangeEvent,
	ServerDeleteEvent,
	SnapshotEvent,
	ServerEvent
} from 'server-monitor-shared';

export interface HistoryPoint {
	t: number;
	/** Porcentaje de CPU; `null` marca un hueco (servidor caido o sin dato). */
	cpu: number | null;
	/** Porcentaje de memoria usada; `null` marca un hueco. */
	mem: number | null;
}

/** Punto normalizado para las graficas de metricas. */
export interface MetricPoint {
	/** Valor en porcentaje (0-100); `null` corta la linea. */
	percentage: number | null;
	/** Marca de tiempo del punto (epoch ms). */
	date: number;
}
