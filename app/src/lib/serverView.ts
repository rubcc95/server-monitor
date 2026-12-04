/** Derivaciones compartidas por los paneles de detalle de un servidor. */

import {
	FREE_COLOR,
	OTHER_COLOR,
	assignProcessColors,
	commandLabel,
	type DonutData,
	type LegendEntry
} from './processColors';
import type { ProcessInfo, ServerInfoResponse, SnapshotRow } from './types';

export interface BreakdownRow {
	pid: number;
	label: string;
	command: string;
	user: string;
	cpuPct: number;
	memPct: number;
	cpuShare: number;
	ramShare: number;
	color: string;
}

// Colores del desglose de CPU por tipo de consumo (no son procesos).
const CPU_USER_COLOR = '#38bdf8';
const CPU_SYSTEM_COLOR = '#a78bfa';
const CPU_IRQ_COLOR = OTHER_COLOR;
const CPU_IOWAIT_COLOR = '#fbbf24';

/** Ultimo sondeo del servidor en la forma que consumen los paneles. */
export function snapshotOf(data: ServerInfoResponse, serverId: number): SnapshotRow {
	const usage = data.usages[data.usages.length - 1];
	return {
		id: 0,
		serverId,
		collectedAt: data.collectedAt ?? usage?.collectedAt ?? data.processesAt ?? 0,
		reachable: data.reachable,
		error: data.error,
		uptimeSec: data.uptimeSec,
		cores: data.cores,
		load1: data.load1,
		load5: data.load5,
		procsRunning: data.procsRunning,
		cpuBusy: data.cpuBusy,
		cpuUser: data.cpuUser,
		cpuSystem: data.cpuSystem,
		cpuIowait: data.cpuIowait,
		memTotalMb: data.memTotalMb ?? usage?.memTotalMb,
		memUsedMb: data.memUsedMb ?? usage?.memUsedMb,
		swapTotalMb: data.swapTotalMb,
		swapUsedMb: data.swapUsedMb,
		diskTotalMb: data.diskTotalMb,
		diskUsedMb: data.diskUsedMb,
		tcpTotal: data.tcpTotal,
		tcpEstablished: data.tcpEstablished
	};
}

/** Une los top de CPU y RAM en una sola lista de procesos. */
export function mergeProcesses(data: ServerInfoResponse): ProcessInfo[] {
	const merged = new Map<number, ProcessInfo>();
	for (const process of data.cpuProcesses) {
		merged.set(process.pid, {
			user: process.user,
			pid: process.pid,
			cpuPct: process.pct,
			memPct: 0,
			command: process.command
		});
	}
	for (const process of data.ramProcesses) {
		const current = merged.get(process.pid);
		if (current) current.memPct = process.pct;
		else {
			merged.set(process.pid, {
				user: process.user,
				pid: process.pid,
				cpuPct: 0,
				memPct: process.pct,
				command: process.command
			});
		}
	}
	return [...merged.values()];
}

/** Uso total del servidor, acotado a 0–100; null si no hay dato. */
export function clampPct(value: number | null | undefined): number | null {
	if (value === null || value === undefined || Number.isNaN(value)) return null;
	return Math.min(100, Math.max(0, value));
}

/** Ancho de una barra de proporcion, acotado a 0–100; 0 si no hay dato. */
export function barWidth(value: number | null | undefined): string {
	return `${(clampPct(value) ?? 0).toFixed(1)}%`;
}

/**
 * Procesos con su parte de CPU y RAM. La capacidad de CPU se reparte entre
 * todos los nucleos, igual que en el detalle.
 */
export function breakdownOf(data: ServerInfoResponse | null): BreakdownRow[] {
	if (!data) return [];

	const processes = mergeProcesses(data);
	const colors = assignProcessColors(processes);
	const cpuCapacity = data.cores
		? data.cores * 100
		: Math.max(
				100,
				processes.reduce((sum, proc) => sum + proc.cpuPct, 0)
			);

	return processes
		.map<BreakdownRow>((proc) => ({
			pid: proc.pid,
			label: commandLabel(proc.command),
			command: proc.command,
			user: proc.user,
			cpuPct: proc.cpuPct,
			memPct: proc.memPct,
			cpuShare: Math.max(0, (proc.cpuPct / cpuCapacity) * 100),
			ramShare: Math.max(0, proc.memPct),
			color: colors.get(proc.pid) ?? '#38bdf8'
		}))
		.sort(
			(a, b) => Math.max(b.cpuShare, b.ramShare) - Math.max(a.cpuShare, a.ramShare)
		);
}

/**
 * Cierra el donut de un top 10: procesos + otros + libre.
 * «Otros» = uso medido − lo atribuido a esos 10 procesos.
 */
export function buildDonut(
	rows: BreakdownRow[],
	mode: 'cpu' | 'ram',
	measured: number | null
): DonutData {
	const rawShares = rows.map((proc) => (mode === 'cpu' ? proc.cpuShare : proc.ramShare));
	const rawTotal = rawShares.reduce((sum, value) => sum + Math.max(0, value), 0);
	const used = measured ?? Math.min(100, rawTotal);
	// Si los 10 procesos superan el uso medido (el %CPU de ps es una media), se escalan.
	const scale = rawTotal > used && rawTotal > 0 ? used / rawTotal : 1;

	const entries: LegendEntry[] = rows.map((proc, index) => ({
		key: String(proc.pid),
		pid: proc.pid,
		label: proc.label,
		command: proc.command,
		user: proc.user,
		value: Math.max(0, (rawShares[index] ?? 0) * scale),
		color: proc.color,
		meta: ''
	}));

	const listed = entries.reduce((sum, entry) => sum + entry.value, 0);
	const others = Math.max(0, used - listed);
	const free = Math.max(0, 100 - used);

	// «Otros» y «libre» siempre están en la lista, aunque su valor sea 0.0%.
	entries.push({
		key: 'others',
		pid: null,
		label: 'Otros procesos',
		command: '',
		user: '',
		value: others,
		color: OTHER_COLOR,
		meta: mode === 'cpu' ? 'fuera del top 10 de CPU' : 'fuera del top 10 de RAM'
	});
	entries.push({
		key: 'free',
		pid: null,
		label: 'Libre',
		command: '',
		user: '',
		value: free,
		color: FREE_COLOR,
		meta: mode === 'cpu' ? 'capacidad sin usar' : 'memoria disponible'
	});

	return {
		used,
		entries,
		segments: entries.map((entry) => ({
			key: entry.key,
			label: entry.label,
			value: entry.value,
			color: entry.color,
			user: entry.user || undefined,
			pid: entry.pid,
			command: entry.command || undefined,
			meta: entry.meta
		}))
	};
}

/**
 * Desglose de CPU por tipo de consumo. El centro del donut es `cpuBusy`
 * (usuario + sistema + irq/steal); iowait y libre completan el circulo hasta 100.
 */
export function buildCpuTypeDonut(
	row: SnapshotRow | null,
	measured: number | null,
	daemon: boolean
): DonutData {
	const user = row?.cpuUser ?? null;
	const system = row?.cpuSystem ?? null;
	const iowait = row?.cpuIowait ?? null;
	const busy = measured;
	if (user === null || system === null || iowait === null || busy === null) {
		return { used: 0, entries: [], segments: [] };
	}
	const irq = Math.max(0, busy - user - system);
	const idle = Math.max(0, 100 - busy - iowait);

	const entries: LegendEntry[] = [
		{
			key: 'user',
			pid: null,
			label: 'Usuario',
			command: '',
			user: '',
			value: user,
			color: CPU_USER_COLOR,
			meta: ''
		},
		{
			key: 'system',
			pid: null,
			label: 'Sistema',
			command: '',
			user: '',
			value: system,
			color: CPU_SYSTEM_COLOR,
			meta: ''
		},
		{
			key: 'irq',
			pid: null,
			label: 'IRQ / steal',
			command: '',
			user: '',
			value: irq,
			color: CPU_IRQ_COLOR,
			meta: ''
		},
		{
			key: 'iowait',
			pid: null,
			label: 'Iowait',
			command: '',
			user: '',
			value: iowait,
			color: CPU_IOWAIT_COLOR,
			meta: ''
		},
		{
			key: 'idle',
			pid: null,
			label: 'Libre',
			command: '',
			user: '',
			value: idle,
			color: FREE_COLOR,
			meta: '',
			secondary: true
		}
	];

	// Los servidores Daemon no tienen iowait ni tiempo IRQ separado: usuario +
	// sistema ya cubren toda la CPU ocupada.
	const shown = daemon
		? entries.filter((entry) => entry.key !== 'iowait' && entry.key !== 'irq')
		: entries;

	return {
		used: busy,
		entries: shown,
		segments: shown.map((entry) => ({
			key: entry.key,
			label: entry.label,
			value: entry.value,
			color: entry.color,
			meta: entry.meta
		}))
	};
}
