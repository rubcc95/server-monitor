import type { ServerKind } from 'server-monitor-shared';

/**
 * Salud de los servidores.
 *
 * Cada servidor envia (Daemon) o recibe (Plesk) un latido cada `heartbeatSec`.
 * Si pasa ese tiempo sin latido se considera caido, aunque su ultimo snapshot
 * dijera `reachable: true`. Al `warnAfterMisses`-esimo latido fallido da un
 * aviso (`warn`) y al `errorAfterMisses`-esimo fallo consecutivo la alerta
 * pasa a `error`.
 */

/** Latidos fallidos consecutivos por defecto para lanzar la alerta `warn`. */
export const DEFAULT_WARN_AFTER_MISSES = 2;

/** Latidos fallidos consecutivos por defecto a partir de los cuales la caida es `error`. */
export const DEFAULT_ERROR_AFTER_MISSES = 3;

/** Margen para absorber la deriva entre el reloj del servidor y el temporizador. */
export const HEARTBEAT_GRACE_MS = 2_000;

export interface AgentHealthServer {
	kind: ServerKind;
	heartbeatSec: number;
	lastSeenAt: number | null;
}

/** Tiempo maximo sin latido: la cadencia del servidor mas un pequeno margen. */
export function agentTimeoutMs(server: Pick<AgentHealthServer, 'heartbeatSec'>): number {
	return Math.max(1, server.heartbeatSec) * 1000 + HEARTBEAT_GRACE_MS;
}

/**
 * `true` si un servidor lleva la cadencia de latido (mas el margen) o mas sin
 * dar senales. Usa `lastSeenAt`, que actualiza el servidor central al recibir
 * el latido o el snapshot (no el reloj del cliente).
 */
export function isAgentStale(server: AgentHealthServer, now: number): boolean {
	if (server.lastSeenAt === null) return false;
	return now - server.lastSeenAt >= agentTimeoutMs(server);
}
