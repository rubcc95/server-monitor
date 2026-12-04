/**
 * Columnas del dashboard por pantalla, configuradas a mano en el dispositivo.
 *
 * Es un ajuste local: se guarda en localStorage, no viaja al servidor y no
 * depende de la sesion ni del usuario. En escritorio la clave la calcula Rust
 * a partir del EDID; en web se usa una huella de la pantalla del navegador.
 */

import { desktop, os } from './platform';

export interface DisplayEntry {
	key: string;
	name: string;
	widthMm: number;
	heightMm: number;
	width: number;
	height: number;
	scaleFactor: number;
	isCurrent: boolean;
}

export const COLUMNS_STORAGE_KEY = 'server-monitor.dashboard.columns.v1';

/** Tope de seguridad; en la practica no hay pantalla que llegue aqui. */
export const MAX_COLUMNS = 64;

/** El dashboard solo existe en Windows y en el navegador. */
export const canConfigureColumns = __WEB__ || (desktop && os === 'windows');

type ColumnOverrides = Record<string, number>;

function readOverrides(): ColumnOverrides {
	try {
		const raw = localStorage.getItem(COLUMNS_STORAGE_KEY);
		if (!raw) return {};

		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

		const overrides: ColumnOverrides = {};
		for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
			if (
				typeof value === 'number' &&
				Number.isInteger(value) &&
				value >= 1 &&
				value <= MAX_COLUMNS
			) {
				overrides[key] = value;
			}
		}
		return overrides;
	} catch {
		return {};
	}
}

/** Mapa completo para enviarlo a Rust al recalcular columnas. */
export function readColumnOverrides(): ColumnOverrides {
	return readOverrides();
}

export function readColumnOverride(key: string): number | null {
	return readOverrides()[key] ?? null;
}

/** `null` borra el ajuste y devuelve la pantalla al calculo automatico. */
export function setColumnOverride(key: string, columns: number | null): void {
	const overrides = readOverrides();

	if (
		columns === null ||
		!Number.isInteger(columns) ||
		columns < 1 ||
		columns > MAX_COLUMNS
	) {
		delete overrides[key];
	} else {
		overrides[key] = columns;
	}

	try {
		if (Object.keys(overrides).length === 0) {
			localStorage.removeItem(COLUMNS_STORAGE_KEY);
		} else {
			localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(overrides));
		}
	} catch {
		// Sin almacenamiento local el ajuste no persiste.
	}
}

/** Pantalla que ve el navegador. No hay forma de conocer los mm. */
export function webDisplay(): DisplayEntry {
	const dpr =
		typeof devicePixelRatio === 'number' && devicePixelRatio > 0
			? devicePixelRatio
			: 1;
	const width = typeof screen === 'undefined' ? 0 : screen.width;
	const height = typeof screen === 'undefined' ? 0 : screen.height;

	return {
		// Se usa el tamano fisico aproximado para que el zoom no cambie la clave.
		key: `web|${Math.round(width * dpr)}x${Math.round(height * dpr)}`,
		name: 'Navegador',
		widthMm: 0,
		heightMm: 0,
		width: Math.round(width * dpr),
		height: Math.round(height * dpr),
		scaleFactor: dpr,
		isCurrent: true
	};
}

/** Columnas forzadas para esta pantalla en web; `null` es automatico. */
export function webColumns(): number | null {
	if (!__WEB__) return null;
	return readColumnOverride(webDisplay().key);
}

export async function listDisplays(): Promise<DisplayEntry[]> {
	if (__WEB__) return [webDisplay()];
	if (!desktop) return [];

	try {
		const { invoke } = await import('@tauri-apps/api/core');
		return await invoke<DisplayEntry[]>('screens_displays');
	} catch {
		return [];
	}
}
