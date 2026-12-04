# Server Monitor (web, escritorio y Android)

Parte del monorepo `server-monitor`: el servidor central está en `../server` y
el contrato de tipos compartido en `../shared`.

La app es un cliente del servidor central. No sondea Plesk, no ejecuta WMI y no
guarda snapshots en local.

## Desarrollo

```powershell
npm install
npm run dev:web      # navegador
npm run tauri dev    # escritorio
```

## Configuración

La URL del servidor central depende de la variante:

- **Escritorio y Android**: se indica en la pantalla de login (o de alta) y se
  guarda en el almacenamiento local del dispositivo. Solo admite `https://`; si
  se escribe sin esquema, se añade. Para cambiarla hay que cerrar sesión.
  **Ajustes > Cuenta** muestra el servidor en uso.
- **Web**: `VITE_API_URL` es obligatoria; `npm run dev:web` y `npm run build:web`
  fallan si no está definida. Se toma del entorno o de `app/.env`.

```env
VITE_API_URL=https://monitor.example.com
```

Al arrancar sin sesión, la app muestra el login. Las credenciales se validan
contra el servidor central y este devuelve un token de un solo uso. Cada
respuesta autenticada trae el token siguiente en `X-Auth-Token`; la app lo
guarda y serializa las peticiones para no reutilizarlo. El SSE entrega su token
y la carga inicial en el primer evento (`init`) y se reconecta creando un
`EventSource` nuevo.

La pantalla de login incluye un enlace **Crear una cuenta**. El alta pide
usuario, contraseña y el `ADMIN_TOKEN` del servidor. La sesión se guarda en el
almacenamiento local del dispositivo. **Ajustes > Sesión** permite cerrarla.

## Multiventana (escritorio)

Abrir la app una segunda vez **no arranca un proceso nuevo**: el plugin de
instancia única detecta la copia que ya corre, le pide que abra otra ventana y
la instancia recién lanzada termina. Todas las ventanas pertenecen al mismo
proceso, comparten memoria y se mantienen sincronizadas.

- **Quién manda**: Rust (`src-tauri/src/screens.rs`) es la única fuente de
  verdad de qué ventanas existen y de qué papel tiene cada una. No conoce el
  servidor ni el estado de la app; solo reparte roles.
- **Ventana líder**: la ventana `main` si sigue viva; si no, la primera ventana
  por orden de creación. Es la única que abre el SSE y la que difunde el estado
  al resto por el bus interno (`screen-bus`), con un término y una secuencia
  para descartar mensajes viejos.
- **Nueva ventana**: la abre la instancia original con la etiqueta `screen-2`,
  `screen-3`… Si hay un monitor libre la coloca ahí maximizada; si todos están
  ocupados, la abre tal cual, dejando que el sistema decida posición y tamaño.
  Arranca en la ruta inicial, no en `/dashboard`.
- **Reparto del dashboard**: cada ventana en `/dashboard` pinta dos carriles de
  servidor (`lane_count`). Al abrir o cerrar una ventana del dashboard el
  reparto se recalcula. La selección manual de un servidor intercambia carriles
  entre ventanas para no duplicarlo en dos pantallas.
- **Presentador**: solo una ventana muestra el feed de logs/alertas. Es
  pegajoso: no cambia porque otra vuelva al dashboard; solo se elige otra si la
  actual sale del dashboard o se oculta.
- **Notificaciones**: las lanza la ventana `main` (o la primera si no existe) y
  solo cuando no hay ninguna ventana visible (`any_visible`).

En web y Android no hay multiventana: la coordinación queda desactivada
(`managed = false`) y el dashboard conserva su rotación local.

## Datos

- Dashboard y detalle: el SSE `GET /api/events` entrega la carga inicial en
  `init` y los cambios en vivo; las vistas leen del estado en memoria.
- Alta/edición/baja: `POST/PUT/DELETE /api/servers`.

Las sparklines del dashboard se construyen en memoria con el histórico que trae
el evento `init` y con los snapshots en vivo; empiezan vacías al abrir la app.
El mismo `init` incluye la configuración persistida del servidor (`settings`),
que aporta los valores por defecto del formulario de alta y el límite de puntos
del histórico.

## Iconos

El icono original está en `src-tauri/icons/icon.svg`. Para regenerar los
formatos de escritorio (ICO/ICNS/PNG) y Android (mipmaps adaptativos):

```powershell
npx tauri icon src-tauri/icons/icon.svg
```

## Compilar

La aplicación puede ser compilada mediante **GitHub Actions**: no hay que instalar nada y el
resultado son instaladores listos para descargar (ver más abajo). Compilar en tu
ordenador requiere las librerías de compilación de Visual Studio para C++ en Windows y varias librerías 
de compilación binaria en Linux: Varios gigabytes.

### Con GitHub Actions (sin instalar nada)

En la pestaña **Actions** del repositorio hay dos workflows, y ambos se lanzan a
mano con **Run workflow**:

- **Desktop**: compila para Windows, Linux y macOS. Deja dos artefactos por
  sistema: los instaladores (`server-monitor-app-<sistema>-installers`) y el
  ejecutable portable (`server-monitor-app-<sistema>-portable`).
- **Android APK**: genera un APK de release firmado con una clave temporal,
  válido para instalar y probar (no para Play Store). El artefacto se llama
  `server-monitor-app-release-<número>`.

Se descargan desde la propia ejecución del workflow, en la sección
**Artifacts**. Los binarios no llevan la URL del servidor: se configura en la
propia app al iniciar sesión.

### En tu ordenador

Requisitos comunes:

- **Node.js 22 o superior** (los workflows usan 24) y `npm`.
- **Rust estable** con `rustup`; el proyecto exige **1.90 o superior**.
- Las dependencias del frontend: `npm install` en la raíz del monorepo.

Requisitos de escritorio, según el sistema:

- **Windows**: Visual Studio 2022 con la carga de trabajo **Desarrollo para el
  escritorio con C++** (compilador MSVC y Windows SDK). WebView2 ya viene con
  Windows 10/11.
- **macOS**: Xcode y sus Command Line Tools.
- **Linux**: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`,
  `libayatana-appindicator3-dev`, `librsvg2-dev`, `libssl-dev`, `libxdo-dev`,
  `libjavascriptcoregtk-4.1-dev`, `libsoup-3.0-dev` y `pkg-config`.

Requisitos de Android:

- **JDK 17**.
- **Android SDK** con `platform-tools`, `platforms;android-35` y
  `build-tools;35.0.0`.
- **NDK 27.1.12297006**, con las variables `ANDROID_HOME` y `NDK_HOME`
  apuntando al SDK y al NDK.
- Los targets de Rust para Android:

  ```bash
  rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
  ```

Comandos:

```powershell
npm run build:web
npm run tauri build
npm run tauri android build -- --apk
```

La primera vez que compiles para Android hay que inicializar el proyecto
nativo dentro de `app/`:

```powershell
npm run tauri android init
```

Los resultados quedan en `src-tauri/target/release/bundle/` (escritorio) y en
`src-tauri/gen/android/app/build/outputs/apk/` (Android).
