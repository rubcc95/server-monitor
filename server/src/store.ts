import { createHash, randomBytes } from 'node:crypto';
import { createPool, type Pool, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import type {
	AlertRow,
	AppSettings,
	Log,
	LogRow,
	PctProcess,
	ServerSettings,
	SnapshotRow,
	StampedSnapshot
} from 'server-monitor-shared';
import type { DbConfig } from './config.js';
import { DEFAULT_SETTINGS } from './settings.js';

/**
 * Acceso a MySQL/MariaDB con `mysql2`, siguiendo el mismo modelo que el resto
 * de servicios Node del servidor (pool unico, utf8mb4, base por aplicacion).
 */

export interface ServerRow extends ServerSettings {
	id: number;
	apiKey: string;
	monitorDomainId: number;
	hasPassword: boolean;
	createdAt: number;
	lastSeenAt: number | null;
}

export interface ServerWrite extends ServerSettings {
	apiKey: string;
	monitorDomainId: number;
}

/** Sesion autenticada. El token en claro nunca llega a la base. */
export interface SessionInfo {
	username: string;
	/** Servidor Daemon vinculado al agente; `null` en sesiones de la app. */
	serverId: number | null;
}

export interface CreatedSession {
	token: string;
	expiresAt: number;
}

/** Ultimos procesos conocidos de un servidor. */
export interface ProcessSnapshotRow {
	collectedAt?: number;
	cpuProcesses: PctProcess[];
	ramProcesses: PctProcess[];
}

/** Cuantas posiciones fijas hay por cada lista de procesos. */
const PROCESS_SLOTS = 10;

/**
 * Columnas de una lista de procesos dentro de `servers`. Cada posicion guarda
 * un proceso; las que sobran se dejan a NULL.
 */
function processColumns(prefix: 'cpu' | 'ram'): string[] {
	const columns: string[] = [];
	for (let i = 1; i <= PROCESS_SLOTS; i += 1) {
		columns.push(
			`${prefix}_proc_${i}_user VARCHAR(64) NULL`,
			`${prefix}_proc_${i}_pid INT NULL`,
			`${prefix}_proc_${i}_pct DOUBLE NULL`,
			`${prefix}_proc_${i}_command TEXT NULL`
		);
	}
	return columns;
}

function processColumnNames(prefix: 'cpu' | 'ram'): string[] {
	const names: string[] = [];
	for (let i = 1; i <= PROCESS_SLOTS; i += 1) {
		names.push(
			`${prefix}_proc_${i}_user`,
			`${prefix}_proc_${i}_pid`,
			`${prefix}_proc_${i}_pct`,
			`${prefix}_proc_${i}_command`
		);
	}
	return names;
}

const PROCESS_COLUMNS_SQL = [...processColumns('cpu'), ...processColumns('ram')]
	.map((column) => `\t\t${column}`)
	.join(',\n');

const PROCESS_SELECT_SQL = ['processes_at', ...processColumnNames('cpu'), ...processColumnNames('ram')].join(
	', '
);

/** Token de una sola entrega para desactivar o latir una alerta. */
export function generateAlertToken(): string {
	return randomBytes(32).toString('hex');
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export function hashToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

const SCHEMA: string[] = [
	`CREATE TABLE IF NOT EXISTS servers (
		id INT UNSIGNED NOT NULL AUTO_INCREMENT,
		kind VARCHAR(16) NOT NULL,
		name VARCHAR(255) NOT NULL,
		base_url VARCHAR(512) NOT NULL,
		api_key VARCHAR(512) NOT NULL DEFAULT '',
		monitor_domain_id INT NOT NULL DEFAULT 0,
		win_user VARCHAR(255) NOT NULL DEFAULT '',
		last_seen_at BIGINT NULL,
		processes_at BIGINT NULL,
		interval_sec INT NOT NULL DEFAULT 300,
		heartbeat_sec INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.heartbeatSec},
		warn_after_misses INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.warnAfterMisses},
		error_after_misses INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.errorAfterMisses},
		cpu_crit DOUBLE NOT NULL DEFAULT 95,
		mem_warn DOUBLE NOT NULL DEFAULT 80,
		mem_crit DOUBLE NOT NULL DEFAULT 95,
		disk_warn DOUBLE NOT NULL DEFAULT 92,
		disk_crit DOUBLE NOT NULL DEFAULT 98,
		load_warn DOUBLE NOT NULL DEFAULT 1,
		load_crit DOUBLE NOT NULL DEFAULT 2,
		created_at BIGINT NOT NULL,
${PROCESS_COLUMNS_SQL},
		PRIMARY KEY (id),
		UNIQUE KEY uq_servers_name (name)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

	`CREATE TABLE IF NOT EXISTS snapshots (
		id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
		server_id INT UNSIGNED NOT NULL,
		collected_at BIGINT NOT NULL,
		reachable TINYINT(1) NOT NULL,
		error TEXT NULL,
		uptime_sec BIGINT NULL,
		cores INT NULL,
		load1 DOUBLE NULL,
		load5 DOUBLE NULL,
		procs_running INT NULL,
		procs_total INT NULL,
		cpu_busy DOUBLE NULL,
		cpu_user DOUBLE NULL,
		cpu_system DOUBLE NULL,
		cpu_iowait DOUBLE NULL,
		mem_total_mb DOUBLE NULL,
		mem_used_mb DOUBLE NULL,
		swap_total_mb DOUBLE NULL,
		swap_used_mb DOUBLE NULL,
		disk_total_mb DOUBLE NULL,
		disk_used_mb DOUBLE NULL,
		tcp_total INT NULL,
		tcp_established INT NULL,
		PRIMARY KEY (id),
		UNIQUE KEY uq_snapshots_server_time (server_id, collected_at),
		KEY idx_snapshots_collected_at (collected_at),
		CONSTRAINT fk_snapshots_server FOREIGN KEY (server_id)
			REFERENCES servers (id) ON DELETE CASCADE
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

	`CREATE TABLE IF NOT EXISTS logs (
		id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
		created_at BIGINT NOT NULL,
		mode VARCHAR(8) NOT NULL,
		code INT NULL,
		source VARCHAR(255) NULL,
		domain VARCHAR(255) NULL,
		message TEXT NOT NULL,
		color VARCHAR(64) NULL,
		\`read\` TINYINT(1) NOT NULL DEFAULT 0,
		PRIMARY KEY (id),
		KEY idx_logs_created_at (created_at),
		KEY idx_logs_read_created (\`read\`, created_at)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

	`CREATE TABLE IF NOT EXISTS alerts (
		id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
		created_at BIGINT NOT NULL,
		mode VARCHAR(8) NOT NULL,
		code INT NULL,
		source VARCHAR(255) NULL,
		domain VARCHAR(255) NULL,
		message TEXT NOT NULL,
		color VARCHAR(64) NULL,
		token_hash CHAR(64) NOT NULL,
		last_heartbeat_at BIGINT NOT NULL,
		deactivated_at BIGINT NULL,
		PRIMARY KEY (id),
		UNIQUE KEY uq_alerts_token (token_hash),
		KEY idx_alerts_active (deactivated_at, last_heartbeat_at)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

	`CREATE TABLE IF NOT EXISTS sessions (
		token_hash CHAR(64) NOT NULL,
		username VARCHAR(255) NOT NULL,
		server_id INT UNSIGNED NULL,
		created_at BIGINT NOT NULL,
		expires_at BIGINT NOT NULL,
		PRIMARY KEY (token_hash),
		KEY idx_sessions_expires (expires_at),
		KEY idx_sessions_server (server_id)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

	`CREATE TABLE IF NOT EXISTS users (
		name VARCHAR(255) NOT NULL,
		pass VARCHAR(255) NOT NULL,
		PRIMARY KEY (name)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

	`CREATE TABLE IF NOT EXISTS settings (
		id TINYINT UNSIGNED NOT NULL,
		interval_sec INT NOT NULL,
		heartbeat_sec INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.heartbeatSec},
		warn_after_misses INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.warnAfterMisses},
		error_after_misses INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.errorAfterMisses},
		cpu_warn DOUBLE NOT NULL,
		cpu_crit DOUBLE NOT NULL,
		mem_warn DOUBLE NOT NULL,
		mem_crit DOUBLE NOT NULL,
		disk_warn DOUBLE NOT NULL,
		disk_crit DOUBLE NOT NULL,
		load_warn DOUBLE NOT NULL,
		load_crit DOUBLE NOT NULL,
		history_days INT NOT NULL,
		history_points INT NOT NULL,
		snapshot_retention_days INT NOT NULL DEFAULT 7,
		read_log_retention_days INT NOT NULL DEFAULT 7,
		cleanup_interval_hours INT NOT NULL DEFAULT 6,
		PRIMARY KEY (id)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];

interface ServerDbRow extends RowDataPacket {
	id: number;
	kind: string;
	name: string;
	base_url: string;
	api_key: string;
	monitor_domain_id: number;
	win_user: string;
	last_seen_at: number | null;
	interval_sec: number;
	heartbeat_sec: number;
	warn_after_misses: number;
	error_after_misses: number;
	cpu_warn: number;
	cpu_crit: number;
	mem_warn: number;
	mem_crit: number;
	disk_warn: number;
	disk_crit: number;
	load_warn: number;
	load_crit: number;
	created_at: number;
}

interface SnapshotDbRow extends RowDataPacket {
	id: number;
	server_id: number;
	collected_at: number;
	reachable: number;
	error: string | null;
	uptime_sec: number | null;
	cores: number | null;
	load1: number | null;
	load5: number | null;
	procs_running: number | null;
	procs_total: number | null;
	cpu_busy: number | null;
	cpu_user: number | null;
	cpu_system: number | null;
	cpu_iowait: number | null;
	mem_total_mb: number | null;
	mem_used_mb: number | null;
	swap_total_mb: number | null;
	swap_used_mb: number | null;
	disk_total_mb: number | null;
	disk_used_mb: number | null;
	tcp_total: number | null;
	tcp_established: number | null;
}

interface ProcessDbRow extends RowDataPacket {
	processes_at: number | null;
}

interface LogDbRow extends RowDataPacket {
	id: number;
	created_at: number;
	mode: string;
	code: number | null;
	source: string | null;
	domain: string | null;
	message: string;
	color: string | null;
	read: number;
}

interface CountDbRow extends RowDataPacket {
	total: number;
}

interface AlertDbRow extends LogDbRow {
	token_hash: string;
	last_heartbeat_at: number;
	deactivated_at: number | null;
}

interface AlertIdRow extends RowDataPacket {
	id: number;
}

interface SessionDbRow extends RowDataPacket {
	username: string;
	server_id: number | null;
}

interface SettingsDbRow extends RowDataPacket {
	interval_sec: number;
	heartbeat_sec: number;
	warn_after_misses: number;
	error_after_misses: number;
	cpu_warn: number;
	cpu_crit: number;
	mem_warn: number;
	mem_crit: number;
	disk_warn: number;
	disk_crit: number;
	load_warn: number;
	load_crit: number;
	history_days: number;
	history_points: number;
	snapshot_retention_days: number;
	read_log_retention_days: number;
	cleanup_interval_hours: number;
}

interface UserDbRow extends RowDataPacket {
	pass: string;
}

function mapSettings(row: SettingsDbRow): AppSettings {
	return {
		intervalSec: Number(row.interval_sec),
		heartbeatSec: Number(row.heartbeat_sec),
		warnAfterMisses: Number(row.warn_after_misses),
		errorAfterMisses: Number(row.error_after_misses),
		cpuWarn: Number(row.cpu_warn),
		cpuCrit: Number(row.cpu_crit),
		memWarn: Number(row.mem_warn),
		memCrit: Number(row.mem_crit),
		diskWarn: Number(row.disk_warn),
		diskCrit: Number(row.disk_crit),
		loadWarn: Number(row.load_warn),
		loadCrit: Number(row.load_crit),
		historyDays: Number(row.history_days),
		historyPoints: Number(row.history_points),
		snapshotRetentionDays: Number(row.snapshot_retention_days),
		readLogRetentionDays: Number(row.read_log_retention_days),
		cleanupIntervalHours: Number(row.cleanup_interval_hours)
	};
}

function mapServer(row: ServerDbRow): ServerRow {
	return {
		id: Number(row.id),
		kind: row.kind === 'daemon' ? 'daemon' : 'plesk',
		name: row.name,
		baseUrl: row.base_url,
		apiKey: row.api_key,
		monitorDomainId: Number(row.monitor_domain_id),
		winUser: row.win_user,
		hasPassword: false,
		intervalSec: Number(row.interval_sec),
		heartbeatSec: Number(row.heartbeat_sec),
		warnAfterMisses: Number(row.warn_after_misses),
		errorAfterMisses: Number(row.error_after_misses),
		cpuWarn: Number(row.cpu_warn),
		cpuCrit: Number(row.cpu_crit),
		memWarn: Number(row.mem_warn),
		memCrit: Number(row.mem_crit),
		diskWarn: Number(row.disk_warn),
		diskCrit: Number(row.disk_crit),
		loadWarn: Number(row.load_warn),
		loadCrit: Number(row.load_crit),
		createdAt: Number(row.created_at),
		lastSeenAt: row.last_seen_at === null ? null : Number(row.last_seen_at)
	};
}

/** Convierte un NULL de MySQL en `undefined`, que es lo que usan los payloads. */
function optionalNumber(value: unknown): number | undefined {
	return value === null || value === undefined ? undefined : Number(value);
}

function mapSnapshot(row: SnapshotDbRow): SnapshotRow {
	return {
		id: Number(row.id),
		serverId: Number(row.server_id),
		collectedAt: Number(row.collected_at),
		reachable: Boolean(row.reachable),
		error: row.error ?? undefined,
		uptimeSec: optionalNumber(row.uptime_sec),
		cores: optionalNumber(row.cores),
		load1: optionalNumber(row.load1),
		load5: optionalNumber(row.load5),
		procsRunning: optionalNumber(row.procs_running),
		procsTotal: optionalNumber(row.procs_total),
		cpuBusy: optionalNumber(row.cpu_busy),
		cpuUser: optionalNumber(row.cpu_user),
		cpuSystem: optionalNumber(row.cpu_system),
		cpuIowait: optionalNumber(row.cpu_iowait),
		memTotalMb: optionalNumber(row.mem_total_mb),
		memUsedMb: optionalNumber(row.mem_used_mb),
		swapTotalMb: optionalNumber(row.swap_total_mb),
		swapUsedMb: optionalNumber(row.swap_used_mb),
		diskTotalMb: optionalNumber(row.disk_total_mb),
		diskUsedMb: optionalNumber(row.disk_used_mb),
		tcpTotal: optionalNumber(row.tcp_total),
		tcpEstablished: optionalNumber(row.tcp_established)
	};
}

function mapLog(row: LogDbRow): LogRow {
	return {
		id: Number(row.id),
		createdAt: Number(row.created_at),
		mode: row.mode === 'error' || row.mode === 'warn' ? row.mode : 'info',
		code: optionalNumber(row.code),
		source: row.source,
		domain: row.domain ?? undefined,
		message: row.message,
		color: row.color ?? undefined,
		read: Boolean(row.read)
	};
}

function mapAlert(row: AlertDbRow): AlertRow {
	return {
		...mapLog(row),
		lastHeartbeatAt: Number(row.last_heartbeat_at),
		deactivatedAt: row.deactivated_at === null ? null : Number(row.deactivated_at)
	};
}

export class Store {
	readonly #pool: Pool;

	constructor(db: DbConfig) {
		this.#pool = createPool({
			host: db.host,
			port: db.port,
			user: db.user,
			password: db.password,
			database: db.database,
			charset: 'utf8mb4',
			connectionLimit: db.connectionLimit,
			waitForConnections: true,
			timezone: 'Z'
		});
	}

	/** Crea las tablas si no existen y siembra la configuracion inicial. */
	async init(): Promise<void> {
		for (const statement of SCHEMA) {
			await this.#pool.query(statement);
		}
		// Normaliza filas antiguas guardadas con el antiguo tipo `windows`.
		await this.#pool.query("UPDATE servers SET kind = 'daemon' WHERE kind = 'windows'");
		await this.#migrate();
		await this.#seedSettings();
	}

	/**
	 * Completa tablas creadas por versiones anteriores. `CREATE TABLE IF NOT
	 * EXISTS` no anade columnas ni indices, asi que se comprueba el catalogo
	 * antes de alterar; esto funciona igual en MySQL y MariaDB.
	 */
	async #migrate(): Promise<void> {
		await this.#ensureColumn('settings', 'snapshot_retention_days', 'INT NOT NULL DEFAULT 7');
		await this.#ensureColumn('settings', 'read_log_retention_days', 'INT NOT NULL DEFAULT 7');
		await this.#ensureColumn('settings', 'cleanup_interval_hours', 'INT NOT NULL DEFAULT 6');
		const addedSettingsHeartbeat = await this.#ensureColumn(
			'settings',
			'heartbeat_sec',
			`INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.heartbeatSec}`
		);
		// Las instalaciones que ya existian no reciben el valor de la variable
		// de entorno con el DEFAULT del SQL, asi que se aplica al anadir la columna.
		if (addedSettingsHeartbeat) {
			await this.#pool.query('UPDATE settings SET heartbeat_sec = ? WHERE id = 1', [
				DEFAULT_SETTINGS.heartbeatSec
			]);
		}
		const addedServerHeartbeat = await this.#ensureColumn(
			'servers',
			'heartbeat_sec',
			`INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.heartbeatSec}`
		);
		if (addedServerHeartbeat) {
			await this.#pool.query('UPDATE servers SET heartbeat_sec = ?', [
				DEFAULT_SETTINGS.heartbeatSec
			]);
		}
		await this.#ensureColumn(
			'settings',
			'warn_after_misses',
			`INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.warnAfterMisses}`
		);
		await this.#ensureColumn(
			'settings',
			'error_after_misses',
			`INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.errorAfterMisses}`
		);
		await this.#ensureColumn(
			'servers',
			'warn_after_misses',
			`INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.warnAfterMisses}`
		);
		await this.#ensureColumn(
			'servers',
			'error_after_misses',
			`INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.errorAfterMisses}`
		);
		await this.#ensureIndex('snapshots', 'idx_snapshots_collected_at', '(collected_at)');
		await this.#ensureIndex('logs', 'idx_logs_read_created', '(`read`, created_at)');
	}

	/** `true` si la columna no existia y se ha anadido. */
	async #ensureColumn(table: string, column: string, definition: string): Promise<boolean> {
		const [rows] = await this.#pool.query<CountDbRow[]>(
			`SELECT COUNT(*) AS total
			FROM information_schema.COLUMNS
			WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
			[table, column]
		);
		if (Number(rows[0]?.total ?? 0) > 0) return false;

		await this.#pool.query(
			`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`
		);
		return true;
	}

	async #ensureIndex(table: string, index: string, definition: string): Promise<void> {
		const [rows] = await this.#pool.query<CountDbRow[]>(
			`SELECT COUNT(*) AS total
			FROM information_schema.STATISTICS
			WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
			[table, index]
		);
		if (Number(rows[0]?.total ?? 0) > 0) return;

		await this.#pool.query(
			`ALTER TABLE \`${table}\` ADD INDEX \`${index}\` ${definition}`
		);
	}

	/** Inserta la fila de configuracion solo si aun no existe. */
	async #seedSettings(): Promise<void> {
		const defaults = DEFAULT_SETTINGS;
		await this.#pool.query(
			`INSERT IGNORE INTO settings (
				id, interval_sec, heartbeat_sec, warn_after_misses, error_after_misses,
				cpu_warn, cpu_crit, mem_warn, mem_crit,
				disk_warn, disk_crit, load_warn, load_crit, history_days, history_points,
				snapshot_retention_days, read_log_retention_days, cleanup_interval_hours
			) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				defaults.intervalSec,
				defaults.heartbeatSec,
				defaults.warnAfterMisses,
				defaults.errorAfterMisses,
				defaults.cpuWarn,
				defaults.cpuCrit,
				defaults.memWarn,
				defaults.memCrit,
				defaults.diskWarn,
				defaults.diskCrit,
				defaults.loadWarn,
				defaults.loadCrit,
				defaults.historyDays,
				defaults.historyPoints,
				defaults.snapshotRetentionDays,
				defaults.readLogRetentionDays,
				defaults.cleanupIntervalHours
			]
		);
	}

	/** Configuracion persistida: valores por defecto y limites del historico. */
	async getSettings(): Promise<AppSettings> {
		const [rows] = await this.#pool.query<SettingsDbRow[]>(
			'SELECT * FROM settings WHERE id = 1 LIMIT 1'
		);
		const row = rows[0];
		if (!row) throw new Error('Falta la configuracion persistida del servidor');
		return mapSettings(row);
	}

	async ping(): Promise<void> {
		await this.#pool.query('SELECT 1');
	}

	async close(): Promise<void> {
		await this.#pool.end();
	}

	async listServers(): Promise<ServerRow[]> {
		const [rows] = await this.#pool.query<ServerDbRow[]>('SELECT * FROM servers ORDER BY name');
		return rows.map(mapServer);
	}

	async getServer(id: number): Promise<ServerRow | null> {
		const [rows] = await this.#pool.query<ServerDbRow[]>(
			'SELECT * FROM servers WHERE id = ? LIMIT 1',
			[id]
		);
		return rows[0] ? mapServer(rows[0]) : null;
	}

	async getServerByName(name: string): Promise<ServerRow | null> {
		const [rows] = await this.#pool.query<ServerDbRow[]>(
			'SELECT * FROM servers WHERE name = ? LIMIT 1',
			[name]
		);
		return rows[0] ? mapServer(rows[0]) : null;
	}

	/** Hash de la contrasena de un usuario; `null` si no existe. */
	async getUserPass(name: string): Promise<string | null> {
		const [rows] = await this.#pool.query<UserDbRow[]>(
			'SELECT pass FROM users WHERE name = ? LIMIT 1',
			[name]
		);
		return rows[0]?.pass ?? null;
	}

	/** Alta de un usuario; el `pass` debe venir ya hasheado. */
	async createUser(name: string, pass: string): Promise<void> {
		await this.#pool.query('INSERT INTO users (name, pass) VALUES (?, ?)', [name, pass]);
	}

	/** Cambia la contraseña (ya hasheada) de un usuario; `false` si no existe. */
	async updateUserPass(name: string, pass: string): Promise<boolean> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			'UPDATE users SET pass = ? WHERE name = ?',
			[pass, name]
		);
		return result.affectedRows > 0;
	}

	/**
	 * Revoca las sesiones de un usuario. Si se indica `keepTokenHash`, esa
	 * sesion se conserva (la que acaba de emitirse para la peticion actual).
	 */
	async deleteUserSessions(username: string, keepTokenHash: string | null): Promise<number> {
		const [result] = keepTokenHash
			? await this.#pool.query<ResultSetHeader>(
					'DELETE FROM sessions WHERE username = ? AND token_hash <> ?',
					[username, keepTokenHash]
				)
			: await this.#pool.query<ResultSetHeader>('DELETE FROM sessions WHERE username = ?', [
					username
				]);
		return result.affectedRows;
	}

	/**
	 * Crea una sesion nueva. Devuelve el token en claro; en la base solo queda
	 * su hash.
	 */
	async createSession(
		username: string,
		serverId: number | null,
		ttlMs: number,
		now = Date.now()
	): Promise<CreatedSession> {
		const token = randomBytes(32).toString('hex');
		const expiresAt = now + ttlMs;
		await this.#pool.query(
			`INSERT INTO sessions (token_hash, username, server_id, created_at, expires_at)
			VALUES (?, ?, ?, ?, ?)`,
			[hashToken(token), username, serverId, now, expiresAt]
		);
		return { token, expiresAt };
	}

	/**
	 * Consume un token de un solo uso. La baja es atomica: si dos peticiones
	 * llegan a la vez, solo una obtiene la sesion.
	 */
	async consumeSession(tokenHash: string, now: number): Promise<SessionInfo | null> {
		const [rows] = await this.#pool.query<SessionDbRow[]>(
			'SELECT username, server_id FROM sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1',
			[tokenHash, now]
		);
		if (!rows[0]) return null;

		const [result] = await this.#pool.query<ResultSetHeader>(
			'DELETE FROM sessions WHERE token_hash = ? AND expires_at > ?',
			[tokenHash, now]
		);
		if (result.affectedRows !== 1) return null;

		return {
			username: rows[0].username,
			serverId: rows[0].server_id === null ? null : Number(rows[0].server_id)
		};
	}

	/** Vincula una sesion a un servidor Daemon (auto-registro del agente). */
	async bindSession(tokenHash: string, serverId: number): Promise<void> {
		await this.#pool.query('UPDATE sessions SET server_id = ? WHERE token_hash = ?', [
			serverId,
			tokenHash
		]);
	}

	/** Borra las sesiones caducadas. */
	async cleanupSessions(now: number): Promise<void> {
		await this.#pool.query('DELETE FROM sessions WHERE expires_at <= ?', [now]);
	}

	async insertServer(input: ServerWrite): Promise<ServerRow> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			`INSERT INTO servers (
				kind, name, base_url, api_key, monitor_domain_id, win_user,
				interval_sec, heartbeat_sec, warn_after_misses, error_after_misses,
				cpu_warn, cpu_crit, mem_warn, mem_crit,
				disk_warn, disk_crit, load_warn, load_crit, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				input.kind,
				input.name,
				input.baseUrl,
				input.apiKey,
				input.monitorDomainId,
				input.winUser,
				input.intervalSec,
				input.heartbeatSec,
				input.warnAfterMisses,
				input.errorAfterMisses,
				input.cpuWarn,
				input.cpuCrit,
				input.memWarn,
				input.memCrit,
				input.diskWarn,
				input.diskCrit,
				input.loadWarn,
				input.loadCrit,
				Date.now()
			]
		);

		const server = await this.getServer(Number(result.insertId));
		if (!server) throw new Error('No se pudo leer el servidor recien creado');
		return server;
	}

	async updateServer(id: number, input: ServerWrite): Promise<ServerRow> {
		await this.#pool.query(
			`UPDATE servers SET
				kind = ?, name = ?, base_url = ?, api_key = ?, monitor_domain_id = ?,
				win_user = ?, interval_sec = ?, heartbeat_sec = ?,
				warn_after_misses = ?, error_after_misses = ?,
				cpu_warn = ?, cpu_crit = ?, mem_warn = ?, mem_crit = ?,
				disk_warn = ?, disk_crit = ?,
				load_warn = ?, load_crit = ?
			WHERE id = ?`,
			[
				input.kind,
				input.name,
				input.baseUrl,
				input.apiKey,
				input.monitorDomainId,
				input.winUser,
				input.intervalSec,
				input.heartbeatSec,
				input.warnAfterMisses,
				input.errorAfterMisses,
				input.cpuWarn,
				input.cpuCrit,
				input.memWarn,
				input.memCrit,
				input.diskWarn,
				input.diskCrit,
				input.loadWarn,
				input.loadCrit,
				id
			]
		);

		const server = await this.getServer(id);
		if (!server) throw new Error('Servidor no encontrado');
		return server;
	}

	async deleteServer(id: number): Promise<void> {
		await this.#pool.query('DELETE FROM servers WHERE id = ?', [id]);
	}

	async touchServer(id: number): Promise<void> {
		await this.#pool.query('UPDATE servers SET last_seen_at = ? WHERE id = ?', [Date.now(), id]);
	}

	/** Guarda un log y devuelve la fila con su id y fecha de entrada. */
	async insertLog(input: Log): Promise<LogRow> {
		const createdAt = Date.now();
		const read = input.read ?? (input.mode === 'error' || input.mode === 'warn' ? false : true);
		const [result] = await this.#pool.query<ResultSetHeader>(
			`INSERT INTO logs (created_at, mode, code, source, domain, message, color, \`read\`)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				createdAt,
				input.mode,
				input.code ?? null,
				input.source,
				input.domain ?? null,
				input.message,
				input.color ?? null,
				read ? 1 : 0
			]
		);

		return {
			id: Number(result.insertId),
			createdAt,
			mode: input.mode,
			code: input.code,
			source: input.source,
			domain: input.domain,
			message: input.message,
			color: input.color,
			read
		};
	}

	/** Cambia el estado de lectura de un log; `null` si no existe. */
	async setLogRead(id: number, read: boolean): Promise<LogRow | null> {
		const [rows] = await this.#pool.query<LogDbRow[]>(
			'SELECT * FROM logs WHERE id = ? LIMIT 1',
			[id]
		);
		if (!rows[0]) return null;

		await this.#pool.query('UPDATE logs SET `read` = ? WHERE id = ?', [read ? 1 : 0, id]);
		return { ...mapLog(rows[0]), read };
	}

	/** Elimina un log; `false` si no existia. */
	async deleteLog(id: number): Promise<boolean> {
		const [result] = await this.#pool.query<ResultSetHeader>('DELETE FROM logs WHERE id = ?', [id]);
		return result.affectedRows > 0;
	}

	/** Total de logs persistidos que aun no se han marcado como leidos. */
	async countUnreadLogs(): Promise<number> {
		const [rows] = await this.#pool.query<CountDbRow[]>(
			'SELECT COUNT(*) AS total FROM logs WHERE `read` = 0'
		);
		return Number(rows[0]?.total ?? 0);
	}

	/** Marca todos los logs como leidos; devuelve cuantos cambiaron. */
	async markAllLogsRead(): Promise<number> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			'UPDATE logs SET `read` = 1 WHERE `read` = 0'
		);
		return result.affectedRows;
	}

	/** Logs mas recientes dentro de la ventana, en orden cronologico. */
	async listLogs(since: number, limit: number): Promise<LogRow[]> {
		const [rows] = await this.#pool.query<LogDbRow[]>(
			`SELECT * FROM (
				SELECT * FROM logs
				WHERE created_at >= ?
				ORDER BY created_at DESC
				LIMIT ?
			) t ORDER BY created_at ASC`,
			[since, limit]
		);
		return rows.map(mapLog);
	}

	/** Guarda una alerta; el token en claro nunca llega a la base. */
	async insertAlert(input: Log, tokenHash: string): Promise<AlertRow> {
		const createdAt = Date.now();
		const [result] = await this.#pool.query<ResultSetHeader>(
			`INSERT INTO alerts (
				created_at, mode, code, source, domain, message, color,
				token_hash, last_heartbeat_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				createdAt,
				input.mode,
				input.code ?? null,
				input.source,
				input.domain ?? null,
				input.message,
				input.color ?? null,
				tokenHash,
				createdAt
			]
		);

		return {
			id: Number(result.insertId),
			createdAt,
			mode: input.mode,
			code: input.code,
			source: input.source,
			domain: input.domain,
			message: input.message,
			color: input.color,
			lastHeartbeatAt: createdAt,
			deactivatedAt: null
		};
	}

	/** Alertas que aun no han sido desactivadas, mas recientes primero. */
	async listActiveAlerts(): Promise<AlertRow[]> {
		const [rows] = await this.#pool.query<AlertDbRow[]>(
			`SELECT * FROM alerts
			WHERE deactivated_at IS NULL
			ORDER BY created_at DESC, id DESC`
		);
		return rows.map(mapAlert);
	}

	async findAlertByToken(tokenHash: string): Promise<AlertRow | null> {
		const [rows] = await this.#pool.query<AlertDbRow[]>(
			'SELECT * FROM alerts WHERE token_hash = ? LIMIT 1',
			[tokenHash]
		);
		return rows[0] ? mapAlert(rows[0]) : null;
	}

	/** Renueva el heartbeat de una alerta activa. `false` si ya no lo esta. */
	async touchAlert(tokenHash: string, now: number): Promise<boolean> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			'UPDATE alerts SET last_heartbeat_at = ? WHERE token_hash = ? AND deactivated_at IS NULL',
			[now, tokenHash]
		);
		return result.affectedRows > 0;
	}

	/** Renueva una alerta por id; el heartbeat interno no conserva el token. */
	async touchAlertById(id: number, now: number): Promise<boolean> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			'UPDATE alerts SET last_heartbeat_at = ? WHERE id = ? AND deactivated_at IS NULL',
			[now, id]
		);
		return result.affectedRows > 0;
	}

	/** Alerta activa de caida de un servidor, identificada por origen y mensaje. */
	async findActiveServerAlert(source: string, message: string): Promise<AlertRow | null> {
		const [rows] = await this.#pool.query<AlertDbRow[]>(
			`SELECT * FROM alerts
			WHERE deactivated_at IS NULL AND source = ? AND message = ?
			ORDER BY id DESC LIMIT 1`,
			[source, message]
		);
		return rows[0] ? mapAlert(rows[0]) : null;
	}

	/** Desactiva una alerta activa por id. `false` si ya estaba cerrada. */
	async deactivateAlertById(id: number, now: number): Promise<boolean> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			'UPDATE alerts SET deactivated_at = ? WHERE id = ? AND deactivated_at IS NULL',
			[now, id]
		);
		return result.affectedRows > 0;
	}

	/**
	 * Desactiva una alerta por su token. Devuelve `null` si el token no existe;
	 * `changed` indica si esta llamada fue la que la cerro.
	 */
	async deactivateAlertByToken(
		tokenHash: string,
		now: number
	): Promise<{ alertId: number; deactivatedAt: number; changed: boolean } | null> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			'UPDATE alerts SET deactivated_at = ? WHERE token_hash = ? AND deactivated_at IS NULL',
			[now, tokenHash]
		);
		const alert = await this.findAlertByToken(tokenHash);
		if (!alert) return null;

		return {
			alertId: alert.id,
			deactivatedAt: alert.deactivatedAt ?? now,
			changed: result.affectedRows > 0
		};
	}

	/** Cierra las alertas cuyo ultimo heartbeat quedo por debajo del corte. */
	async deactivateStaleAlerts(
		cutoff: number,
		now: number
	): Promise<Array<{ id: number; deactivatedAt: number }>> {
		const [rows] = await this.#pool.query<AlertIdRow[]>(
			'SELECT id FROM alerts WHERE deactivated_at IS NULL AND last_heartbeat_at < ?',
			[cutoff]
		);

		const closed: Array<{ id: number; deactivatedAt: number }> = [];
		for (const row of rows) {
			const id = Number(row.id);
			const [result] = await this.#pool.query<ResultSetHeader>(
				`UPDATE alerts SET deactivated_at = ?
				WHERE id = ? AND deactivated_at IS NULL AND last_heartbeat_at < ?`,
				[now, id, cutoff]
			);
			if (result.affectedRows > 0) closed.push({ id, deactivatedAt: now });
		}
		return closed;
	}

	/**
	 * Inserta el snapshot con la hora de recepcion puesta por el servidor y
	 * guarda los procesos si vienen incluidos.
	 */
	async insertSnapshot(serverId: number, snapshot: StampedSnapshot): Promise<number> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			`INSERT INTO snapshots (
				server_id, collected_at, reachable, error, uptime_sec, cores,
				load1, load5, procs_running, procs_total,
				cpu_busy, cpu_user, cpu_system, cpu_iowait,
				mem_total_mb, mem_used_mb, swap_total_mb, swap_used_mb,
				disk_total_mb, disk_used_mb, tcp_total, tcp_established
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
			[
				serverId,
				snapshot.collectedAt,
				snapshot.reachable ? 1 : 0,
				snapshot.error ?? null,
				snapshot.uptimeSec ?? null,
				snapshot.cores ?? null,
				snapshot.load1 ?? null,
				snapshot.load5 ?? null,
				snapshot.procsRunning ?? null,
				snapshot.procsTotal ?? null,
				snapshot.cpuBusy ?? null,
				snapshot.cpuUser ?? null,
				snapshot.cpuSystem ?? null,
				snapshot.cpuIowait ?? null,
				snapshot.memTotalMb ?? null,
				snapshot.memUsedMb ?? null,
				snapshot.swapTotalMb ?? null,
				snapshot.swapUsedMb ?? null,
				snapshot.diskTotalMb ?? null,
				snapshot.diskUsedMb ?? null,
				snapshot.tcpTotal ?? null,
				snapshot.tcpEstablished ?? null
			]
		);

		const id = Number(result.insertId);
		if (snapshot.processes?.type === 'pct') {
			await this.saveProcesses(
				serverId,
				snapshot.collectedAt,
				snapshot.processes.cpu,
				snapshot.processes.ram
			);
		}
		return id;
	}

	async latestSnapshot(serverId: number): Promise<SnapshotRow | null> {
		const [rows] = await this.#pool.query<SnapshotDbRow[]>(
			'SELECT * FROM snapshots WHERE server_id = ? ORDER BY collected_at DESC LIMIT 1',
			[serverId]
		);
		return rows[0] ? mapSnapshot(rows[0]) : null;
	}

	async latestSnapshots(): Promise<SnapshotRow[]> {
		const [rows] = await this.#pool.query<SnapshotDbRow[]>(
			`SELECT s.* FROM snapshots s
			 JOIN (
				SELECT server_id, MAX(collected_at) AS max_at
				FROM snapshots
				GROUP BY server_id
			 ) t ON t.server_id = s.server_id AND t.max_at = s.collected_at`
		);
		return rows.map(mapSnapshot);
	}

	async history(serverId: number, since: number, limit: number): Promise<SnapshotRow[]> {
		const now = Date.now();
		const hourAgo = now - HOUR_MS;
		const dayAgo = now - DAY_MS;
		const hourLimit = Math.max(1, Math.trunc(limit));
		const dayLimit = Math.max(1, Math.round((hourLimit * 23) / 24));
		const weekLimit = Math.max(1, Math.round((hourLimit * 6) / 7));
		const dayBucketMs = Math.max(1, Math.ceil((hourAgo - dayAgo) / dayLimit));
		const weekBucketMs = Math.max(1, Math.ceil(Math.max(1, dayAgo - since) / weekLimit));

		const [rows] = await this.#pool.query<SnapshotDbRow[]>(
			`SELECT s.*
			FROM snapshots s
			INNER JOIN (
				(SELECT id
				FROM snapshots
				WHERE server_id = ? AND collected_at >= ?
				ORDER BY collected_at DESC
				LIMIT ?)
				UNION ALL
				(SELECT MAX(id) AS id
				FROM snapshots
				WHERE server_id = ? AND collected_at >= ? AND collected_at < ?
				GROUP BY FLOOR((collected_at - ?) / ?))
				UNION ALL
				(SELECT MAX(id) AS id
				FROM snapshots
				WHERE server_id = ? AND collected_at >= ? AND collected_at < ?
				GROUP BY FLOOR((collected_at - ?) / ?))
			) picked ON picked.id = s.id
			ORDER BY s.collected_at ASC`,
			[
				serverId,
				hourAgo,
				hourLimit,
				serverId,
				dayAgo,
				hourAgo,
				dayAgo,
				dayBucketMs,
				serverId,
				since,
				dayAgo,
				since,
				weekBucketMs
			]
		);
		return rows.map(mapSnapshot);
	}

	/**
	 * Compacta snapshots en `[start, end)` dejando uno por bloque de `bucketMs`
	 * (`MAX(id)`) y preservando los puntos `reachable = 0` para no perder huecos
	 * de caida. Devuelve el numero de filas borradas.
	 */
	async compactSnapshotsRange(
		serverId: number,
		start: number,
		end: number,
		bucketMs: number
	): Promise<number> {
		if (end <= start || bucketMs <= 0) return 0;
		const [result] = await this.#pool.query<ResultSetHeader>(
			`DELETE s FROM snapshots s
			LEFT JOIN (
				SELECT MAX(id) AS keep_id
				FROM snapshots
				WHERE server_id = ? AND collected_at >= ? AND collected_at < ?
				GROUP BY FLOOR((collected_at - ?) / ?)
			) k ON k.keep_id = s.id
			WHERE s.server_id = ?
				AND s.collected_at >= ?
				AND s.collected_at < ?
				AND s.reachable = 1
				AND k.keep_id IS NULL`,
			[serverId, start, end, start, bucketMs, serverId, start, end]
		);
		return result.affectedRows;
	}

	/** Borra un lote de snapshots anteriores al corte. Devuelve las filas borradas. */
	async deleteSnapshotsBefore(cutoff: number, limit: number): Promise<number> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			'DELETE FROM snapshots WHERE collected_at < ? LIMIT ?',
			[cutoff, limit]
		);
		return result.affectedRows;
	}

	/** Borra un lote de logs leidos anteriores al corte. Devuelve las filas borradas. */
	async deleteReadLogsBefore(cutoff: number, limit: number): Promise<number> {
		const [result] = await this.#pool.query<ResultSetHeader>(
			'DELETE FROM logs WHERE `read` = 1 AND created_at < ? LIMIT ?',
			[cutoff, limit]
		);
		return result.affectedRows;
	}

	/** Reemplaza los ultimos procesos conocidos del servidor. */
	async saveProcesses(
		serverId: number,
		collectedAt: number,
		cpuProcesses: PctProcess[],
		ramProcesses: PctProcess[]
	): Promise<void> {
		const assignments: string[] = ['processes_at = ?'];
		const values: unknown[] = [collectedAt];

		for (const [prefix, processes] of [
			['cpu', cpuProcesses],
			['ram', ramProcesses]
		] as const) {
			for (let i = 1; i <= PROCESS_SLOTS; i += 1) {
				const process = processes[i - 1];
				assignments.push(
					`${prefix}_proc_${i}_user = ?`,
					`${prefix}_proc_${i}_pid = ?`,
					`${prefix}_proc_${i}_pct = ?`,
					`${prefix}_proc_${i}_command = ?`
				);
				values.push(
					process?.user ?? null,
					process?.pid ?? null,
					process?.pct ?? null,
					process?.command ?? null
				);
			}
		}

		await this.#pool.query(`UPDATE servers SET ${assignments.join(', ')} WHERE id = ?`, [
			...values,
			serverId
		]);
	}

	async getProcesses(serverId: number): Promise<ProcessSnapshotRow | null> {
		const [rows] = await this.#pool.query<ProcessDbRow[]>(
			`SELECT ${PROCESS_SELECT_SQL} FROM servers WHERE id = ? LIMIT 1`,
			[serverId]
		);
		const row = rows[0];
		if (!row) return null;

		const record = row as unknown as Record<string, unknown>;
		const readList = (prefix: 'cpu' | 'ram'): PctProcess[] => {
			const processes: PctProcess[] = [];
			for (let i = 1; i <= PROCESS_SLOTS; i += 1) {
				const pid = optionalNumber(record[`${prefix}_proc_${i}_pid`]);
				if (pid === undefined) continue;
				processes.push({
					user: String(record[`${prefix}_proc_${i}_user`] ?? ''),
					pid,
					pct: optionalNumber(record[`${prefix}_proc_${i}_pct`]) ?? 0,
					command: String(record[`${prefix}_proc_${i}_command`] ?? '')
				});
			}
			return processes;
		};

		return {
			collectedAt: optionalNumber(record.processes_at),
			cpuProcesses: readList('cpu'),
			ramProcesses: readList('ram')
		};
	}
}
