import type { CpuCounters, SnapshotInput, StampedSnapshot } from 'server-monitor-shared';

const NO_CPU = {
	cpuUser: undefined,
	cpuSystem: undefined,
	cpuBusy: undefined,
	cpuIowait: undefined
};

/** Reconstruye los contadores crudos que llegan en el snapshot. */
function countersOf(snapshot: SnapshotInput): CpuCounters | null {
	const {
		cpuUserJiffies,
		cpuSystemJiffies,
		cpuIdleJiffies,
		cpuIowaitJiffies,
		cpuTotalJiffies
	} = snapshot;
	if (
		typeof cpuUserJiffies !== 'number' ||
		typeof cpuSystemJiffies !== 'number' ||
		typeof cpuIdleJiffies !== 'number' ||
		typeof cpuIowaitJiffies !== 'number' ||
		typeof cpuTotalJiffies !== 'number'
	) {
		return null;
	}
	return {
		user: cpuUserJiffies,
		system: cpuSystemJiffies,
		idle: cpuIdleJiffies,
		iowait: cpuIowaitJiffies,
		total: cpuTotalJiffies,
		// `btime` ya no viaja en el payload: un delta negativo delata el reinicio.
		bootTime: 0
	};
}

/**
 * Deriva los porcentajes restando el sondeo anterior. El tiempo ya va dentro
 * de los jiffies (1 jiffy = 10 ms de CPU), asi que basta con la proporcion.
 *
 * - `iowait` cuenta como tiempo libre.
 * - Un delta negativo o una ventana nula significa que los contadores se
 *   reiniciaron (reboot): no hay dato fiable.
 */
function deriveCpu(
	prev: CpuCounters | null,
	cur: CpuCounters
): {
	cpuUser: number | undefined;
	cpuSystem: number | undefined;
	cpuBusy: number | undefined;
	cpuIowait: number | undefined;
} {
	if (!prev) return { ...NO_CPU };

	const user = cur.user - prev.user;
	const system = cur.system - prev.system;
	const idle = cur.idle - prev.idle;
	const iowait = cur.iowait - prev.iowait;
	const total = cur.total - prev.total;
	if (total <= 0 || user < 0 || system < 0 || idle < 0 || iowait < 0) return { ...NO_CPU };

	return {
		cpuUser: (user / total) * 100,
		cpuSystem: (system / total) * 100,
		cpuBusy: ((total - idle - iowait) / total) * 100,
		cpuIowait: (iowait / total) * 100
	};
}

/**
 * Guarda en memoria los ultimos contadores de cada servidor y convierte los
 * jiffies del snapshot en porcentajes. Los contadores no se persisten.
 */
export class CpuTracker {
	readonly #last = new Map<number, CpuCounters>();

	/**
	 * Devuelve el snapshot con los porcentajes calculados.
	 *
	 * Si el snapshot no trae jiffies se respetan los porcentajes que ya incluya
	 * (por ejemplo, un agente que mida por su cuenta). En ambos casos el
	 * resultado se guarda sin contadores.
	 */
	apply(serverId: number, snapshot: StampedSnapshot): StampedSnapshot {
		const counters = countersOf(snapshot);
		if (!counters) return snapshot;

		const previous = this.#last.get(serverId) ?? null;
		const cpu = deriveCpu(previous, counters);
		this.#last.set(serverId, counters);

		return {
			...snapshot,
			...cpu,
			cpuUserJiffies: undefined,
			cpuSystemJiffies: undefined,
			cpuIdleJiffies: undefined,
			cpuIowaitJiffies: undefined,
			cpuTotalJiffies: undefined
		};
	}

	/** Olvida el estado de un servidor (al borrarlo o al cambiar su sondeo). */
	reset(serverId: number): void {
		this.#last.delete(serverId);
	}
}
