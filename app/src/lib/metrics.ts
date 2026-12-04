import type { HistoryPoint, MetricPoint } from './types';

/** Ventanas visibles de las gráficas: 24 h, 1 semana y 1 h. */
export const METRIC_SCOPES = [86_400, 604_800, 3_600];

/** Puntos de CPU en porcentaje listos para la gráfica. */
export function cpuPoints(history: HistoryPoint[]): MetricPoint[] {
	return history.map((p) => ({ percentage: p.cpu, date: p.t }));
}

/** Puntos de RAM en porcentaje listos para la gráfica. */
export function memPoints(history: HistoryPoint[]): MetricPoint[] {
	return history.map((p) => ({ percentage: p.mem, date: p.t }));
}
