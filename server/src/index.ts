import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import type { AlertMonitor } from './alertMonitor.js';
import type { PleskHeartbeat } from './pleskHeartbeat.js';
import type { RetentionCleaner } from './retention.js';
import type { Scheduler } from './scheduler.js';
import type { ServerAlerts } from './serverAlerts.js';
import type { ServerMonitor } from './serverMonitor.js';
import type { Store } from './store.js';
import type { ThresholdAlerts } from './thresholdAlerts.js';

/**
 * Log de arranque/errores fatal, en la raiz de la aplicacion. Se escribe de
 * forma sincrona para que quede en disco aunque el proceso termine enseguida
 * (por ejemplo, si falta una variable de entorno).
 */
const LOG_FILE = fileURLToPath(new URL('../startup-error.log', import.meta.url));
const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));

/**
 * Carga `.env` si existe, sin pisar variables que ya vengan del entorno del
 * proceso. Sirve de respaldo cuando el gestor de la app no las inyecta.
 */
function loadEnvFile(): boolean {
	try {
		const content = readFileSync(ENV_FILE, 'utf8');
		for (const rawLine of content.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith('#')) continue;
			const separator = line.indexOf('=');
			if (separator <= 0) continue;
			const key = line.slice(0, separator).trim();
			let value = line.slice(separator + 1).trim();
			if (
				(value.startsWith('"') && value.endsWith('"')) ||
				(value.startsWith("'") && value.endsWith("'"))
			) {
				value = value.slice(1, -1);
			}
			if (process.env[key] === undefined) process.env[key] = value;
		}
		return true;
	} catch {
		return false;
	}
}

const envFileLoaded = loadEnvFile();

const ENV_KEYS = [
	'NODE_ENV',
	'HOST',
	'PORT',
	'DB_HOST',
	'DB_PORT',
	'DB_NAME',
	'DB_USER',
	'DB_PASSWORD',
	'ADMIN_TOKEN',
	'HEARTBEAT_SEC'
] as const;

function envSummary(): string {
	return ENV_KEYS.map((key) => {
		const value = process.env[key];
		if (value === undefined || value === '') return `${key}=<missing>`;
		if (key === 'HOST' || key === 'PORT' || key === 'NODE_ENV' || key === 'DB_HOST' || key === 'DB_PORT') {
			return `${key}=${value}`;
		}
		return `${key}=<set>`;
	}).join(' ');
}

function errorText(error: unknown): string {
	if (error instanceof Error) return error.stack ?? error.message;
	return String(error);
}

function logEvent(level: 'info' | 'fatal', context: string, message: string): void {
	const line = `[${new Date().toISOString()}] ${level} ${context}: ${message}`;
	if (level === 'fatal') console.error(line);
	else console.log(line);

	try {
		appendFileSync(LOG_FILE, `${line}\n`, 'utf8');
	} catch (error) {
		console.error(`[startup] no se pudo escribir ${LOG_FILE}:`, errorText(error));
	}
}

process.on('uncaughtException', (error) => {
	logEvent('fatal', 'uncaughtException', errorText(error));
	process.exit(1);
});

process.on('unhandledRejection', (reason) => {
	logEvent('fatal', 'unhandledRejection', errorText(reason));
	process.exit(1);
});

let store: Store | null = null;
let scheduler: Scheduler | null = null;
let serverAlerts: ServerAlerts | null = null;
let serverMonitor: ServerMonitor | null = null;
let pleskHeartbeat: PleskHeartbeat | null = null;
let thresholdAlerts: ThresholdAlerts | null = null;
let alertMonitor: AlertMonitor | null = null;
let retention: RetentionCleaner | null = null;
let app: FastifyInstance | null = null;

logEvent(
	'info',
	'startup',
	`node=${process.version} cwd=${process.cwd()} envFile=${envFileLoaded ? ENV_FILE : '<missing>'} argv=${JSON.stringify(process.argv)} ${envSummary()}`
);

try {
	// Import dinamico: los errores de configuracion (por ejemplo, una variable
	// de entorno ausente) se capturan y quedan registrados en el log.
	const { config } = await import('./config.js');
	const { AlertMonitor } = await import('./alertMonitor.js');
	const { CpuTracker } = await import('./cpuTracker.js');
	const { EventHub } = await import('./events.js');
	const { PleskHeartbeat } = await import('./pleskHeartbeat.js');
	const { ProcessTracker } = await import('./processTracker.js');
	const { RetentionCleaner } = await import('./retention.js');
	const { Scheduler } = await import('./scheduler.js');
	const { ServerAlerts } = await import('./serverAlerts.js');
	const { ServerMonitor } = await import('./serverMonitor.js');
	const { Store } = await import('./store.js');
	const { ThresholdAlerts } = await import('./thresholdAlerts.js');
	const { buildApp } = await import('./app.js');

	store = new Store(config.db);
	await store.init();

	const cpuTracker = new CpuTracker();
	const processTracker = new ProcessTracker();
	const events = new EventHub();
	serverAlerts = new ServerAlerts(store, events);
	thresholdAlerts = new ThresholdAlerts(store, events);
	scheduler = new Scheduler(store, cpuTracker, processTracker, events, serverAlerts, thresholdAlerts);
	serverMonitor = new ServerMonitor(store, events, serverAlerts);
	pleskHeartbeat = new PleskHeartbeat(store, events, serverAlerts, scheduler);
	alertMonitor = new AlertMonitor(store, events);
	alertMonitor.start();
	retention = new RetentionCleaner(store);
	retention.start();
	await scheduler.startAll();
	await serverMonitor.startAll();
	await pleskHeartbeat.startAll();

	app = await buildApp({
		store,
		scheduler,
		serverMonitor,
		serverAlerts,
		thresholdAlerts,
		pleskHeartbeat,
		cpuTracker,
		processTracker,
		events
	});
	await app.listen({ host: config.host, port: config.port });
	logEvent('info', 'startup', `escuchando en ${config.host}:${config.port}`);
} catch (error) {
	logEvent('fatal', 'startup', errorText(error));
	await app?.close().catch(() => { });
	await store?.close().catch(() => { });
	process.exit(1);
}

async function shutdown(signal: string): Promise<void> {
	app?.log.info({ signal }, 'cerrando servidor');
	alertMonitor?.stop();
	retention?.stop();
	serverAlerts?.stopAll();
	thresholdAlerts?.stopAll();
	pleskHeartbeat?.stopAll();
	serverMonitor?.stopAll();
	scheduler?.stopAll();
	await app?.close();
	await store?.close();
	process.exit(0);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.once(signal, () => void shutdown(signal));
}
