/**
 * En la build web no existen comandos de Rust. Los servidores Daemon solo se
 * pueden sondear desde la app de escritorio; esta implementacion falla de
 * forma explicita para que la build web no arrastre `@tauri-apps/api`.
 */
export async function invoke<T>(
	_command: string,
	_args?: Record<string, unknown>
): Promise<T> {
	throw new Error('Los servidores Daemon solo se pueden monitorizar desde la app de escritorio.');
}
