/** Eventos difundidos por SSE a la app. */

import type { AlertRow } from './alert.js';
import type { LogRow } from './logs.js';
import type { OverviewResponse, ServerInfoResponse } from './serverInfo.js';
import type { PctProcesses, SnapshotRow } from './snapshot.js';

/**
 * Primer evento del SSE: entrega el token nuevo de la conexion y la carga
 * inicial del dashboard. Es el unico punto de arranque de la app.
 */
export interface InitEvent {
	event: 'init';
	token: string;
	/** Epoch en milisegundos. */
	expiresAt: number;
	username: string;
	/** Carga inicial; ausente si el servidor no pudo leer la base de datos. */
	overview?: OverviewResponse;
	/** Motivo por el que no se pudo componer la carga inicial. */
	error?: string;
}

export interface LogEvent extends LogRow {
	event: 'log';
}

/** Alerta nueva: permanece activa hasta que el servidor la desactive. */
export interface AlertEvent extends AlertRow {
	event: 'alert';
}

/** Un log cambio de estado de lectura; afecta a todos los clientes. */
export interface LogReadEvent {
	event: 'log-read';
	id: number;
	read: boolean;
	/** Total de logs sin leer en el servidor tras el cambio. */
	unread: number;
}

/** Todos los logs se marcaron como leidos; afecta a todos los clientes. */
export interface LogReadAllEvent {
	event: 'log-read-all';
	/** Total de logs sin leer en el servidor tras el cambio. */
	unread: number;
}

/** Un log se elimino; todos los clientes deben quitarlo de su lista. */
export interface LogDeleteEvent {
	event: 'log-delete';
	id: number;
	/** Total de logs sin leer en el servidor tras el borrado. */
	unread: number;
}

/** La alerta se ha desactivado (por token o por falta de heartbeat). */
export interface AlertDeactivatedEvent {
	event: 'alert-deactivated';
	alertId: number;
	/** Epoch en milisegundos. */
	deactivatedAt: number;
}

export interface ServerChangeEvent {
	event: 'server-change';
	info: ServerInfoResponse;
}

export interface ServerDeleteEvent {
	event: 'server-delete';
	serverId: number;
}

export interface SnapshotEvent {
	event: 'snapshot';
	snapshot: SnapshotRow;
	/** Top de procesos del mismo sondeo, ya en porcentaje. */
	processes?: PctProcesses;
}

export type ServerEvent =
	| ServerChangeEvent
	| ServerDeleteEvent
	| LogEvent
	| LogReadEvent
	| LogReadAllEvent
	| LogDeleteEvent
	| AlertEvent
	| AlertDeactivatedEvent
	| SnapshotEvent;
