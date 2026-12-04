import type { AppSettings, ServerInfoResponse, ServerPublic } from 'server-monitor-shared';
import { buildServerInfo } from '../mappers/serverInfo.js';
import type { ServerRow, Store } from '../store.js';

const DAY_MS = 86_400_000;

/** Proyeccion publica: sin secretos como la API key de Plesk. */
export function toPublic(server: ServerRow): ServerPublic {
	const { apiKey: _apiKey, ...rest } = server;
	return rest;
}

/**
 * Combina la configuracion del servidor con su ultimo snapshot, el historico
 * de uso y los ultimos procesos conocidos.
 */
export async function loadServerInfo(
	store: Store,
	server: ServerRow,
	settings?: AppSettings,
	reachableOverride?: boolean
): Promise<ServerInfoResponse> {
	const limits = settings ?? (await store.getSettings());
	const since = Date.now() - Math.max(1, Math.trunc(limits.historyDays)) * DAY_MS;
	const points = Math.max(1, Math.trunc(limits.historyPoints));
	const [latest, history, processes] = await Promise.all([
		store.latestSnapshot(server.id),
		store.history(server.id, since, points),
		store.getProcesses(server.id)
	]);

	return buildServerInfo(toPublic(server), latest, history, processes, Date.now(), reachableOverride);
}
