import type { OverviewResponse } from 'server-monitor-shared';
import type { Store } from '../store.js';
import { loadServerInfo } from './serverInfo.js';

/**
 * Carga inicial del dashboard: todos los servidores con su detalle completo,
 * las alertas que siguen activas y el total de logs sin leer.
 */
export async function loadOverview(store: Store): Promise<OverviewResponse> {
	const [servers, alerts, unreadLogs, settings] = await Promise.all([
		store.listServers(),
		store.listActiveAlerts(),
		store.countUnreadLogs(),
		store.getSettings()
	]);

	return {
		servers: await Promise.all(
			servers.map((server) => loadServerInfo(store, server, settings))
		),
		alerts,
		unreadLogs,
		settings
	};
}
