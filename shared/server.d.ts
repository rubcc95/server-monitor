/** Configuracion y DTO de servidores (compartidos por la app y el servidor). */

export type ServerKind = 'plesk' | 'daemon';

/** Configuracion editable de un servidor (compartida por `Server` y `ServerInput`). */
export interface ServerSettings {
	kind: ServerKind;
	name: string;
	/** En Plesk es la URL; en Daemon, el host o la IP. */
	baseUrl: string;
	/** Usuario del daemon. Vacio = usar la cuenta actual del equipo. */
	winUser: string;
	/** Intervalo de sondeo propio del servidor, en segundos. */
	intervalSec: number;
	/** Cada cuantos segundos se comprueba que el servidor sigue vivo, sin snapshot. */
	heartbeatSec: number;
	/** Latidos fallidos consecutivos antes de lanzar la alerta `warn` ("no ha respondido"). */
	warnAfterMisses: number;
	/** Latidos fallidos consecutivos antes de escalar la alerta a `error` ("caido"). */
	errorAfterMisses: number;
	/** Umbrales en porcentaje (0-100); `load` es carga por nucleo. */
	cpuWarn: number;
	cpuCrit: number;
	memWarn: number;
	memCrit: number;
	diskWarn: number;
	diskCrit: number;
	loadWarn: number;
	loadCrit: number;
}

/**
 * Servidor tal y como lo consume la app.
 *
 * Nota: `apiKey` se mantiene mientras el escritorio siga sondeando Plesk. En
 * cuanto el servidor central recoja los datos, la API publica debera exponer
 * una variante sin secretos.
 */
export interface Server extends ServerSettings {
	id: number;
	apiKey: string;
	monitorDomainId: number;
	/** Hay una contrasena guardada (nunca se devuelve en claro). */
	hasPassword: boolean;
	createdAt: number;
}

export interface ServerInput extends ServerSettings {
	id?: number | null;
	apiKey: string;
	monitorDomainId: number;
	/** Solo en escritura: si va vacia o ausente, se conserva la actual. */
	winPassword?: string;
	clearWinPassword?: boolean;
}

/**
 * Servidor tal y como lo expone el servidor central. Nunca incluye `apiKey`
 * ni `winPassword`.
 */
export interface ServerPublic extends ServerSettings {
	id: number;
	monitorDomainId: number;
	hasPassword: boolean;
	createdAt: number;
	/** Ultimo snapshot recibido del agente Daemon; `null` si nunca se ha visto. */
	lastSeenAt: number | null;
}

export interface ServerCreateRequest extends ServerSettings {
	/** Solo Plesk: credenciales de administrador para descubrir el dominio y crear la API key. */
	login?: string;
	password?: string;
}

export type ServerUpdateRequest = ServerCreateRequest;

export interface ServerCreateResult {
	server: ServerPublic;
}
