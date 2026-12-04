/** Coordinacion de ventanas del escritorio (la calcula Rust). */

export interface ScreenRole {
	/** Esta ventana muestra el feed de logs/alertas. */
	presenter: boolean;
	/** Carriles de servidor asignados a esta ventana. */
	lanes: number[];
	/** Columnas (carriles) que ocupa esta ventana en el dashboard. */
	columns: number;
	/** Numero total de carriles del reparto. */
	laneCount: number;
	/** Carriles de cada ventana, para saber que servidores estan en otras pantallas. */
	laneOwners: Record<string, number[]>;
	/** Esta ventana lanza las notificaciones del sistema. */
	notifier: boolean;
	/** Hay alguna ventana de la app visible. */
	anyVisible: boolean;
	/** La ventana esta en fullscreen por estar en /dashboard. */
	fullscreen: boolean;
}

export interface ScreensSnapshot {
	leader: string;
	term: number;
	role: ScreenRole;
}

export const EMPTY_ROLE: ScreenRole = {
	presenter: false,
	lanes: [],
	columns: 0,
	laneCount: 0,
	laneOwners: {},
	notifier: false,
	anyVisible: true,
	fullscreen: false
};
