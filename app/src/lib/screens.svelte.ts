import { readColumnOverrides } from './displayColumns';
import { EMPTY_ROLE, type ScreenRole, type ScreensSnapshot } from './screens.types';

/** En web nunca se llama: `managed` es false y no existe Tauri. */
async function invokeCommand<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import('@tauri-apps/api/core');
	return invoke<T>(command, args);
}

/**
 * Coordinacion de las ventanas del escritorio.
 *
 * En web no hay multiventana: `managed` queda a false y el dashboard conserva
 * su rotacion local de siempre. En escritorio Rust decide el presentador y los
 * carriles; aqui solo se guarda el reparto que llega por eventos.
 */
class Screens {
	managed = $state(!__WEB__);
	label = '';
	role = $state<ScreenRole>(EMPTY_ROLE);

	#started = false;
	#unlisten: (() => void) | null = null;
	#unlistenResize: (() => void) | null = null;
	#unlistenMove: (() => void) | null = null;
	#geometryTimer: ReturnType<typeof setTimeout> | null = null;

	async start(): Promise<void> {
		if (!this.managed || this.#started) return;
		this.#started = true;
		try {
			const { listen } = await import('@tauri-apps/api/event');
			const { getCurrentWindow } = await import('@tauri-apps/api/window');
			const win = getCurrentWindow();
			this.label = win.label;
			// `listen` usa target `Any` por defecto y recibiria tambien los
			// roles emitidos para las demas ventanas. Se limita a esta.
			this.#unlisten = await listen<ScreenRole>(
				'screens:update',
				(event) => {
					this.role = event.payload;
				},
				{ target: { kind: 'AnyLabel', label: this.label } }
			);
			// Columnas del dashboard: al cambiar tamano o mover a otro monitor.
			this.#unlistenResize = await win.onResized(() => this.#scheduleGeometry());
			this.#unlistenMove = await win.onMoved(() => this.#scheduleGeometry());
			const snapshot = await invokeCommand<ScreensSnapshot>('screens_me');
			this.role = snapshot.role;
		} catch {
			// Sin Tauri (o sin permisos) no se coordina nada: se usa la vista web.
			this.managed = false;
		}
	}

	/** Comunica a Rust la ruta y visibilidad actuales de esta ventana. */
	async report(route: string, visible: boolean): Promise<void> {
		if (!this.managed) return;
		try {
			const snapshot = await invokeCommand<ScreensSnapshot>('screens_report', {
				route,
				visible
			});
			this.role = snapshot.role;
		} catch {
			// El siguiente cambio de ruta/visibilidad lo reintenta.
		}
	}

	/** Un arrastre de borde emite muchos eventos: se agrupan. */
	#scheduleGeometry(): void {
		if (this.#geometryTimer !== null) clearTimeout(this.#geometryTimer);
		this.#geometryTimer = setTimeout(() => {
			this.#geometryTimer = null;
			void this.reportGeometry();
		}, 150);
	}

	/** Comunica a Rust el tamano actual para recalcular las columnas. */
	async reportGeometry(): Promise<void> {
		if (!this.managed) return;
		try {
			const snapshot = await invokeCommand<ScreensSnapshot>('screens_report_geometry', {
				overrides: readColumnOverrides()
			});
			this.role = snapshot.role;
		} catch {
			// Sin geometria valida se mantiene el reparto anterior.
		}
	}

	/** Intercambia dos carriles para no duplicar un servidor entre pantallas. */
	async select(fromLane: number, targetLane: number): Promise<void> {
		if (!this.managed || fromLane < 0 || targetLane < 0 || fromLane === targetLane) return;
		try {
			const snapshot = await invokeCommand<ScreensSnapshot>('screens_select', {
				fromLane,
				targetLane
			});
			this.role = snapshot.role;
		} catch {
			// Sin cambios si Rust no pudo hacer el intercambio.
		}
	}

	stop(): void {
		this.#unlisten?.();
		this.#unlisten = null;
		this.#unlistenResize?.();
		this.#unlistenResize = null;
		this.#unlistenMove?.();
		this.#unlistenMove = null;
		if (this.#geometryTimer !== null) clearTimeout(this.#geometryTimer);
		this.#geometryTimer = null;
		this.#started = false;
	}
}

export const screens = new Screens();
