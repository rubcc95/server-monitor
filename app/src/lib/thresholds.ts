import type { ServerSettings } from './types';

export interface Threshold {
	warn: number;
	crit: number;
}

export type MetricKey = 'cpu' | 'mem' | 'disk' | 'load';

export type Thresholds = Record<MetricKey, Threshold>;

/** Etiqueta legible de cada metrica, para mensajes de validacion. */
export const METRIC_LABELS: Record<MetricKey, string> = {
	cpu: 'CPU',
	mem: 'RAM',
	disk: 'Disco',
	load: 'Carga / nucleo'
};

/** Agrupa los umbrales planos del servidor en la forma que consumen las vistas. */
export function thresholdsOf(server: ServerSettings): Thresholds {
	return {
		cpu: { warn: server.cpuWarn, crit: server.cpuCrit },
		mem: { warn: server.memWarn, crit: server.memCrit },
		disk: { warn: server.diskWarn, crit: server.diskCrit },
		load: { warn: server.loadWarn, crit: server.loadCrit }
	};
}

/** `null` si todos los pares son validos; si no, el primer error encontrado. */
export function validateThresholds(thresholds: Thresholds): string | null {
	for (const key of Object.keys(thresholds) as MetricKey[]) {
		const { warn, crit } = thresholds[key];
		const label = METRIC_LABELS[key];
		if (
			typeof warn !== 'number' ||
			typeof crit !== 'number' ||
			!Number.isFinite(warn) ||
			!Number.isFinite(crit)
		) {
			return `Los umbrales de ${label} deben ser numericos`;
		}
		if (warn < 0 || crit < 0) return `Los umbrales de ${label} no pueden ser negativos`;
		if (warn >= crit) return `En ${label} el aviso debe ser menor que el critico`;
	}
	return null;
}
