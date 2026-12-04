import { Algorithm, hash, verify } from '@node-rs/argon2';

/**
 * Hash de contrasenas con Argon2id (libreria `@node-rs/argon2`, formato PHC
 * estandar). Los parametros siguen la recomendacion de OWASP: 19 MiB de
 * memoria, 2 iteraciones y 1 hilo.
 */
const OPTIONS = {
	algorithm: Algorithm.Argon2id,
	memoryCost: 19_456,
	timeCost: 2,
	parallelism: 1
};

/** Genera el valor que debe guardarse en `users.pass`. */
export function hashPassword(password: string): Promise<string> {
	return hash(password, OPTIONS);
}

/** Compara una contrasena en claro con el hash guardado. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	try {
		return await verify(stored, password);
	} catch {
		// Hash ausente o con formato invalido: credenciales incorrectas.
		return false;
	}
}
