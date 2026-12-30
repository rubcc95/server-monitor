import type { AppSettings } from 'server-monitor-shared';
import { DEFAULT_ERROR_AFTER_MISSES, DEFAULT_WARN_AFTER_MISSES } from './agentHealth.js';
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
	warnAfterMisses: DEFAULT_WARN_AFTER_MISSES,
	errorAfterMisses: DEFAULT_ERROR_AFTER_MISSES,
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
