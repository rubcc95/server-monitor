/** Contrato de autenticacion (login y sesiones de un solo uso). */

export interface LoginRequest {
	username: string;
	password: string;
}

export interface LoginResult {
	/** Token de la sesion. Se rota en cada peticion autenticada. */
	token: string;
	/** Epoch en milisegundos. */
	expiresAt: number;
	username: string;
}

export interface SessionInfo {
	username: string;
}

/** Cambio de contraseña de un usuario. */
export interface ChangePasswordRequest {
	/** Contraseña nueva; no puede estar en blanco. */
	password: string;
	/**
	 * Usuario al que se le cambia la contraseña. Solo lo usa el servidor
	 * cuando la peticion se autentica con `ADMIN_TOKEN`; con una sesion de
	 * usuario se ignora y se usa el dueño de la sesion.
	 */
	user?: string;
}

