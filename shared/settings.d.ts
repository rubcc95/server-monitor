/** Configuracion global persistida del servidor. */

/**
 * Valores por defecto de los servidores nuevos y limites del historico.
 *
 * Se guardan en la tabla `settings` (una sola fila) y se siembran al iniciar
 * el servidor si aun no existen. Cambiarlos en la base cambia los valores que
 * se aplican a las altas posteriores y al historico que se consulta.
 */
export interface AppSettings {
	/** Intervalo de sondeo por defecto, en segundos. */
	intervalSec: number;
	/** Cadencia de latido por defecto, en segundos. */
	heartbeatSec: number;
	/** Latidos fallidos consecutivos por defecto para alerta `warn`. */
	warnAfterMisses: number;
	/** Latidos fallidos consecutivos por defecto para alerta `error`. */
	errorAfterMisses: number;
	cpuWarn: number;
	cpuCrit: number;
	memWarn: number;
	memCrit: number;
	diskWarn: number;
	diskCrit: number;
	loadWarn: number;
	loadCrit: number;
	/** Dias maximos de historico que se consultan. */
	historyDays: number;
	/** Puntos maximos de historico que se devuelven. */
	historyPoints: number;
	/** Dias que se conservan los snapshots antes de borrarlos. */
	snapshotRetentionDays: number;
	/** Dias que se conservan los logs ya leidos antes de borrarlos. */
	readLogRetentionDays: number;
	/** Horas entre barridos de limpieza de la base de datos. */
	cleanupIntervalHours: number;
}
