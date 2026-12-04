/**
 * Entorno de ejecucion y sistema operativo.
 *
 * `__WEB__` se define al compilar (vite.config.ts): en la build de navegador
 * no hay Tauri. En movil (Android/iOS) tampoco hay barra de ventana que
 * sustituir, asi que `desktop` tambien queda en false.
 */

const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
const mobile = /Android|iPhone|iPad|iPod/i.test(ua);

export const desktop = !__WEB__ && !mobile;

export type DesktopOs = 'windows' | 'linux' | 'macos' | 'other';

function readOs(): DesktopOs {
	if (/Windows/i.test(ua)) return 'windows';
	if (/Macintosh|Mac OS X/i.test(ua)) return 'macos';
	if (/Linux/i.test(ua)) return 'linux';
	return 'other';
}

export const os: DesktopOs = readOs();

/**
 * Windows y macOS usan los tres botones; en Linux lo habitual es dejar solo
 * el de cerrar.
 */
export const fullWindowControls = os !== 'linux';
