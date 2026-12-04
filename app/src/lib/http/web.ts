/**
 * `fetch` para navegador. Aqui si aplican las reglas del navegador (CORS, mixed
 * content y certificados): el `baseUrl` debe apuntar a un proxy del mismo
 * origen o a un Plesk que envie cabeceras CORS.
 */
const DEFAULT_TIMEOUT_MS = 30_000;

export const httpFetch: typeof globalThis.fetch = (input, init) => {
	const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
	const signal = init?.signal
		? typeof AbortSignal.any === 'function'
			? AbortSignal.any([init.signal, timeout])
			: init.signal
		: timeout;
	return globalThis.fetch(input, { ...init, signal });
};
