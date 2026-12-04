import type { AppSettings } from 'server-monitor-shared';
import { config } from './config.js';

/**
 * Configuracion inicial de la tabla `settings`.
 *
 * Solo se usa para sembrar la fila la primera vez; a partir de ahi manda lo
 * que haya guardado en la base de datos.
 */
export const DEFAULT_SETTINGS: AppSettings = {
	intervalSec: 300,
	heartbeatSec: config.heartbeatSec,
	cpuWarn: 80,
	cpuCrit: 95,
	memWarn: 80,
	memCrit: 95,
	diskWarn: 92,
	diskCrit: 98,
	loadWarn: 1,
	loadCrit: 2,
	historyDays: 7,
	historyPoints: 300,
	snapshotRetentionDays: 7,
	readLogRetentionDays: 7,
	cleanupIntervalHours: 6
};
