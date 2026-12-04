import type { AlertRow } from 'server-monitor-shared';
import { toasts } from './toasts.svelte';

/**
 * Alertas activas en memoria.
 *
 * La carga inicial llega en el evento `init` del SSE; las altas y bajas se
 * aplican en vivo. Una alerta permanece aqui hasta que el servidor la marca
 * como desactivada.
 */
class AlertFeed {
	/** Mas recientes primero. */
	active = $state<AlertRow[]>([]);

	/** Reemplaza el listado y sincroniza los toasts persistentes. */
	setActive(rows: AlertRow[]): void {
		this.active = [...rows];
		toasts.syncAlertToasts(rows);
	}

	push(alert: AlertRow): void {
		if (this.active.some((item) => item.id === alert.id)) return;
		this.active = [alert, ...this.active];
	}

	/** La alerta se desactivo: sale de la lista y de los avisos flotantes. */
	deactivate(alertId: number): void {
		this.active = this.active.filter((item) => item.id !== alertId);
		toasts.removeAlert(alertId);
	}
}

export const alerts = new AlertFeed();
