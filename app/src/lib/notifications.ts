import type { AlertRow, LogRow } from 'server-monitor-shared';
import { screens } from './screens.svelte';

/** No repetir la misma notificacion dentro de este margen. */
const DEDUPE_MS = 60_000;
const recent = new Map<string, number>();

/**
 * En web se notifica siempre. En Tauri (escritorio y Android) solo cuando la
 * app no esta a la vista: en primer plano ya esta el aviso flotante.
 */
export function shouldSendSystemNotification(): boolean {
	if (__WEB__) return true;

	// En escritorio solo notifica una ventana (la notificadora) y solo cuando
	// ninguna ventana de la app esta visible.
	if (screens.managed) {
		return screens.role.notifier && !screens.role.anyVisible;
	}

	return document.visibilityState !== 'visible';
}

/** Pide permiso al sistema; debe llamarse desde una accion del usuario. */
export async function ensureNotificationPermission(): Promise<boolean> {
	try {
		if (__WEB__) {
			if (typeof Notification === 'undefined') return false;
			if (Notification.permission === 'granted') return true;
			if (Notification.permission === 'denied') return false;
			return (await Notification.requestPermission()) === 'granted';
		}

		const { isPermissionGranted, requestPermission } = await import(
			'@tauri-apps/plugin-notification'
		);
		if (await isPermissionGranted()) return true;
		return (await requestPermission()) === 'granted';
	} catch {
		return false;
	}
}

/** Evita repetir el mismo aviso en rafaga. */
export function shouldNotify(log: LogRow): boolean {
	return dedupe(`log|${log.mode}|${log.source ?? ''}|${log.domain ?? ''}|${log.message}`);
}

/** Una alerta concreta solo notifica una vez. */
export function shouldNotifyAlert(alert: AlertRow): boolean {
	return dedupe(`alert|${alert.id}`);
}

function dedupe(key: string): boolean {
	const now = Date.now();
	const last = recent.get(key);

	if (last !== undefined && now - last < DEDUPE_MS) return false;
	if (recent.size > 500) recent.clear();
	recent.set(key, now);
	return true;
}

function titleOf(log: LogRow): string {
	return `${log.mode === 'error' ? 'Error' : 'Aviso'}: ${log.source ?? log.domain ?? ''}`;
}

function bodyOf(entry: Pick<LogRow, 'domain' | 'code' | 'message'>): string {
	return [entry.domain, entry.code !== undefined ? `#${entry.code}` : null, entry.message]
		.filter((part): part is string => Boolean(part))
		.join(' · ');
}

async function send(title: string, body: string): Promise<void> {
	try {
		if (__WEB__) {
			if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
			new Notification(title, { body });
			return;
		}

		const { sendNotification } = await import('@tauri-apps/plugin-notification');
		sendNotification({ title, body });
	} catch {
		// Una notificacion fallida no debe afectar al resto de la app.
	}
}

/** Notificacion del sistema para un log de error o aviso. */
export async function notifyLog(log: LogRow): Promise<void> {
	await send(titleOf(log), bodyOf(log));
}

/** Notificacion del sistema cuando se activa una alerta. */
export async function notifyAlert(alert: AlertRow): Promise<void> {
	await send(`Alerta: ${alert.source ?? alert.domain ?? ''}`, bodyOf(alert));
}

