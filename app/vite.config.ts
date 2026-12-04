import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
	// `--mode web` compila la variante navegador (fetch nativo). En el resto de
	// modos Tauri aporta el fetch y el wrapper. Ambas variantes leen del mismo
	// servidor central; ya no hay SQLite ni collectors locales.
	const web = mode === 'web';

	// En web VITE_API_URL es obligatoria (no hay URL por defecto). Se valida
	// aqui para fallar al arrancar o compilar, no con la app ya en marcha.
	// Escritorio y Android no la usan: la URL se guarda en el dispositivo.
	if (web) {
		const env = loadEnv(mode, process.cwd(), 'VITE_');
		if (!env.VITE_API_URL?.trim()) {
			throw new Error(
				'Falta VITE_API_URL: define la URL del servidor central en el entorno o en app/.env.'
			);
		}
	}

	return {
		plugins: [
			sveltekit({
				compilerOptions: {
					// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
					runes: ({ filename }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true
				},
				adapter: adapter({ fallback: 'index.html' }),
				alias: {
					$storage: 'src/lib/storage/remote.ts',
					$http: web ? 'src/lib/http/web.ts' : 'src/lib/http/tauri.ts',
					$invoke: web ? 'src/lib/invoke/web.ts' : 'src/lib/invoke/tauri.ts'
				}
			})
		],
		define: {
			__WEB__: JSON.stringify(web)
		}
	};
});
