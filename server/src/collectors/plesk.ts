import type {
	CpuCounters,
	DiskUsage,
	LoadAverage,
	ProcessInfo,
	Server,
	SnapshotInput
} from 'server-monitor-shared';

/**
 * Colector de servidores Plesk.
 *
 * Puerto de `app/src/lib/collector.ts`: el script, el parseo y la derivacion de
 * CPU son identicos. La unica diferencia es que corre en Node, asi que usa el
 * `fetch` global (sin CORS ni restricciones de navegador) y anade timeout.
 */

interface ExecResult {
	code: number;
	stdout: string;
	stderr: string;
	message?: string;
}

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * Script bash que imprime secciones separadas por marcadores.
 * Lee /proc y utilidades basicas: funciona como usuario de suscripcion.
 *
 * `@@STAT` se lee una sola vez: los contadores de `/proc/stat` son acumulados
 * desde el arranque y el porcentaje se deriva restando el sondeo anterior
 * (ver `CpuTracker`). No hace falta esperar dentro del script.
 */
const PROBE_SCRIPT = [
	'echo @@LOAD; cat /proc/loadavg',
	'echo @@NPROC; nproc',
	'echo @@UPTIME; cut -d" " -f1 /proc/uptime',
	"echo @@MEM; grep -E '^(MemTotal|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo",
	"echo @@STAT; grep '^cpu ' /proc/stat",
	'echo @@DISK; df -P -k / | tail -n +2',
	"echo @@TCP; ss -s 2>/dev/null | head -2 || echo 'n/a'"
].join('; ');

/**
 * Lista de procesos del sondeo. Union del top 10 por CPU y el top 10 por
 * memoria, deduplicada por PID. Se guarda en `servers`, no en `snapshots`.
 */
const PROCESS_SCRIPT = [
	'echo @@PSCPU; LC_ALL=C ps -eo user=,pid=,pcpu=,pmem=,args= --sort=-pcpu | head -n 10',
	'echo @@PSMEM; LC_ALL=C ps -eo user=,pid=,pcpu=,pmem=,args= --sort=-pmem | head -n 10'
].join('; ');

async function exec(server: Server, command: string[]): Promise<ExecResult> {
	const base = server.baseUrl.replace(/\/+$/, '');
	const url = `${base}/api/v2/domains/${server.monitorDomainId}/exec`;
	const res = await fetch(url, {
		method: 'POST',
		headers: {
			'X-API-Key': server.apiKey,
			Accept: 'application/json',
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({ command }),
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
	});
	if (!res.ok) {
		throw new Error(`Plesk respondio HTTP ${res.status} ${res.statusText}`);
	}
	return (await res.json()) as ExecResult;
}

function splitSections(stdout: string): Map<string, string[]> {
	const sections = new Map<string, string[]>();
	let current = '';
	for (const line of stdout.split(/\r?\n/)) {
		if (line.startsWith('@@')) {
			current = line.slice(2).trim();
			sections.set(current, []);
		} else if (current) {
			sections.get(current)?.push(line);
		}
	}
	return sections;
}

function section(sections: Map<string, string[]>, name: string): string[] {
	return (sections.get(name) ?? []).map((l) => l.trim()).filter(Boolean);
}

/** Lee `/proc/loadavg` por posiciones con nombre en vez de por indices sueltos. */
function parseLoadAverage(rows: string[]): LoadAverage {
	const fields = (rows[0] ?? '').trim().split(/\s+/);
	const num = (value: string | undefined): number | undefined => {
		if (!value) return undefined;
		const n = Number(value);
		return Number.isFinite(n) ? n : undefined;
	};
	// El cuarto campo tiene la forma `ejecutandose/total`.
	const [running, total] = (fields[3] ?? '').split('/');
	return {
		load1: num(fields[0]),
		load5: num(fields[1]),
		running: num(running),
		total: num(total)
	};
}

/** Lee los contadores acumulados de `/proc/stat`; `null` si la linea no es valida. */
function readCpuCounters(stat: string[]): CpuCounters | null {
	const line = stat[0];
	if (!line) return null;
	const f = line.replace(/^cpu\s+/, '').split(/\s+/).map(Number);
	if (f.length < 5 || f.some((n) => !Number.isFinite(n))) return null;
	const user = (f[0] ?? 0) + (f[1] ?? 0);
	const system = f[2] ?? 0;
	const idle = f[3] ?? 0;
	const iowait = f[4] ?? 0;
	const total = user + system + idle + iowait + (f[5] ?? 0) + (f[6] ?? 0) + (f[7] ?? 0);
	return {
		user,
		system,
		idle,
		iowait,
		total,
		// Los payloads ya no incluyen `btime`; el reinicio se detecta por deltas negativos.
		bootTime: 0
	};
}

function parseMemory(rows: string[]) {
	const value = (key: string): number | null => {
		const row = rows.find((r) => r.startsWith(key));
		if (!row) return null;
		return Number(row.split(/\s+/)[1]) / 1024; // kB -> MB
	};
	const total = value('MemTotal');
	const available = value('MemAvailable');
	const swapTotal = value('SwapTotal');
	const swapFree = value('SwapFree');
	if (total === null || available === null) {
		return {
			memTotalMb: undefined,
			memUsedMb: undefined,
			swapTotalMb: undefined,
			swapUsedMb: undefined
		};
	}
	return {
		memTotalMb: Math.round(total),
		memUsedMb: Math.round(total - available),
		swapTotalMb: swapTotal === null ? undefined : Math.round(swapTotal),
		swapUsedMb: swapTotal === null ? undefined : Math.round(swapTotal - (swapFree ?? 0))
	};
}

function parseDisk(rows: string[]): DiskUsage[] {
	return rows.map((row) => {
		const cols = row.split(/\s+/);
		const sizeKb = Number(cols[1]);
		const usedKb = Number(cols[2]);
		return {
			sizeMb: Math.round(sizeKb / 1024),
			usedMb: Math.round(usedKb / 1024)
		};
	});
}

function parseProcesses(rows: string[]): ProcessInfo[] {
	return rows.map((row) => {
		const m = /^(\S+)\s+(\d+)\s+([\d.]+)\s+([\d.]+)\s+(.*)$/.exec(row);
		if (!m) return { user: '?', pid: 0, cpuPct: 0, memPct: 0, command: row };
		return {
			user: m[1] ?? '?',
			pid: Number(m[2] ?? 0),
			cpuPct: Number(m[3] ?? 0),
			memPct: Number(m[4] ?? 0),
			command: m[5] ?? ''
		};
	});
}

function parseTcp(rows: string[]): { tcpTotal: number | null; tcpEstablished: number | null } {
	const all = rows.join(' ');
	const tcp = /TCP:\s+(\d+)\s*\(estab\s+(\d+)/.exec(all);
	if (tcp) return { tcpTotal: Number(tcp[1]), tcpEstablished: Number(tcp[2]) };
	const total = /Total:\s*(\d+)/.exec(all);
	return total ? { tcpTotal: Number(total[1]), tcpEstablished: 0 } : { tcpTotal: null, tcpEstablished: null };
}

export function unreachable(_server: Server, message: string): SnapshotInput {
	return {
		reachable: false,
		error: message
	};
}

/**
 * Sondea un servidor y devuelve el snapshot con los contadores crudos.
 * Los porcentajes de CPU los calcula `CpuTracker` al ingerir el snapshot.
 * Nunca lanza.
 */
export async function collect(server: Server): Promise<SnapshotInput> {
	try {
		const result = await exec(server, ['bash', '-lc', PROBE_SCRIPT]);
		if (result.code !== 0) {
			throw new Error(result.message ?? result.stderr.trim() ?? `code ${result.code}`);
		}
		const sections = splitSections(result.stdout);
		const load = parseLoadAverage(section(sections, 'LOAD'));
		const counters = readCpuCounters(section(sections, 'STAT'));
		const mem = parseMemory(section(sections, 'MEM'));
		const disk = parseDisk(section(sections, 'DISK'));
		const tcp = parseTcp(section(sections, 'TCP'));

		return {
			reachable: true,
			uptimeSec: Math.round(Number(section(sections, 'UPTIME')[0] ?? 0)),
			cores: Number(section(sections, 'NPROC')[0] ?? 0) || undefined,
			load1: load.load1,
			load5: load.load5,
			procsRunning: load.running,
			procsTotal: load.total,
			cpuUserJiffies: counters?.user,
			cpuSystemJiffies: counters?.system,
			cpuIdleJiffies: counters?.idle,
			cpuIowaitJiffies: counters?.iowait,
			cpuTotalJiffies: counters?.total,
			...mem,
			diskTotalMb: disk.reduce((sum, point) => sum + point.sizeMb, 0),
			diskUsedMb: disk.reduce((sum, point) => sum + point.usedMb, 0),
			tcpTotal: tcp.tcpTotal ?? undefined,
			tcpEstablished: tcp.tcpEstablished ?? undefined
		};
	} catch (error) {
		return unreachable(server, error instanceof Error ? error.message : String(error));
	}
}

/** Obtiene los procesos con mas CPU y mas RAM del servidor, sin duplicados. */
export async function collectProcesses(server: Server): Promise<ProcessInfo[]> {
	const result = await exec(server, ['bash', '-lc', PROCESS_SCRIPT]);
	if (result.code !== 0) {
		throw new Error(result.message ?? result.stderr.trim() ?? `code ${result.code}`);
	}
	const sections = splitSections(result.stdout);
	const merged = new Map<number, ProcessInfo>();
	for (const proc of [
		...parseProcesses(section(sections, 'PSCPU')),
		...parseProcesses(section(sections, 'PSMEM'))
	]) {
		// La lista de CPU manda si el PID aparece en ambas consultas.
		if (!merged.has(proc.pid)) merged.set(proc.pid, proc);
	}
	return [...merged.values()];
}
