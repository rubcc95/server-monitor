/** `true` en la build web, `false` en la build de Tauri. Constante de compilacion. */
declare const __WEB__: boolean;

interface ImportMetaEnv {
	readonly VITE_API_URL?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}
