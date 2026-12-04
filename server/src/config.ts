/**
 * Configuracion del servidor, toda por variables de entorno.
 *
 * La base de datos sigue el mismo esquema de conexion que el resto de servicios
 * Node del servidor (hbf_ai): MySQL/MariaDB en localhost con `mysql2`, usuario
 * y password comunes y una base por aplicacion.
 */

export interface DbConfig {
	host: string;
	port: number;
	user: string;
	password: string;
	database: string;
	connectionLimit: number;
}

function requiredEnv(name: string): string {
	const value = process.env[name];
	if (value === undefined || value === '') {
		throw new Error(`Falta la variable de entorno ${name}`);
	}
	return value;
}

function parseInteger(value: string | undefined, fallback: number, min: number, max: number): number {
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
	return parsed;
}

export const config = {
	host: process.env.HOST ?? '0.0.0.0',
	port: parseInteger(process.env.PORT, 8080, 1, 65_535),
	/** Origen permitido por CORS (`*` en desarrollo; una URL concreta en produccion). */
	corsOrigin: process.env.CORS_ORIGIN ?? '*',
	/**
	 * Token interno: autoriza el alta de usuarios (`X-Admin-Token`) y sirve
	 * como credencial de los endpoints autenticados (sin login ni rotacion).
	 */
	adminToken: process.env.ADMIN_TOKEN?.trim() || null,
	/**
	 * Cadencia de latido por defecto, en segundos. Solo siembra el valor de
	 * `settings` y las altas nuevas; cada servidor guarda el suyo.
	 */
	heartbeatSec: parseInteger(process.env.HEARTBEAT_SEC, 15, 5, 3600),
	db: {
		host: process.env.DB_HOST ?? 'localhost',
		port: parseInteger(process.env.DB_PORT, 3306, 1, 65_535),
		user: requiredEnv('DB_USER'),
		password: requiredEnv('DB_PASSWORD'),
		database: process.env.DB_NAME ?? 'plesk_dashboard',
		connectionLimit: parseInteger(process.env.DB_CONNECTION_LIMIT, 10, 1, 50)
	} satisfies DbConfig
};
