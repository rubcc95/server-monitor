import type { LogRow } from 'server-monitor-shared';
import { api } from '$storage';

/** Maximo de logs que se conservan en memoria. */
const MAX_ENTRIES = 200;
/** Ventana del historico inicial. */
const HISTORY_DAYS = 7;

/**
 * Logs recibidos por SSE y los ultimos persistidos.
 *
 * Las actualizaciones en vivo llegan por `push`; `load` recupera el historico
 * de la base de datos al entrar en la pagina de logs.
 */
class LogFeed {
	/** Mas reciente primero. */
	entries = $state<LogRow[]>([]);
	/** Logs sin leer segun el servidor. */
	unread = $state(0);
	loading = $state(false);
	error = $state<string | null>(null);

	push(entry: LogRow): void {
		if (this.entries.some((item) => item.id === entry.id)) return;
		this.entries = [entry, ...this.entries].slice(0, MAX_ENTRIES);
		if (!entry.read) this.unread += 1;
	}

	/** Fija el contador con el valor autoritativo del servidor. */
	setUnread(value: number): void {
		this.unread = value;
	}

	/** Cambia el estado de lectura en el servidor y aplica la respuesta. */
	async setRead(id: number, read: boolean): Promise<void> {
		try {
			const result = await api.setLogRead(id, read);
			this.applyRead(result.log.id, result.log.read, result.unread);
			this.error = null;
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	/** Marca todos los logs como leidos en el servidor y aplica la respuesta. */
	async markAllRead(): Promise<void> {
		try {
			const result = await api.markAllLogsRead();
			this.applyReadAll(result.unread);
			this.error = null;
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	/** Aplica un cambio de lectura recibido (respuesta o evento SSE). */
	applyRead(id: number, read: boolean, unread: number): void {
		this.entries = this.entries.map((entry) => (entry.id === id ? { ...entry, read } : entry));
		this.unread = unread;
	}

	/** Marca como leidas todas las entradas en memoria (respuesta o evento SSE). */
	applyReadAll(unread: number): void {
		this.entries = this.entries.map((entry) => (entry.read ? entry : { ...entry, read: true }));
		this.unread = unread;
	}

	/** Elimina el log en el servidor y lo quita de la lista. */
	async remove(id: number): Promise<void> {
		try {
			const result = await api.deleteLog(id);
			this.applyDelete(result.id, result.unread);
			this.error = null;
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	/** Quita un log eliminado (respuesta o evento SSE). */
	applyDelete(id: number, unread: number): void {
		this.entries = this.entries.filter((entry) => entry.id !== id);
		this.unread = unread;
	}

	async load(): Promise<void> {
		this.loading = true;
		try {
			const since = Date.now() - HISTORY_DAYS * 86_400_000;
			const rows = await api.listLogs(since, MAX_ENTRIES);
			this.#merge(rows);
			this.error = null;
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			this.loading = false;
		}
	}

	/** Mezcla el historico con los eventos que hayan llegado mientras tanto. */
	#merge(rows: LogRow[]): void {
		const byId = new Map<number, LogRow>();
		// Las filas de la base mandan sobre las copias que ya hubiera en memoria.
		for (const row of [...this.entries, ...rows]) {
			if (!byId.has(row.id)) byId.set(row.id, row);
		}
		this.entries = [...byId.values()]
			.sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)
			.slice(0, MAX_ENTRIES);
	}

	clear(): void {
		this.entries = [];
	}
}

export const logs = new LogFeed();
