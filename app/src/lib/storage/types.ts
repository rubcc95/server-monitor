import type {
	ChangePasswordRequest,
	Log,
	LogDeleteResult,
	LogReadAllResult,
	LogReadResult,
	LogRow,
	ServerCreateRequest,
	ServerCreateResult,
	ServerPublic,
	ServerUpdateRequest,
	SessionInfo
} from 'server-monitor-shared';

/** Contrato de acceso al servidor central. */
export interface Store {
	me(): Promise<SessionInfo>;
	changePassword(input: ChangePasswordRequest): Promise<void>;
	createServer(input: ServerCreateRequest): Promise<ServerCreateResult>;
	updateServer(serverId: number, input: ServerUpdateRequest): Promise<ServerPublic>;
	deleteServer(serverId: number): Promise<void>;
	addLog(log: Log): Promise<LogRow>;
	listLogs(since: number, limit: number): Promise<LogRow[]>;
	markAllLogsRead(): Promise<LogReadAllResult>;
	setLogRead(id: number, read: boolean): Promise<LogReadResult>;
	deleteLog(id: number): Promise<LogDeleteResult>;
}
