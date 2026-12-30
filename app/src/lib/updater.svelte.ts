import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { appWindow } from './window.svelte';

export type UpdateState =
	| { status: 'idle' }
	| { status: 'downloading'; version: string; downloaded: number; total: number }
	| { status: 'ready'; version: string }
	| { status: 'error'; message: string };

class UpdaterStore {
	state = $state<UpdateState>({ status: 'idle' });
	installing = $state(false);
	#started = false;
	#unlisten: UnlistenFn | null = null;

	get percent(): number {
		if (this.state.status !== 'downloading' || this.state.total <= 0) return 0;
		return Math.min(100, Math.round((this.state.downloaded / this.state.total) * 100));
	}

	async start(): Promise<void> {
		if (this.#started || !appWindow.desktop) return;
		this.#started = true;

		try {
			const current = await invoke<UpdateState>('updater_status');
			if (current) this.state = current;
		} catch {
			// Sin updater disponible en este entorno.
		}

		try {
			this.#unlisten = await listen<UpdateState>('updater-status', (event) => {
				if (event.payload) this.state = event.payload;
			});
		} catch {
			// Sin eventos nativos.
		}
	}

	async install(): Promise<void> {
		if (this.installing || this.state.status !== 'ready') return;
		this.installing = true;
		try {
			await invoke('updater_install');
		} catch (error) {
			this.installing = false;
			this.state = {
				status: 'error',
				message: error instanceof Error ? error.message : String(error)
			};
		}
	}

	stop(): void {
		this.#unlisten?.();
		this.#unlisten = null;
		this.#started = false;
	}
}

export const updater = new UpdaterStore();
