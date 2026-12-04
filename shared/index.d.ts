/**
 * Contrato de tipos compartido entre la app (`app/`) y el servidor (`server/`).
 *
 * Es un paquete solo de tipos: no genera JavaScript ni debe importarse como
 * valor. La app lo reexporta desde `app/src/lib/types.ts`; el servidor lo usa
 * para tipar los DTO de la API.
 *
 * La implementacion vive repartida por dominio:
 * - `auth.d.ts`: login, sesiones y evento `auth` del SSE.
 * - `server.d.ts`: configuracion de servidores y DTO de alta/edicion.
 * - `settings.d.ts`: configuracion global persistida del servidor.
 * - `snapshot.d.ts`: metricas crudas, procesos y sondeos.
 * - `serverInfo.d.ts`: vista agregada del ultimo sondeo.
 * - `agent.d.ts`: contrato del agente Daemon.
 * - `logs.d.ts`: registros de la aplicacion.
 * - `alert.d.ts`: alertas persistentes y su token de desactivacion.
 * - `events.d.ts`: eventos SSE.
 */

export type * from './auth.js';
export type * from './server.js';
export type * from './settings.js';
export type * from './snapshot.js';
export type * from './serverInfo.js';
export type * from './agent.js';
export type * from './logs.js';
export type * from './alert.js';
export type * from './events.js';
