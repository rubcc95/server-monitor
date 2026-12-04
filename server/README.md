# Servidor central

API Node.js + Fastify + TypeScript. Persiste en **MySQL/MariaDB con `mysql2`**,
igual que el resto de servicios Node del servidor (`hbf_ai`): pool unico,
`utf8mb4` y credenciales por variables de entorno.

## Requisitos

- Node.js **>= 20** para el servidor. Es lo que declara `server/package.json`
  (`engines`) y lo unico que necesita el codigo: `tsconfig` compila a `ES2022`
  y no se usa ninguna API exclusiva de versiones posteriores (Fastify 5 pide
  >= 20, `mysql2` y `@node-rs/argon2` menos aun). En produccion solo se ejecuta
  `dist/` ya compilado, sin `tsx` ni herramientas de desarrollo.

  El `engines: ">=22"` del `package.json` raiz aplica al **tooling del
  frontend** (`@sveltejs/kit` 3 pide >= 22.17 y `vite` 8 pide
  `^20.19.0 || >=22.12.0`), no al servidor. Aun asi, Node 22 es LTS: para
  produccion conviene usarlo en vez de una version impar (21.x esta EOL desde
  junio de 2024 y no recibe parches de seguridad).

- Una base de datos MySQL/MariaDB creada para esta app:

```sql
CREATE DATABASE plesk_dashboard
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
```

El usuario de `DB_USER` debe poder crear tablas en esa base. Las tablas se
crean solas al arrancar (`CREATE TABLE IF NOT EXISTS`), incluidas `users` y
`settings`.

## Variables de entorno

Ver `.env.example`:

| Variable | Descripcion |
|---|---|
| `HOST` / `PORT` | Escucha (por defecto `0.0.0.0:8080`). |
| `CORS_ORIGIN` | Origen permitido (`*` en desarrollo). |
| `ADMIN_TOKEN` | Token interno: autoriza `POST /api/auth/signup` y sustituye a la sesion en el resto de endpoints. Es la unica via para crear usuarios, asi que sin el no se puede entrar en la app: el alta responde `503` y el token no da acceso. |
| `DB_HOST` / `DB_PORT` | MySQL de la app (por defecto `localhost:3306`). |
| `DB_USER` / `DB_PASSWORD` | Credenciales de la app (obligatorias). |
| `DB_NAME` | Base de datos de la app (por defecto `plesk_dashboard`). |
| `DB_CONNECTION_LIMIT` | Conexiones del pool (por defecto 10). |
| `HEARTBEAT_SEC` | Cadencia de latido por defecto en segundos (por defecto 15). Solo siembra el valor inicial: cada servidor guarda el suyo. |

## Usuarios

La tabla `users` se crea al arrancar **vacia**: no hay ningun usuario por
defecto.

```sql
CREATE TABLE IF NOT EXISTS users (
  name VARCHAR(255) NOT NULL,
  pass VARCHAR(255) NOT NULL,
  PRIMARY KEY (name)
);
```

`pass` guarda un hash **Argon2id** en formato PHC (libreria
`@node-rs/argon2`). Los usuarios solo se crean con `POST /api/auth/signup` (en
la app, el enlace **Crear una cuenta**), que hashea la contrasena. No hay alta
por SQL. El primer usuario se crea desde la app, en **Crear una cuenta**, con el
`ADMIN_TOKEN` del servidor.

La contrasena debe tener al menos 8 caracteres. Sin `ADMIN_TOKEN` configurado,
el endpoint responde `503` y no hay ninguna forma de crear el primer usuario,
asi que la app queda inutilizable.

No hay migracion desde otros formatos (por ejemplo MD5): los usuarios deben
registrarse con un hash nuevo.

## Configuracion persistente

La tabla `settings` guarda una sola fila (id `1`) con los valores por defecto
de los servidores nuevos y los limites del historico. Al arrancar, si la fila
no existe, se siembra con los valores iniciales; a partir de ahi manda siempre
lo guardado en la base. El servidor los lee en cada uso (historico y
auto-registro) y la app recibe la copia vigente en el `init` del SSE.

```sql
CREATE TABLE IF NOT EXISTS settings (
  id TINYINT UNSIGNED NOT NULL,
  interval_sec INT NOT NULL,
  heartbeat_sec INT NOT NULL DEFAULT 15,
  cpu_warn DOUBLE NOT NULL,
  cpu_crit DOUBLE NOT NULL,
  mem_warn DOUBLE NOT NULL,
  mem_crit DOUBLE NOT NULL,
  disk_warn DOUBLE NOT NULL,
  disk_crit DOUBLE NOT NULL,
  load_warn DOUBLE NOT NULL,
  load_crit DOUBLE NOT NULL,
  history_days INT NOT NULL,
  history_points INT NOT NULL,
  snapshot_retention_days INT NOT NULL DEFAULT 7,
  read_log_retention_days INT NOT NULL DEFAULT 7,
  cleanup_interval_hours INT NOT NULL DEFAULT 6,
  PRIMARY KEY (id)
);
```

Valores iniciales: `intervalSec=300`, `heartbeatSec=15` (o `HEARTBEAT_SEC`),
CPU `80/95`, RAM `80/95`, disco `92/98`,
carga por nucleo `1/2`, `historyDays=7`, `historyPoints=300`,
`snapshotRetentionDays=7`, `readLogRetentionDays=7` y
`cleanupIntervalHours=6`. Se usan en el auto-registro de agentes Daemon, en el
formulario de alta de la app, en el historico que devuelve el servidor y en la
limpieza de la base de datos.

Las instalaciones existentes reciben las columnas e indices nuevos al arrancar
(el servidor comprueba `information_schema` antes de alterar), sin perder datos.

## Limpieza de la base de datos

Al arrancar, y despues cada `cleanupIntervalHours` horas, un barrido borra:

- los snapshots con `collected_at` anterior a `snapshotRetentionDays` dias;
- los logs con `read = 1` y `created_at` anterior a `readLogRetentionDays` dias.

Los logs sin leer no se borran nunca. El borrado va por lotes de 5.000 filas
para no bloquear las tablas. La configuracion se lee en cada barrido; los
nuevos dias de retencion se aplican en el siguiente barrido y la nueva
frecuencia se usa para programar el siguiente.

## Autenticacion

El login valida `username` / `password` contra la tabla `users` y emite un
**token de un solo uso**:

1. `POST /api/auth/login` con `{ "username": "...", "password": "..." }`.
   Responde `{ token, expiresAt, username }`.
2. Cada peticion a `/api/*` lleva `Authorization: Bearer <token>`.
3. El servidor consume el token y entrega el siguiente en la cabecera
   `X-Auth-Token` (y su caducidad en `X-Auth-Token-Expires`). Hay que guardar
   siempre el valor nuevo.
4. Los tokens caducan a los **15 minutos** desde que se emiten.
5. `POST /api/auth/logout` consume el token y cierra la sesion.
6. `POST /api/auth/password` cambia la contraseña con `{ "password": "..." }`.
   Con una sesion de usuario se ignora `user` y se usa el dueño de la sesion;
   con `ADMIN_TOKEN` hay que enviar `user` para indicar a quien se le cambia.
   La contraseña solo se valida como no vacia. Tras el cambio se revocan todas
   las sesiones del usuario salvo la emitida para esa misma peticion (con
   `ADMIN_TOKEN`, todas).

`ADMIN_TOKEN` sirve como sustituto de la sesion para aplicaciones internas:
se envia tambien como `Authorization: Bearer <ADMIN_TOKEN>` (o `?token=` en
`/api/events`) y da acceso a los mismos endpoints, sin login previo. En este
caso el token **no se consume ni rota**: la respuesta devuelve el mismo valor
en `X-Auth-Token` (y en el `init` del SSE). `ADMIN_TOKEN` tambien autoriza
`POST /api/auth/signup` en la cabecera `X-Admin-Token`.

La tabla `sessions` guarda solo el hash SHA-256 de los tokens de sesion. El
consumo es atomico (`DELETE ... WHERE token_hash = ? AND expires_at > ?`), asi
que dos peticiones simultaneas con el mismo token no pueden prosperar: el
cliente debe serializar sus llamadas.

El SSE (`GET /api/events`) es la excepcion: `EventSource` no puede mandar
cabeceras, asi que el token viaja en `?token=`. Con una sesion, el servidor lo
consume y envia el token nuevo junto con la **carga inicial** en el primer
evento del flujo (`event: init`). La app debe reconectar creando un
`EventSource` nuevo, nunca reutilizar el anterior: cada reconexion vuelve a
recibir el `init` completo.

Los endpoints de alerta (`/api/alerts/heartbeat` y `/api/alerts/deactivate`)
siguen usando el token propio de cada alerta, no la sesion.

## Arranque

Desde la raiz del monorepo:

```bash
npm install
npm run server:dev
```

Produccion: `npm run server:build` y `npm run server:start`.

## Flujo completo

1. **Alta de un Plesk** (`POST /api/servers` con `login` + `password`): el
   servidor descubre la suscripcion con shell y crea la API key. La key queda
   ligada a la **IP del servidor**, que es quien sondeara.
2. **Sondeo**: el scheduler arranca un temporizador por servidor Plesk. Hace un
   primer sondeo inmediato y luego uno cada `intervalSec`. Cada snapshot se
   guarda en `snapshots` con la hora de recepcion que pone el servidor.
3. **Lectura por la app**: el SSE `/api/events` entrega la carga inicial en el
   evento `init` (servidores, ultimo snapshot, historico, procesos y alertas)
   y despues los cambios en vivo.
4. **Procesos**: el scheduler de Plesk recoge el top 10 por CPU y el top 10 por
   RAM en cada sondeo. En los servidores Daemon los incluye el agente en cada
   snapshot.
5. **Daemon**: el agente (Windows o Linux) inicia sesion con `API_USER` /
   `API_PASS` y se auto-registra con `POST /api/servers`, cuerpo
   `{ "name": "WIN-01" }`. El servidor crea el servidor Daemon si no existe y
   vincula la sesion a el. El
   agente usa esa misma sesion (rotando el token en cada respuesta) para
   `/api/agent/snapshots` y `/api/logs`.
   El nombre de servidor es unico.
6. **Latidos**: el snapshot sigue siendo la unica fuente de metricas, pero no
   la unica senal de vida. Cada servidor tiene su `heartbeatSec` (15 s por
   defecto, configurable en el alta o la edicion; `HEARTBEAT_SEC` define el
   valor inicial de las altas nuevas). Un unico latido fallido se interpreta
   como caida:
   - **Daemon**: el agente envia `POST /api/agent/heartbeat` entre snapshots.
     El servidor renueva `last_seen_at` y rearma el vigilante; no se guarda
     snapshot ni se difunde un evento por latido.
   - **Plesk**: el servidor hace una peticion barata cada `heartbeatSec`
     (`GET /api/v2/domains/{id}` con la API key), sin lanzar shell. Si falla,
     se pone la alerta de caida y se difunde `server-change` al momento; si
     vuelve a responder, se cierra.

   En ambos casos solo se escriben transiciones: la BD no recibe snapshots
   extra. Asi una caida se detecta en decenas de segundos sin bajar el
   intervalo de sondeo (que puede seguir en 5 minutos).

## Endpoints

| Metodo | Ruta | Descripcion |
|---|---|---|
| POST | `/api/auth/login` | Login; devuelve el primer token. Publico. |
| POST | `/api/auth/signup` | Alta de usuario. Exige `X-Admin-Token: <ADMIN_TOKEN>`. |
| GET | `/api/auth/me` | Usuario de la sesion. |
| POST | `/api/auth/logout` | Cierra la sesion actual. |
| POST | `/api/auth/password` | Cambia la contraseña y revoca las demas sesiones del usuario. |
| GET | `/health` | Estado del proceso y de la BD. Publico. |
| GET | `/api/events?token=` | SSE unico: primer evento `init` con token y carga inicial; despues eventos en vivo. |
| POST | `/api/servers` | Alta administrativa, o auto-registro de agente Daemon con `{ "name": "..." }`. |
| PUT | `/api/servers/:id` | Edicion. Con credenciales renueva la API key. |
| DELETE | `/api/servers/:id` | Baja. Revoca la key en Plesk (best effort). |
| POST | `/api/agent/snapshots` | Snapshot del agente Daemon (sesion vinculada). |
| POST | `/api/agent/heartbeat` | Latido del agente Daemon: solo confirma que sigue vivo (sesion vinculada). |
| POST | `/api/logs` | Alta de un log (sesion o `ADMIN_TOKEN`). Lo difunde por SSE. |
| GET | `/api/logs?since=&limit=` | Historico: `since` en epoch ms (por defecto, 7 dias) y `limit` (200 por defecto, maximo 1000). |
| PATCH | `/api/logs` | Marca todos los logs como leidos. |
| PATCH | `/api/logs/:id` | Cambia el estado de lectura de un log. |
| DELETE | `/api/logs/:id` | Elimina un log. |
| POST | `/api/alerts` | Alta de una alerta. Devuelve su token de desactivacion. |
| POST | `/api/alerts/heartbeat` | Latido de la alerta (bearer = token de la alerta). |
| POST | `/api/alerts/deactivate` | Desactiva la alerta (bearer = token de la alerta). |

## Logs

Un log es un evento puntual: el servidor guarda una fila y la app lo muestra al
momento. Se envia con `POST /api/logs`, autenticado con una sesion de usuario o,
si el emisor es una aplicacion interna, con `ADMIN_TOKEN` como bearer.

Para scripts y procesos desatendidos se recomienda `ADMIN_TOKEN`: no caduca ni
rota, asi que no hay que renovarlo entre peticiones. Con una sesion de usuario el
token es de un solo uso y cambia en cada respuesta (`X-Auth-Token`), lo que
complica los envios en paralelo.

### Cuerpo del log

| Campo | Obligatorio | Tipo y limite | Si se omite |
|---|---|---|---|
| `mode` | si | `error`, `warn` o `info`. | Se rechaza con 400. |
| `source` | si | Texto de 1 a 255 caracteres tras `trim`. | Se rechaza con 400. |
| `message` | si | Texto de 1 a 10.000 caracteres tras `trim`. | Se rechaza con 400. |
| `code` | no | Entero. | Se guarda `NULL`. |
| `domain` | no | Texto de hasta 255 caracteres. | Se guarda `NULL`. Una cadena vacia tambien. |
| `color` | no | Color CSS: `#rgb`, `#rrggbb`, `#rrggbbaa`, un nombre o `rgb()`/`rgba()`/`hsl()`/`hsla()`. Maximo 64 caracteres. | Sin color. |
| `read` | no | Booleano. | Lo deduce el servidor a partir de `mode` (ver abajo). |

El `color` se valida con una expresion regular: si el valor no encaja, **se
rechaza el log entero** con 400, no se ignora el campo.

### Estado de lectura

Si el emisor **no** envia `read`, el servidor lo decide por el `mode`:

- `error` y `warn` se guardan **sin leer**: aparecen en el dashboard, generan
  aviso y **no se borran nunca** hasta que alguien los marque como leidos.
- `info` se guarda **leido**: no aparece en el dashboard, no genera aviso y el
  barrido de limpieza lo borra cuando supera `readLogRetentionDays` dias (7 por
  defecto).

Si el emisor envia `read`, ese valor manda: `true` lo trata como leido y `false`
lo mantiene pendiente, sea cual sea el `mode`.

`createdAt` lo pone el servidor al recibir la peticion; no se puede antedatar. El
servidor **no deduplica**: cada POST crea una fila, asi que un reintento genera
un log nuevo.

### Ejemplo en PHP

Requiere la extension `curl`. El helper sirve para logs y alertas:

```php
const PLESK_BASE  = 'https://monitor.example.com'; // URL del servidor central
const PLESK_TOKEN = 'token-de-administracion'; // ADMIN_TOKEN del servidor

/**
 * @return array{status: int, body: mixed}
 */
function pleskRequest(string $method, string $path, ?array $body, string $bearer): array
{
    $headers = ['Accept: application/json', 'Authorization: Bearer ' . $bearer];
    if ($body !== null) {
        $headers[] = 'Content-Type: application/json';
    }

    $ch = curl_init(PLESK_BASE . $path);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST  => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER     => $headers,
        CURLOPT_POSTFIELDS     => $body === null ? null : json_encode($body, JSON_UNESCAPED_UNICODE),
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT        => 10,
    ]);

    $raw    = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $error  = curl_error($ch);
    curl_close($ch);

    if ($raw === false) {
        throw new RuntimeException('No se pudo contactar con ' . PLESK_BASE . ': ' . $error);
    }

    return [
        'status' => $status,
        'body'   => $raw === '' ? null : json_decode($raw, true),
    ];
}

function pleskLog(string $mode, string $source, string $message, array $extra = []): array
{
    $res = pleskRequest('POST', '/api/logs', array_merge([
        'mode'    => $mode,
        'source'  => $source,
        'message' => $message,
    ], $extra), PLESK_TOKEN);

    if ($res['status'] !== 201) {
        throw new RuntimeException(
            'Log rechazado (HTTP ' . $res['status'] . '): ' . json_encode($res['body'])
        );
    }

    return $res['body']; // id, createdAt, read y demas campos guardados
}
```

En produccion conviene leer el token de una variable de entorno
(`getenv('PLESK_ADMIN_TOKEN')`) en vez de escribirlo en el codigo.

Usos:

```php
// Sin leer: sale en el dashboard, avisa y no caduca.
pleskLog('error', 'importacion', 'No se pudo abrir el Excel', [
    'code'   => 500,
    'domain' => 'ejemplo.com',
]);

// Sin leer: aviso.
pleskLog('warn', 'importacion', 'El Excel tenia filas vacias');

// Leido: solo queda en el historico y caduca a los 7 dias.
pleskLog('info', 'importacion', 'Importacion terminada: 120 filas');

// Forzar el estado de lectura.
pleskLog('info', 'importacion', 'Resumen interno', ['read' => false]);
```

`JSON_UNESCAPED_UNICODE` evita que las tildes y la enie viajen escapadas. Los
porcentajes y demas caracteres del mensaje no necesitan escaparse.

Si en vez de `ADMIN_TOKEN` se usa una sesion de usuario, hay que hacer login y
guardar el token nuevo de cada respuesta:

```php
function pleskLogin(string $username, string $password): string
{
    $ch = curl_init(PLESK_BASE . '/api/auth/login');
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER     => ['Content-Type: application/json'],
        CURLOPT_POSTFIELDS     => json_encode([
            'username' => $username,
            'password' => $password,
        ]),
        CURLOPT_TIMEOUT        => 10,
    ]);
    $raw    = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);

    if ($status !== 200) {
        throw new RuntimeException('Login HTTP ' . $status . ': ' . $raw);
    }

    return json_decode($raw, true)['token'];
}
```

Ese token caduca a los 15 minutos, se consume con cada peticion y el siguiente
llega en la cabecera `X-Auth-Token`. Dos peticiones simultaneas no pueden
compartir token: si hay que enviar logs en paralelo, cada una necesita su propia
sesion.

### Historico

`GET /api/logs?since=&limit=` devuelve los logs mas recientes de la ventana,
ordenados del mas antiguo al mas nuevo:

- `since`: epoch en **milisegundos**. Por defecto, hace 7 dias.
- `limit`: numero de filas. Por defecto 200, maximo 1000. Se queda con las mas
  recientes y luego las ordena de forma ascendente.

Ambos son numeros, no fechas ISO. En PHP: `(int) (microtime(true) * 1000)`.

### Como se ve en la app

- **Dashboard**: mezcla cronologica de alertas activas y logs **sin leer**. Los
  logs leidos no aparecen nunca.
- **Alertas** (`/alerts`): todos los logs de los ultimos 7 dias (maximo 200
  cargados), con los no leidos primero. Permite filtrar por `mode` y buscar en
  `source`, `domain`, `code` y `message`, marcar leido/no leido o eliminar.
- **Contador de la navegacion**: suma de logs sin leer y alertas activas.
- **Avisos flotantes**: solo para `error` y `warn`, durante 6 segundos. Dos logs
  con el mismo `mode`, `source`, `domain` y `message` en menos de un minuto
  generan un solo aviso, aunque ambos queden guardados. `info` no avisa.
- **`color`**: solo tine el aviso flotante; no cambia el color de la fila en el
  historico.

## Alertas

Una alerta es un log que permanece activo hasta que el servidor la desactiva.
Se guarda en la tabla `alerts` con los mismos campos que `logs` mas
`last_heartbeat_at`, `deactivated_at` y el hash de su token. No se inserta en
`logs`: ambos historicos son independientes. El campo `read` no existe en las
alertas: si se envia en el cuerpo, se ignora.

Mientras los logs son eventos puntuales, las alertas representan un estado que
sigue vigente (una importacion en curso, un servicio caido...). La app las
mantiene visibles, como aviso flotante persistente, hasta que se desactivan.

### Ciclo de vida

1. `POST /api/alerts` con el mismo cuerpo que `/api/logs` y una sesion o
   `ADMIN_TOKEN`. Responde `{ alert, token }`. El token de la alerta solo se
   entrega en esta respuesta: hay que guardarlo.
2. Mientras la alerta deba seguir activa, el emisor llama periodicamente a
   `POST /api/alerts/heartbeat` con `Authorization: Bearer <token de la alerta>`.
3. Se desactiva de dos formas:
   - explicita: `POST /api/alerts/deactivate` con el mismo bearer;
   - automatica: si pasan **120 s** sin heartbeat, el servidor la cierra.
4. La app recibe el alta y la baja por SSE (`alert` y `alert-deactivated`) y
   muestra las activas en `/alerts` y en el feed del dashboard.

`/api/alerts/heartbeat` y `/api/alerts/deactivate` no usan la sesion ni el
`ADMIN_TOKEN`: el token de la alerta es su unica credencial.

### Alta en PHP

```php
$alta = pleskRequest('POST', '/api/alerts', [
    'mode'    => 'error',
    'source'  => 'importacion',
    'message' => 'Importacion de pedidos en curso',
    'domain'  => 'ejemplo.com',
], PLESK_TOKEN);

if ($alta['status'] !== 201) {
    throw new RuntimeException(
        'Alerta rechazada (HTTP ' . $alta['status'] . '): ' . json_encode($alta['body'])
    );
}

$alertId    = $alta['body']['alert']['id'];
$alertToken = $alta['body']['token']; // guardalo: no se vuelve a entregar
```

### Latido y desactivacion en PHP

```php
// Latido. Recomendado cada 30 s; a los 120 s sin latido la alerta se cierra sola.
$latido = pleskRequest('POST', '/api/alerts/heartbeat', null, $alertToken);

if ($latido['status'] === 409) {
    // Ya estaba desactivada (por tiempo o por otro proceso): deja de latir.
}

// Desactivacion explicita. Es idempotente: repetirla no falla.
$baja = pleskRequest('POST', '/api/alerts/deactivate', null, $alertToken);
```

El latido responde `{ ok, alertId, lastHeartbeatAt }`. La desactivacion responde
`{ ok, alertId, deactivatedAt }`.

### Proceso largo dentro de la misma ejecucion

```php
$alertToken = /* token devuelto por POST /api/alerts */;
$ultimoLatido = time();

try {
    foreach ($filas as $fila) {
        procesar($fila);

        if (time() - $ultimoLatido >= 30) {
            pleskRequest('POST', '/api/alerts/heartbeat', null, $alertToken);
            $ultimoLatido = time();
        }
    }
} finally {
    pleskRequest('POST', '/api/alerts/deactivate', null, $alertToken);
}
```

El `finally` es importante: si el proceso falla, la alerta no queda colgada.

### Proceso que dura mas que la peticion

Si el trabajo sigue en segundo plano (cron, cola, importacion por fases), la
peticion que creo la alerta ya habra terminado. En ese caso:

1. Guardar `alertId` y `alertToken` en la base de datos o en un fichero.
2. Un cron cada 30 s lee el token y manda el latido.
3. Cuando el trabajo termina de verdad, `deactivate` y se borra el token
   guardado.

Si el cron muere o se olvida de latir, la alerta se cierra sola pasados 120 s:
no queda activa indefinidamente.

## Despliegue en Plesk

Plesk/Passenger no carga bien `dist/index.js` como entrada ESM. El archivo de
inicio de la aplicacion Node debe ser:

```text
start.cjs
```

`start.cjs` se ejecuta como CommonJS y hace un `import()` dinamico de
`dist/index.js`. Escribe el resultado en `launcher.log`, en la raiz de la app.
