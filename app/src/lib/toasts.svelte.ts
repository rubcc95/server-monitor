import type { AlertRow, LogRow } from 'server-monitor-shared';

export interface ToastItem {
	id: number;
	kind: 'log' | 'alert';
	mode: 'error' | 'warn' | 'info';
	title: string;
	body: string;
	/** Color opcional con el que el log pide resaltarse. */
	color?: string;
	/** Solo en alertas: id de la alerta que mantiene vivo el aviso. */
	alertId?: number;
}

const LIFETIME_MS = 6_000;

function bodyOf(entry: LogRow): string {
	return [entry.domain, entry.message]
		.filter((part): part is string => Boolean(part))
		.join(' · ');
}

function modeOf(entry: LogRow): ToastItem['mode'] {
	return entry.mode === 'error' ? 'error' : entry.mode === 'warn' ? 'warn' : 'info';
}

/**
 * Avisos flotantes para los logs que llegan mientras la app esta visible.
 *
 * Los logs caducan solos. Las alertas, en cambio, no se descartan por tiempo ni
 * por clic: solo desaparecen cuando el servidor las desactiva.
 */
class ToastStore {
	items = $state<ToastItem[]>([]);
	/** Numero de vistas que han pedido ocultar los avisos flotantes. */
	#muteDepth = $state(0);
	#seq = 0;

	/** Hay alguna vista activa que no quiere mostrar toasts. */
	get muted(): boolean {
		return this.#muteDepth > 0;
	}

	/**
	 * Oculta los avisos mientras la vista esta montada. Devuelve la funcion de
	 * limpieza para reactivarlos al salir. Se usa un contador para que dos
	 * vistas silenciadas encadenadas no se reactiven antes de tiempo.
	 */
	suspend(): () => void {
		this.#muteDepth += 1;
		let active = true;

		return () => {
			if (!active) return;
			active = false;
			this.#muteDepth = Math.max(0, this.#muteDepth - 1);
		};
	}

	push(log: LogRow): void {
		const id = ++this.#seq;
		this.items = [
			...this.items,
			{
				id,
				kind: 'log',
				mode: modeOf(log),
				title: log.source ?? log.domain ?? '',
				body: bodyOf(log),
				color: log.color
			}
		];
		setTimeout(() => this.remove(id), LIFETIME_MS);
	}

	/** Alerta nueva o ya existente: el aviso se queda hasta desactivarse. */
	pushAlert(alert: AlertRow): void {
		if (this.items.some((item) => item.kind === 'alert' && item.alertId === alert.id)) {
			return;
		}

		this.items = [
			...this.items,
			{
				id: ++this.#seq,
				kind: 'alert',
				mode: modeOf(alert),
				title: alert.source ?? alert.domain ?? '',
				body: bodyOf(alert),
				color: alert.color,
				alertId: alert.id
			}
		];
	}

	remove(id: number): void {
		this.items = this.items.filter((item) => item.id !== id);
	}

	removeAlert(alertId: number): void {
		this.items = this.items.filter(
			(item) => !(item.kind === 'alert' && item.alertId === alertId)
		);
	}

	/** Sincroniza los avisos con las alertas activas del servidor. */
	syncAlertToasts(alerts: AlertRow[]): void {
		const active = new Set(alerts.map((alert) => alert.id));
		this.items = this.items.filter(
			(item) => item.kind !== 'alert' || (item.alertId !== undefined && active.has(item.alertId))
		);
		for (const alert of alerts) this.pushAlert(alert);
	}
}

export const toasts = new ToastStore();
