/**
 * Operaciones administrativas contra la API de Plesk.
 *
 * Puerto de `app/src/lib/pleskApi.ts`. Ahora se ejecutan desde el servidor, por
 * lo que la API key queda ligada a la IP del servidor (que es tambien quien
 * hara los sondeos): no al equipo del usuario.
 */

const TIMEOUT_MS = 30_000;

/** Autenticacion basica segura para caracteres no ASCII. */
function basicAuth(login: string, password: string): string {
	const bytes = new TextEncoder().encode(`${login}:${password}`);
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return `Basic ${btoa(binary)}`;
}

function base(baseUrl: string): string {
	return baseUrl.replace(/\/+$/, '');
}

async function errorMessage(response: Response): Promise<string> {
	try {
		const body = (await response.json()) as { message?: string };
		return body.message ?? `HTTP ${response.status}`;
	} catch {
		return `HTTP ${response.status} ${response.statusText}`;
	}
}

/**
 * POST /api/v2/auth/keys con Basic auth. La clave queda ligada a la IP
 * desde la que se crea (la de este servidor).
 */
export async function createApiKey(
	baseUrl: string,
	login: string,
	password: string
): Promise<string> {
	const response = await fetch(`${base(baseUrl)}/api/v2/auth/keys`, {
		method: 'POST',
		headers: {
			Authorization: basicAuth(login, password),
			Accept: 'application/json',
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({ description: 'Plesk Dashboard' }),
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	if (!response.ok) {
		throw new Error(`No se pudo crear la API key: ${await errorMessage(response)}`);
	}
	const body = (await response.json()) as { key?: string };
	if (!body.key) throw new Error('La respuesta de Plesk no incluyo una API key');
	return body.key;
}

/** DELETE /api/v2/auth/keys/{key}. Un 404 se considera exito (ya no existia). */
export async function deleteApiKey(baseUrl: string, apiKey: string): Promise<void> {
	const response = await fetch(`${base(baseUrl)}/api/v2/auth/keys/${encodeURIComponent(apiKey)}`, {
		method: 'DELETE',
		headers: {
			'X-API-Key': apiKey,
			Accept: 'application/json'
		},
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	if (!response.ok && response.status !== 404) {
		throw new Error(`No se pudo eliminar la API key: ${await errorMessage(response)}`);
	}
}

interface Domain {
	id: number;
	name: string;
	hosting_type?: string;
}

interface ExecResult {
	code: number;
	stdout?: string;
	stderr?: string;
	message?: string;
}

async function execWithAuth(
	baseUrl: string,
	authorization: string,
	domainId: number,
	command: string[]
): Promise<ExecResult | null> {
	try {
		const response = await fetch(`${base(baseUrl)}/api/v2/domains/${domainId}/exec`, {
			method: 'POST',
			headers: {
				Authorization: authorization,
				Accept: 'application/json',
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({ command }),
			signal: AbortSignal.timeout(8000)
		});
		if (!response.ok) return null;
		return (await response.json()) as ExecResult;
	} catch {
		return null;
	}
}

/**
 * Busca la primera suscripcion con hosting fisico cuyo shell funcione,
 * usando Basic auth (aun no existe ninguna API key).
 * Prueba `whoami` en cada dominio: los que tienen /bin/false devuelven un
 * mensaje sin stdout.
 */
export async function discoverMonitorDomain(
	baseUrl: string,
	login: string,
	password: string,
	onProgress?: (tested: number, total: number) => void
): Promise<number> {
	const authorization = basicAuth(login, password);
	const response = await fetch(`${base(baseUrl)}/api/v2/domains`, {
		headers: { Authorization: authorization, Accept: 'application/json' },
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	if (!response.ok) {
		throw new Error(`No se pudo listar dominios: ${await errorMessage(response)}`);
	}
	const domains = (await response.json()) as Domain[];
	const candidates = domains.filter((d) => d.hosting_type === 'virtual');
	if (candidates.length === 0) {
		throw new Error('El servidor no tiene suscripciones con hosting fisico');
	}

	for (let i = 0; i < candidates.length; i++) {
		const domain = candidates[i];
		if (!domain) continue;
		onProgress?.(i + 1, candidates.length);
		const result = await execWithAuth(baseUrl, authorization, domain.id, ['whoami']);
		if (result?.stdout?.trim()) {
			return domain.id;
		}
	}

	throw new Error(
		'Ninguna suscripcion tiene shell. Activa el acceso SSH (shell /bin/bash) en alguna suscripcion.'
	);
}
