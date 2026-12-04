# Reglas del proyecto

## Prohibido compilar o verificar sin permiso

**No ejecutes compilaciones, chequeos, tests ni validaciones por iniciativa propia.** Termina el cambio y entrega; el usuario decide cuándo validar.

En concreto, **no ejecutes** salvo que el usuario lo pida explícitamente en ese mismo mensaje:

- Rust: `cargo build`, `cargo check`, `cargo run`, `cargo test`, `cargo clippy`, `tauri dev`, `tauri build` (`npm run tauri ...`).
- Frontend: `npm run check`, `svelte-check`, `npm run build`, `npm run dev`, `vite build`, `tsc`.
- Tests y linters de cualquier tipo, en cualquier lenguaje.

Un "esto debería funcionar" o "verifícalo tú" **no** es autorización. Solo cuenta una petición directa del tipo "compila", "pasa el check" o "ejecuta los tests".

Si crees que hace falta validar algo, **pregunta antes** o simplemente indícalo en la respuesta final como paso pendiente para el usuario.

## Prohibido verificar con navegador/Playwright

No abras navegadores, no uses Playwright ni automatización web para comprobar el resultado de un cambio, salvo petición expresa del usuario. Ni capturas, ni navegación, ni tests end-to-end por iniciativa propia.

## Estilo de trabajo

- Cambios mínimos y centrados en lo pedido. Sin refactors colaterales.
- Sin retrocompatibilidad ni migraciones salvo que se soliciten: el proyecto se desarrolla desde cero.
- Al terminar, resume los archivos tocados y lo que queda pendiente de validar por el usuario.
