/**
 * Configuracion del servidor central.
 *
 * - Web: la URL es fija y se define al compilar con `VITE_API_URL`
 *   (vite.config.ts falla si no esta definida).
 * - Escritorio y Android: la URL la introduce el usuario en el login y se
 *   guarda en local en el dispositivo. Para cambiarla hay que cerrar sesion.
 */

const API_URL_KEY = 'server-monitor.api-url';

function normalizeUrl(value: string): string {
	return value.trim().replace(/\/+$/, '');
}

/** URL guardada en el dispositivo, o `null` si aun no se ha configurado. */
export function getStoredApiUrl(): string | null {
	if (__WEB__) return null;
	try {
		return localStorage.getItem(API_URL_KEY);
	} catch {
		return null;
	}
}

/**
 * Valida y guarda la URL del servidor. Sin esquema se asume `https://`.
 * Solo se admite HTTPS: es lo unico que permite la capability de Tauri.
 * Devuelve la URL normalizada.
 */
export function setApiUrl(value: string): string {
	let url = normalizeUrl(value);
	if (!url) throw new Error('Indica la URL del servidor.');
	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;

	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new Error('La URL del servidor no es válida.');
	}
	if (parsed.protocol !== 'https:') {
		throw new Error('La URL del servidor debe usar https://.');
	}

	url = normalizeUrl(parsed.origin + parsed.pathname);
	try {
		localStorage.setItem(API_URL_KEY, url);
	} catch {
		throw new Error('No se pudo guardar la URL del servidor.');
	}
	return url;
}

/**
 * URL del servidor central. En escritorio se lee del almacenamiento en cada
 * llamada: asi todas las ventanas (comparten origen) ven el mismo valor.
 */
export function getApiUrl(): string {
	if (__WEB__) {
		const value = import.meta.env.VITE_API_URL?.trim();
		if (!value) throw new Error('Falta VITE_API_URL: define la URL del servidor central.');
		return normalizeUrl(value);
	}

	const stored = getStoredApiUrl();
	if (!stored) throw new Error('Falta la URL del servidor: indícala al iniciar sesión.');
	return normalizeUrl(stored);
}
