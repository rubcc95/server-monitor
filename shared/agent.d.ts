/** Contrato agente Daemon (Windows/Linux) -> servidor. */

import type { ServerPublic } from './server.js';
import type { SnapshotInput } from './snapshot.js';

/** Auto-registro de un agente Daemon con su sesion autenticada. */
export interface AgentRegisterRequest {
	/** Nombre unico del servidor; el agente lo toma de su entorno. */
	name: string;
}

export interface AgentRegisterResult {
	server: ServerPublic;
	/** Intervalo que el agente debe usar para sus sondeos. */
	intervalSec: number;
	/** Cada cuanto debe enviar un latido el agente. */
	heartbeatSec: number;
}

export type AgentSnapshotRequest = SnapshotInput;

export interface AgentSnapshotResponse {
	ok: boolean;
	intervalSec: number;
	heartbeatSec: number;
}

/** Latido del agente: solo confirma que sigue vivo, sin snapshot. */
export interface AgentHeartbeatResponse {
	ok: boolean;
	intervalSec: number;
	heartbeatSec: number;
}

/** Respuesta de las operaciones que el agente hara en su siguiente tick. */
export interface QueuedResponse {
	queued: true;
}

export interface ApiError {
	error: string;
}
