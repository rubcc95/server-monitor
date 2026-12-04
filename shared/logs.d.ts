/** Registro de eventos de la aplicacion. */

export interface Log {
	mode: 'error' | 'warn' | 'info';
	code?: number;
	/** Origen del log; si falta, se muestra el dominio en su lugar. */
	source: string | null;
	domain?: string;
	message: string;
	/** Color CSS opcional con el que se resalta el aviso. */
	color?: string;
	/**
	 * Estado de lectura. Si se omite, el servidor usa `false` para error/warn
	 * y `true` para info.
	 */
	read?: boolean;
}

/** Log ya persistido: lo que devuelve la API y se difunde por SSE. */
export interface LogRow extends Omit<Log, 'read'> {
	id: number;
	/** Epoch en milisegundos. */
	createdAt: number;
	/** Estado de lectura persistido por el servidor. */
	read: boolean;
}

/** Respuesta al cambiar el estado de lectura de un log. */
export interface LogReadResult {
	log: LogRow;
	/** Total de logs sin leer en el servidor tras el cambio. */
	unread: number;
}

/** Respuesta al marcar todos los logs como leidos. */
export interface LogReadAllResult {
	/** Numero de logs que pasaron de no leido a leido. */
	updated: number;
	/** Total de logs sin leer en el servidor tras el cambio. */
	unread: number;
}

/** Respuesta al eliminar un log. */
export interface LogDeleteResult {
	id: number;
	/** Total de logs sin leer en el servidor tras el borrado. */
	unread: number;
}
