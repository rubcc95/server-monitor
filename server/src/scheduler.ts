import type {
	PctProcess,
	ProcessInfo,
	SnapshotRow,
	StampedSnapshot
} from 'server-monitor-shared';
import { collect, collectProcesses } from './collectors/plesk.js';
import type { CpuTracker } from './cpuTracker.js';
import type { EventHub } from './events.js';
import type { ProcessTracker } from './processTracker.js';
import type { ServerAlerts } from './serverAlerts.js';
import type { ServerRow, Store } from './store.js';
import type { ThresholdAlerts } from './thresholdAlerts.js';

/** Suelo del intervalo: evita machacar Plesk con sondeos muy seguidos. */
const MIN_INTERVAL_SEC = 5;

/** Maximo de procesos que se guardan en cada lista. */
const PROCESS_LIMIT = 10;

interface Entry {
	timer: NodeJS.Timeout | null;
}

/** Separa la union de procesos en el top de CPU y el top de RAM. */
function splitProcesses(processes: ProcessInfo[]): { cpu: PctProcess[]; ram: PctProcess[] } {
	const toProcess = (process: ProcessInfo, pct: number): PctProcess => ({
		user: process.user,
		pid: process.pid,
		pct,
		command: process.command
	});

	return {
		cpu: [...processes]
			.sort((a, b) => b.cpuPct - a.cpuPct)
			.slice(0, PROCESS_LIMIT)
			.map((process) => toProcess(process, process.cpuPct)),
		ram: [...processes]
			.sort((a, b) => b.memPct - a.memPct)
			.slice(0, PROCESS_LIMIT)
			.map((process) => toProcess(process, process.memPct))
	};
}

/**
 * Scheduler de sondeos Plesk: un temporizador por servidor, con su propio
 * intervalo. Los contadores previos de CPU los conserva `CpuTracker`.
 * Los servidores Daemon no se programan: sus snapshots llegan del agente.
 */
export class Scheduler {
	readonly #store: Store;
	readonly #cpu: CpuTracker;
	readonly #processes: ProcessTracker;
	readonly #events: EventHub;
	readonly #alerts: ServerAlerts;
	readonly #thresholds: ThresholdAlerts;
	readonly #entries = new Map<number, Entry>();
	readonly #inflight = new Map<number, Promise<SnapshotRow | null>>();

	constructor(
		store: Store,
		cpuTracker: CpuTracker,
		processTracker: ProcessTracker,
		events: EventHub,
		alerts: ServerAlerts,
		thresholds: ThresholdAlerts
	) {
		this.#store = store;
		this.#cpu = cpuTracker;
		this.#processes = processTracker;
		this.#events = events;
		this.#alerts = alerts;
		this.#thresholds = thresholds;
	}

	/** Arranca el sondeo de todos los servidores Plesk ya configurados. */
	async startAll(): Promise<void> {
		for (const server of await this.#store.listServers()) {
			if (server.kind !== 'plesk') continue;
			this.schedule(server);
		}
	}

	/** (Re)programa un servidor. El primer sondeo se lanza de inmediato. */
	schedule(server: ServerRow): void {
		this.unschedule(server.id);
		const entry: Entry = { timer: null };
		this.#entries.set(server.id, entry);

		void this.refresh(server.id).catch((error) =>
			console.error(`[scheduler] sondeo inicial del servidor ${server.id}:`, error)
		);

		entry.timer = setInterval(
			() =>
				void this.refresh(server.id).catch((error) =>
					console.error(`[scheduler] sondeo del servidor ${server.id}:`, error)
				),
			Math.max(MIN_INTERVAL_SEC, server.intervalSec) * 1000
		);
	}

	unschedule(id: number): void {
		const entry = this.#entries.get(id);
		if (entry?.timer) clearInterval(entry.timer);
		this.#entries.delete(id);
		this.#inflight.delete(id);
	}

	stopAll(): void {
		for (const id of [...this.#entries.keys()]) this.unschedule(id);
	}

	/** Fuerza un sondeo ahora; si ya hay uno en curso, devuelve ese mismo. */
	refresh(id: number): Promise<SnapshotRow | null> {
		const existing = this.#inflight.get(id);
		if (existing) return existing;

		const promise = this.#collectAndStore(id).finally(() => this.#inflight.delete(id));
		this.#inflight.set(id, promise);
		return promise;
	}

	/** Hay un sondeo completo en curso para ese servidor. */
	isInflight(id: number): boolean {
		return this.#inflight.has(id);
	}

	async #collectAndStore(id: number): Promise<SnapshotRow | null> {
		const server = await this.#store.getServer(id);
		if (!server || server.kind !== 'plesk') return null;

		const collected = await collect(server);
		// La hora la pone el servidor al recibir el sondeo, nunca el colector.
		const snapshot: StampedSnapshot = { ...collected, collectedAt: Date.now() };

		let processes: ProcessInfo[] | null = null;
		try {
			processes = await collectProcesses(server);
		} catch (error) {
			// Los procesos son complementarios: el snapshot se guarda igualmente
			// y se conservan los ultimos procesos conocidos.
			console.error(`[scheduler] procesos del servidor ${id}:`, error);
		}

		const enriched: StampedSnapshot = { ...snapshot };
		if (processes) {
			const split = splitProcesses(processes);
			enriched.processes = { type: 'pct', cpu: split.cpu, ram: split.ram };
		}
		const withCpu = this.#cpu.apply(id, enriched);
		const normalized = this.#processes.apply(id, withCpu);
		const rowId = await this.#store.insertSnapshot(id, normalized);
		const { processes: processList, ...rest } = normalized;
		const row: SnapshotRow = { ...rest, id: rowId, serverId: id };

		// Un sondeo correcto tambien es una senal de vida para `agentHealth`.
		if (normalized.reachable) await this.#store.touchServer(id);

		await this.#alerts.sync(server, normalized.reachable);
		await this.#thresholds.check(server, normalized);

		this.#events.publish({
			event: 'snapshot',
			snapshot: row,
			processes: processList?.type === 'pct' ? processList : undefined
		});

		return row;
	}
}
