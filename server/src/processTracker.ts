import type { AccProcess, PctProcess, StampedSnapshot } from 'server-monitor-shared';

const TOP_PROCESSES = 10;

interface PreviousProcess {
	cpu: number;
	startTime?: number;
}

interface ServerState {
	collectedAt: number;
	processes: Map<string, PreviousProcess>;
}

function clampPct(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(100, Math.max(0, value));
}

function processKey(process: { pid: number; startTime?: number }): string {
	return `${process.pid}:${process.startTime ?? ''}`;
}

function toPct(process: AccProcess, pct: number): PctProcess {
	return {
		user: process.user,
		pid: process.pid,
		pct: clampPct(pct),
		command: process.command
	};
}

/**
 * Convierte acumulados de CPU por proceso en porcentajes.
 *
 * - Si el snapshot trae `pct`, se respeta tal cual (el agente ya lo calculo).
 * - Si trae `acc`, se compara con el snapshot anterior de ese servidor.
 *
 * La memoria es instantanea: no necesita delta, solo `ram / memTotalMb`.
 * El estado de los acumulados vive en memoria y no se persiste.
 */
export class ProcessTracker {
	readonly #state = new Map<number, ServerState>();

	apply(serverId: number, snapshot: StampedSnapshot): StampedSnapshot {
		const processes = snapshot.processes;
		if (!processes) return snapshot;

		if (processes.type === 'pct') {
			// El formato pct ya viene ordenado; no se mezcla con estado acumulado.
			this.#state.delete(serverId);
			return {
				...snapshot,
				processes: {
					type: 'pct',
					cpu: processes.cpu.slice(0, TOP_PROCESSES),
					ram: processes.ram.slice(0, TOP_PROCESSES)
				}
			};
		}

		const previous = this.#state.get(serverId) ?? null;
		const elapsedMs = previous ? snapshot.collectedAt - previous.collectedAt : 0;
		const cores = snapshot.cores ?? 0;
		const memTotalMb = snapshot.memTotalMb ?? 0;
		const cpu: PctProcess[] = [];
		const ram: PctProcess[] = [];

		for (const process of processes.processes) {
			const previousProcess = previous?.processes.get(processKey(process));

			if (
				previousProcess &&
				elapsedMs > 0 &&
				cores > 0 &&
				process.cpu >= previousProcess.cpu
			) {
				const delta = process.cpu - previousProcess.cpu;
				cpu.push(toPct(process, (delta / (elapsedMs * cores)) * 100));
			}

			if (memTotalMb > 0) {
				ram.push(toPct(process, (process.ram / memTotalMb) * 100));
			}
		}

		cpu.sort((a, b) => b.pct - a.pct);
		ram.sort((a, b) => b.pct - a.pct);

		this.#state.set(serverId, {
			collectedAt: snapshot.collectedAt,
			processes: new Map(
				processes.processes.map((process): [string, PreviousProcess] => [
					processKey(process),
					{ cpu: process.cpu, startTime: process.startTime }
				])
			)
		});

		return {
			...snapshot,
			processes: {
				type: 'pct',
				cpu: cpu.slice(0, TOP_PROCESSES),
				ram: ram.slice(0, TOP_PROCESSES)
			}
		};
	}

	reset(serverId: number): void {
		this.#state.delete(serverId);
	}
}
