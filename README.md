# Plesk Dashboard

Monitorizacion de servidores Plesk y equipos Windows/Linux desde una app de
escritorio, con un servidor central que recoge y sirve los datos.

## Arquitectura

```text
   App  (web / escritorio / Android)
     |
     |  SSE con la carga inicial y los cambios en vivo
     v
   Servidor central  (Node + Fastify + MySQL)
     ^                  ^
     |                  |
     | sondeo HTTP      | snapshots y logs por HTTP
     |                  |
   Servidores Plesk    Agentes Daemon
                       (Windows / Linux)
```

- El **servidor central** es el unico que guarda datos. Sondea los Plesk con la
  API key que crea al darlos de alta y recibe por HTTP lo que le mandan los
  agentes.
- La **app** es un cliente: no sondea Plesk ni guarda historico en local. Pinta
  lo que le llega por SSE y manda las altas, ediciones y bajas.
- Cada equipo monitorizado lleva un **agente Daemon** que empuja sus metricas al
  servidor. No necesita Plesk ni abrir puertos.

## Componentes

| Carpeta | Que es | Documentacion |
|---|---|---|
| `server/` | API central en Node.js + Fastify + TypeScript, con MySQL/MariaDB. | [server/README.md](https://github.com/rubcc95/server-monitor/blob/main/server/README.md) |
| `app/` | App de escritorio SvelteKit (SPA) + Tauri 2, con variante web y Android. | [app/README.md](https://github.com/rubcc95/server-monitor/blob/main/app/README.md) |
| `daemon/` | Agente Rust para equipos Windows y Linux. | [daemon/README.md](https://github.com/rubcc95/server-monitor/blob/main/daemon/README.md) |
| `shared/` | Paquete `server-monitor-shared`: solo tipos (`.d.ts`), el contrato app/servidor. | - |

## Que es un Daemon

Un **daemon** es un programa que corre en segundo plano, sin ventana y sin
escuchar en ningun puerto. Se instala en el equipo que se quiere monitorizar y
hace todo el trabajo de salida:

1. Inicia sesion en el servidor central con `API_USER` / `API_PASS`.
2. Se auto-registra con el nombre del equipo (`POST /api/servers`), y el servidor
   crea el servidor de tipo Daemon si no existe.
3. Envia un snapshot con CPU, memoria, disco, red y procesos cada
   `intervalSec`.
4. Reporta tambien sus propios fallos como logs.

Como es el agente quien llama al servidor, no hace falta IP fija ni tocar el
router. Si el equipo se apaga, deja de enviar y el servidor lo refleja.

## Conceptos que vas a necesitar

Cada pieza esta explicada en un unico sitio. Aqui solo el mapa:

| Concepto | Donde se explica |
|---|---|
| Autenticacion, tokens de un solo uso y `ADMIN_TOKEN` | [server: Autenticacion](https://github.com/rubcc95/server-monitor/blob/main/server/README.md#autenticacion) |
| Alta, edicion y baja de servidores (Plesk y Daemon) | [server: Flujo completo](https://github.com/rubcc95/server-monitor/blob/main/server/README.md#flujo-completo) |
| **Enviar logs** desde una aplicacion: campos, limites y estado de lectura | [server: Logs](https://github.com/rubcc95/server-monitor/blob/main/server/README.md#logs) |
| **Enviar alertas** y mantenerlas vivas o desactivarlas | [server: Alertas](https://github.com/rubcc95/server-monitor/blob/main/server/README.md#alertas) |
| Configuracion persistente y limpieza de la base | [server: Configuracion persistente](https://github.com/rubcc95/server-monitor/blob/main/server/README.md#configuracion-persistente) |
| Despliegue del servidor en Plesk | [server: Despliegue en Plesk](https://github.com/rubcc95/server-monitor/blob/main/server/README.md#despliegue-en-plesk) |
| Pantallas de la app, login, sesion y compilacion | [app/README.md](https://github.com/rubcc95/server-monitor/blob/main/app/README.md) |
| Instalar y configurar el agente | [daemon/README.md](https://github.com/rubcc95/server-monitor/blob/main/daemon/README.md) |

Si vienes a **mandar logs o alertas desde un proyecto PHP**, empieza por las dos
filas marcadas en negrita: alli estan el ejemplo en PHP, la tabla de campos y
las reglas de lectura. Con `ADMIN_TOKEN` no hace falta login y el token no
caduca.

## Puesta en marcha

Requiere Node.js >= 22 y Rust (toolchain estable).

```bash
npm install            # instala y enlaza todos los workspaces
npm run dev            # app en el navegador (vite dev)
npm run server:dev     # servidor en http://localhost:8080
npm run agent:build    # compila el agente (Windows o Linux)
```

Para la app en modo Tauri, ejecuta dentro de `app/`:

```bash
cd app
npm run tauri dev
npm run tauri build
```

Estos otros comandos de la app funcionan igual desde la raiz (delegan en `app/`) o
dentro de `app/`:

```bash
npm run dev:web
npm run build
npm run build:web
npm run check
```

El servidor necesita una base de datos y variables de entorno; estan descritas
en [server/README.md](https://github.com/rubcc95/server-monitor/blob/main/server/README.md#requisitos).
