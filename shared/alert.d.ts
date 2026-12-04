/** Alertas: logs que permanecen activos hasta que el servidor las desactiva. */

import type { Log } from './logs.js';

export interface Alert extends Log {
	/** Epoch en milisegundos del ultimo heartbeat recibido. */
	lastHeartbeatAt: number;
}

/** Alerta ya persistida: lo que devuelve la API y se difunde por SSE. */
export interface AlertRow extends Alert {
	id: number;
	/** Epoch en milisegundos. */
	createdAt: number;
	/** Epoch en milisegundos; `null` mientras la alerta sigue activa. */
	deactivatedAt: number | null;
}

/** Respuesta del alta: el token de desactivacion solo se entrega una vez. */
export interface AlertCreateResult {
	alert: AlertRow;
	token: string;
}
