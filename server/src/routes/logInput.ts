import type { Log } from 'server-monitor-shared';

const MAX_SOURCE = 255;
const MAX_DOMAIN = 255;
const MAX_MESSAGE = 10_000;
const MAX_COLOR = 64;

/** Colores admitidos: hex, nombres CSS y rgb()/hsl(). */
const COLOR_RE =
	/^(#[0-9a-f]{3,8}|[a-z]{3,20}|(?:rgb|hsl)a?\([\d.,%\s/]+\))$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseMode(value: unknown): Log['mode'] | null {
	return value === 'error' || value === 'warn' || value === 'info' ? value : null;
}

/** Valida y normaliza el cuerpo de un log. Devuelve `null` si no es valido. */
export function parseLog(body: unknown): Log | null {
	if (!isRecord(body)) return null;

	const mode = parseMode(body.mode);
	if (!mode) return null;

	if (body.source !== undefined && body.source !== null && typeof body.source !== 'string') {
		return null;
	}
	const source = typeof body.source === 'string' ? body.source.trim() : '';
	if (source.length > MAX_SOURCE) return null;

	const message = typeof body.message === 'string' ? body.message.trim() : '';
	if (!message || message.length > MAX_MESSAGE) return null;

	const domain = typeof body.domain === 'string' ? body.domain.trim() : '';
	if (domain.length > MAX_DOMAIN) return null;

	// Sin source se muestra el dominio: al menos uno de los dos es obligatorio.
	if (!source && !domain) return null;

	const color = typeof body.color === 'string' ? body.color.trim() : '';
	if (color.length > MAX_COLOR || (color && !COLOR_RE.test(color))) return null;

	let code: number | undefined;
	if (body.code !== undefined && body.code !== null) {
		if (typeof body.code !== 'number' || !Number.isInteger(body.code)) return null;
		code = body.code;
	}

	if (body.read !== undefined && typeof body.read !== 'boolean') return null;

	const log: Log = { mode, source: source || null, message };
	if (code !== undefined) log.code = code;
	if (domain) log.domain = domain;
	if (color) log.color = color;
	if (body.read !== undefined) log.read = body.read;
	return log;
}
