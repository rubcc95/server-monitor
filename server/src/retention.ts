import type { AppSettings } from 'server-monitor-shared';
import { DEFAULT_SETTINGS } from './settings.js';
import type { Store } from './store.js';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/**
 * Filas por sentencia `DELETE`: mantiene cada borrado corto para no bloquear
 * la tabla mientras el resto del servidor sigue leyendo y escribiendo.
 */
const BATCH_SIZE = 5_000;

/** Normaliza dias de retencion; nunca permite borrar por debajo de un dia. */
function retentionDays(value: number): number {
	return Math.max(1, Math.trunc(value) || 1);
}

/** Normaliza horas entre barridos; un valor invalido vuelve al defecto. */
function intervalHours(value: number): number {
	return Math.max(1, Math.trunc(value) || DEFAULT_SETTINGS.cleanupIntervalHours);
}

/**
 * Limpieza periodica de la base de datos.
 *
 * Cada barrido lee la configuracion persistida, borra los snapshots y los
 * logs leidos que superan su retencion y programa el siguiente barrido con la
 * frecuencia vigente. El primer barrido se lanza al arrancar para recuperar lo
 * acumulado mientras el servidor estaba apagado.
 */
export class RetentionCleaner {
	readonly #store: Store;
	#timer: NodeJS.Timeout | null = null;
	#stopped = true;

	constructor(store: Store) {
		this.#store = store;
	}

	start(): void {
		if (!this.#stopped) return;
		this.#stopped = false;
		void this.#cycle();
	}

	stop(): void {
		this.#stopped = true;
		if (this.#timer !== null) clearTimeout(this.#timer);
		this.#timer = null;
	}

	async #cycle(): Promise<void> {
		let hours = DEFAULT_SETTINGS.cleanupIntervalHours;
		try {
			const settings = await this.#store.getSettings();
			hours = intervalHours(settings.cleanupIntervalHours);
			await this.#sweep(settings);
		} catch (error) {
			console.error('[retention] barrido de limpieza:', error);
		} finally {
			this.#schedule(hours);
		}
	}

	#schedule(hours: number): void {
		if (this.#stopped) return;
		this.#timer = setTimeout(() => void this.#cycle(), hours * HOUR_MS);
	}

	async #sweep(settings: AppSettings): Promise<void> {
		const now = Date.now();
		const snapshotCutoff = now - retentionDays(settings.snapshotRetentionDays) * DAY_MS;
		const logCutoff = now - retentionDays(settings.readLogRetentionDays) * DAY_MS;

		const snapshots = await this.#deleteSnapshots(snapshotCutoff);
		const readLogs = await this.#deleteReadLogs(logCutoff);

		if (snapshots > 0 || readLogs > 0) {
			console.log(
				`[retention] borrados ${snapshots} snapshots y ${readLogs} logs leidos`
			);
		}
	}

	async #deleteSnapshots(cutoff: number): Promise<number> {
		let total = 0;
		for (;;) {
			const deleted = await this.#store.deleteSnapshotsBefore(cutoff, BATCH_SIZE);
			total += deleted;
			if (deleted < BATCH_SIZE) return total;
		}
	}

	async #deleteReadLogs(cutoff: number): Promise<number> {
		let total = 0;
		for (;;) {
			const deleted = await this.#store.deleteReadLogsBefore(cutoff, BATCH_SIZE);
			total += deleted;
			if (deleted < BATCH_SIZE) return total;
		}
	}
}
