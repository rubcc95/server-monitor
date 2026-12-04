# Agente Daemon

Programa que se ejecuta en cada equipo Windows o Linux monitorizado y envía sus
datos al servidor central. La conexión siempre la inicia el agente (saliente),
así que no hay que abrir puertos ni tocar el router.

## Cómo funciona

El programa se usa **siempre igual: se ejecuta y ya está**. Al arrancarlo se
abre una consola que:

1. Pregunta los datos que falten (servidor, usuario, contraseña y nombre).
2. Comprueba las credenciales contra el servidor, para que un error se vea en el
   momento y no en un agente que falla en silencio.
3. Arranca el agente en segundo plano, sin ventana, y avisa de que ya está listo.

A partir de ahí **puedes cerrar la ventana**: el agente sigue funcionando y
enviando datos.

Por dentro, el mismo programa se lanza una segunda vez en segundo plano para
seguir trabajando. Ese detalle es interno: no tienes que hacer nada especial ni
escribir ningún argumento raro.

## Cómo se usa

1. Ejecuta el programa.
2. Responde a lo que pregunte, empezando por la URL del servidor central.
3. Cuando aparezca **«Agente listo»**, cierra la ventana.

Si el programa se ejecuta y ya había un agente en marcha, preguntará
`¿Pararlo? [s/N]`.

## Pararlo

- Ejecuta el programa otra vez y responde `s` a `¿Pararlo? [s/N]`.
- O ejecútalo con `--stop`, que lo para sin preguntar.
- `--status` solo dice si hay un agente en ejecución.

## Actualizaciones

El agente comprueba cada 6 horas (y un minuto después de arrancar) si hay una
versión nueva en GitHub con binario para su sistema. Si la hay, la descarga
junto a su ejecutable, comprueba el tamaño y el sha256, verifica que el binario
arranca, lo instala y se relanza con la misma configuración.

Para desactivarlo, arranca el agente con `--no-update`.

## Dónde está el log

- **Windows**: `%LOCALAPPDATA%\PleskAgent\agent.log`
- **Linux**: `~/.local/state/plesk-agent/agent.log`

## Qué envía

Cada pocos minutos envía al servidor el uso de CPU, memoria, swap, discos,
uptime, procesos y conexiones TCP del equipo.

Entre snapshot y snapshot manda un **latido** (`POST /api/agent/heartbeat`)
cada `heartbeatSec` (15 s por defecto, lo fija el servidor). El latido no lleva
métricas ni snapshot: solo confirma que el agente sigue vivo, para que el panel
detecte una caída en segundos en lugar de esperar al siguiente snapshot. Si un
latido falla, el servidor da el equipo por caído de inmediato, sin reintentos.

Al cerrarse avisa de que el equipo está caído, para que el panel no tarde en
enterarse.

## Configuración

La consola pregunta lo que no se pase como argumento:

| Argumento | Uso |
|---|---|
| `--server-url`, `-s` | URL del servidor central. |
| `--user`, `-u` | Usuario de la intranet. |
| `--password`, `-p` | Contraseña. Mejor no usarlo y teclearla cuando la pida: queda visible en el listado de procesos. |
| `--name`, `-n` | Nombre del equipo en el panel. Por defecto se usa el nombre del propio equipo. |
| `--stop` | Para el agente en ejecución. |
| `--status` | Dice si hay un agente en ejecución. |

El programa no lleva grabada la URL del servidor central, así que si algún día
el servidor cambia de sitio basta con pasar la nueva URL al ejecutarlo.

## Compilar

La opción recomendada es **GitHub Actions**: en la pestaña **Actions** del
repositorio, workflow **Daemon** → **Run workflow**. Compila en Windows y en
Linux, sin instalar nada, y deja un artefacto por sistema:
`server-monitor-daemon-Windows-portable` y
`server-monitor-daemon-Linux-portable`, descargables desde la ejecución del
workflow.

### En tu ordenador

Hace falta:

- **Rust estable** instalado con `rustup`.
- **Windows**: Visual Studio 2022 con la carga de trabajo **Desarrollo para el
  escritorio con C++** (aporta el compilador y el enlazador que necesita Rust).
- **Linux**: `gcc` y `pkg-config` (por ejemplo, `build-essential` en Debian y
  Ubuntu).

Desde la raíz del monorepo:

```bash
npm run agent:build            # versión debug, para probar
npm run agent:build:release    # versión optimizada, la que se distribuye
```

El binario queda en `daemon/target/debug/server-monitor-daemon` o en
`daemon/target/release/server-monitor-daemon` (`...daemon.exe` en Windows),
según la versión.
