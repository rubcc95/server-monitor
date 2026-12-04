import { serverApi } from '../api/client';
import type { Store } from './types';

/** Implementacion unica para web, escritorio y Android. */
export const api: Store = {
	me: () => serverApi.me(),
	changePassword: (input) => serverApi.changePassword(input),
	createServer: (input) => serverApi.createServer(input),
	updateServer: (serverId, input) => serverApi.updateServer(serverId, input),
	deleteServer: (id) => serverApi.deleteServer(id),
	addLog: (log) => serverApi.addLog(log),
	listLogs: (since, limit) => serverApi.listLogs(since, limit),
	markAllLogsRead: () => serverApi.markAllLogsRead(),
	setLogRead: (id, read) => serverApi.setLogRead(id, read),
	deleteLog: (id) => serverApi.deleteLog(id)
};
