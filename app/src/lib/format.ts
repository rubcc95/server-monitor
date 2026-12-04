export function formatUptime(seconds: number | null | undefined): string {
	if (seconds == null || seconds <= 0) return '—';
	const days = Math.floor(seconds / 86400);
	const hours = Math.floor((seconds % 86400) / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	return `${days}d ${hours}h ${minutes}m`;
}

export function mbToGb(mb: number | null | undefined): string {
	if (mb == null) return '—';
	return (mb / 1024).toFixed(1);
}

export function pct(value: number | null | undefined, decimals = 1): string {
	if (value == null) return '—';
	return `${value.toFixed(decimals)}%`;
}

export type Level = 'ok' | 'warn' | 'crit' | 'unknown';

/** Nivel por umbral: por debajo de `warn` = ok, por debajo de `crit` = warn. */
export function level(value: number | null, warn: number, crit: number): Level {
	if (value === null) return 'unknown';
	if (value >= crit) return 'crit';
	if (value >= warn) return 'warn';
	return 'ok';
}

export function parseJson<T>(text: string | null): T[] {
	if (!text) return [];
	try {
		const value = JSON.parse(text);
		return Array.isArray(value) ? (value as T[]) : [];
	} catch {
		return [];
	}
}
