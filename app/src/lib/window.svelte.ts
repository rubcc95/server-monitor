import type { Window as TauriWindow } from '@tauri-apps/api/window';
import { desktop as isDesktop } from './platform';

/** Bordes y esquinas desde los que se puede arrastrar para redimensionar. */
export type ResizeDirection =
	| 'East'
	| 'North'
	| 'NorthEast'
	| 'NorthWest'
	| 'South'
	| 'SouthEast'
	| 'SouthWest'
	| 'West';

/**
 * Puente con la ventana nativa de Tauri.
 *
 * En web no hace nada: `desktop` es false y la API ni se importa. En escritorio
 * se carga en diferido para no incluirla en la build de navegador.
 */
class AppWindow {
	readonly desktop = isDesktop;
	/** La ventana esta maximizada: no se muestran los tiradores de redimensionado. */
	maximized = $state(false);

	#win: TauriWindow | null = null;
	#started = false;
	#unlisten: (() => void) | null = null;
	#refreshTimer: ReturnType<typeof setTimeout> | null = null;

	async #window(): Promise<TauriWindow> {
		if (!this.#win) {
			const { getCurrentWindow } = await import('@tauri-apps/api/window');
			this.#win = getCurrentWindow();
		}
		return this.#win;
	}

	/** Lee el estado inicial y lo mantiene al dia al maximizar o restaurar. */
	async start(): Promise<void> {
		if (!this.desktop || this.#started) return;
		this.#started = true;
		try {
			const win = await this.#window();
			this.maximized = await win.isMaximized();
			this.#unlisten = await win.onResized(() => this.#scheduleRefresh());
		} catch {
			// Sin Tauri disponible: se comporta como una ventana web normal.
			this.#started = false;
		}
	}

	/** Un arrastre de borde emite muchos `resized`: se agrupan. */
	#scheduleRefresh(): void {
		if (this.#refreshTimer !== null) clearTimeout(this.#refreshTimer);
		this.#refreshTimer = setTimeout(() => {
			this.#refreshTimer = null;
			void this.#refresh();
		}, 80);
	}

	async #refresh(): Promise<void> {
		try {
			this.maximized = await (await this.#window()).isMaximized();
		} catch {
			// Se reintenta en el siguiente cambio de tamano.
		}
	}

	async minimize(): Promise<void> {
		if (!this.desktop) return;
		try {
			await (await this.#window()).minimize();
		} catch {
			// Sin ventana nativa no hay nada que minimizar.
		}
	}

	async toggleMaximize(): Promise<void> {
		if (!this.desktop) return;
		try {
			const win = await this.#window();
			if (await win.isMaximized()) await win.unmaximize();
			else await win.maximize();
			await this.#refresh();
		} catch {
			// Sin ventana nativa no hay nada que maximizar.
		}
	}

	async close(): Promise<void> {
		if (!this.desktop) return;
		try {
			await (await this.#window()).close();
		} catch {
			// Sin ventana nativa no hay nada que cerrar.
		}
	}

	/** Inicia el arrastre de un borde o esquina (redimensionado manual). */
	async startResize(direction: ResizeDirection): Promise<void> {
		if (!this.desktop) return;
		try {
			await (await this.#window()).startResizeDragging(direction);
		} catch {
			// El SO puede rechazarlo si la ventana no es redimensionable.
		}
	}

	stop(): void {
		this.#unlisten?.();
		this.#unlisten = null;
		this.#started = false;
		if (this.#refreshTimer !== null) clearTimeout(this.#refreshTimer);
		this.#refreshTimer = null;
	}
}

export const appWindow = new AppWindow();
