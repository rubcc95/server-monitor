import type { ProcessInfo } from './types';

/** Paleta para procesos sobre fondo oscuro; evita grises para no confundir con «resto». */
const PROCESS_PALETTE = [
	'#38bdf8',
	'#a78bfa',
	'#f472b6',
	'#fb923c',
	'#4ade80',
	'#facc15',
	'#22d3ee',
	'#f87171',
	'#c084fc',
	'#34d399',
	'#60a5fa',
	'#e879f9',
	'#2dd4bf',
	'#fb7185',
	'#a3e635',
	'#f59e0b',
	'#818cf8',
	'#fda4af',
	'#67e8f9',
	'#86efac'
] as const;

export const OTHER_COLOR = '#64748b';
export const FREE_COLOR = '#25324a';

/** Fila de la leyenda de un donut de uso (CPU o RAM). */
export interface LegendEntry {
	key: string;
	pid: number | null;
	label: string;
	command: string;
	user: string;
	value: number;
	color: string;
	meta: string;
	/** Fila atenuada. Por defecto, las entradas que no son un proceso. */
	secondary?: boolean;
}

/** Datos completos de un donut: segmentos, leyenda y uso medido. */
export interface DonutData {
	segments: DonutSegment[];
	entries: LegendEntry[];
	used: number;
}

export interface DonutSegment {
	key: string;
	label: string;
	value: number;
	color: string;
	user?: string;
	pid?: number | null;
	command?: string;
	/** Nota para segmentos especiales («fuera del top 10», «capacidad sin usar»). */
	meta?: string;
}

/** Datos de la tooltip custom de un proceso o segmento. */
export interface ProcessTooltipData {
	label: string;
	value: number;
	color: string;
	user?: string;
	pid?: number | null;
	command?: string;
	note?: string;
	x: number;
	y: number;
}

/** Asigna un color distinto a cada PID; el orden de la lista define la paleta. */
export function assignProcessColors(processes: ProcessInfo[]): Map<number, string> {
	const colors = new Map<number, string>();
	processes.forEach((proc, index) => {
		colors.set(proc.pid, PROCESS_PALETTE[index % PROCESS_PALETTE.length]!);
	});
	return colors;
}

/** Nombre corto del proceso a partir del comando completo. */
export function commandLabel(command: string): string {
	const first = command.trim().split(/\s+/)[0] ?? '';
	if (!first) return '(desconocido)';
	const base = first.split('/').pop() ?? first;
	return base.replace(/^\[/, '').replace(/\]$/, '') || first;
}
