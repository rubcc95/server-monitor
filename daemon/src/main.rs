//! Agente del Plesk Dashboard para Windows y Linux.
//!
//! Se autentica en el servidor central, se registra y envia un snapshot por
//! ciclo. La recogida se hace de forma nativa: API Win32 en Windows y `/proc`
//! en Linux, sin ejecutar comandos externos. La CPU global se calcula aqui
//! restando los contadores acumulados del ciclo anterior, y los procesos se
//! calculan tambien aqui comparando con el snapshot anterior.
//!
//! Al ejecutarse sin argumentos abre el dialogo de configuracion (`setup`) y
//! relanza este mismo binario con `--agent` en un proceso sin consola. Asi el
//! agente sobrevive al cierre de la ventana del lanzador.

mod collector;
mod config;
mod instance;
mod ipc;
mod payload;
mod setup;
mod updater;

#[cfg(not(any(windows, target_os = "linux")))]
compile_error!("el agente Daemon solo compila para Windows y Linux");

use std::{
	collections::HashSet,
	sync::Mutex,
	time::{Duration, Instant},
};

use clap::Parser;
use serde::Deserialize;
#[cfg(windows)]
use windows_sys::Win32::System::Console::{
	CTRL_BREAK_EVENT, CTRL_CLOSE_EVENT, CTRL_C_EVENT, CTRL_LOGOFF_EVENT, CTRL_SHUTDOWN_EVENT,
	SetConsoleCtrlHandler,
};

use crate::{collector::Collector, payload::SnapshotPayload};

#[derive(Debug, Parser)]
#[command(
	name = "server-monitor-daemon",
	version,
	about = "Agente del Plesk Dashboard"
)]
struct Args {
	/// Bucle del agente sin consola. Lo usa el propio lanzador.
	#[arg(long, hide = true)]
	agent: bool,

	/// URL del servidor central
	#[arg(long = "server-url", short = 's', value_name = "URL")]
	server_url: Option<String>,

	/// Usuario de la intranet.
	#[arg(long, short = 'u', value_name = "USUARIO")]
	user: Option<String>,

	/// Contrasena. Si se omite se pregunta por consola.
	#[arg(long, short = 'p', value_name = "CONTRASENA")]
	password: Option<String>,

	/// Nombre del agente. Por defecto, el del equipo.
	#[arg(long, short = 'n', value_name = "NOMBRE")]
	name: Option<String>,

	/// Para el agente que este en ejecucion y espera a que termine.
	#[arg(long, conflicts_with_all = ["status", "agent"])]
	stop: bool,

	/// Dice si hay un agente en ejecucion.
	#[arg(long, conflicts_with_all = ["stop", "agent"])]
	status: bool,

	/// No busca actualizaciones del agente.
	#[arg(long)]
	no_update: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginResponse {
	token: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterResponse {
	#[serde(default)]
	interval_sec: Option<u64>,
	#[serde(default)]
	heartbeat_sec: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotResponse {
	#[serde(default)]
	interval_sec: Option<u64>,
	#[serde(default)]
	heartbeat_sec: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HeartbeatResponse {
	#[serde(default)]
	interval_sec: Option<u64>,
	#[serde(default)]
	heartbeat_sec: Option<u64>,
}

/// Sesion autenticada. El token se renueva en cada respuesta.
struct Session {
	token: String,
}

/// Error de una peticion HTTP, separando el 401 (sesion caducada o invalida).
enum HttpFailure {
	Unauthorized,
	Other(String),
}

impl HttpFailure {
	fn message(&self) -> String {
		match self {
			HttpFailure::Unauthorized => "sesion rechazada (401)".to_string(),
			HttpFailure::Other(message) => message.clone(),
		}
	}
}

enum SnapshotError {
	Unauthorized,
	Other(String),
}

/// Origen con el que el agente firma sus logs en el servidor central.
#[cfg(windows)]
const LOG_SOURCE: &str = "windows-agent";
#[cfg(target_os = "linux")]
const LOG_SOURCE: &str = "linux-agent";

/// URL y token para el ultimo aviso. Se rellena al autenticarse.
static SHUTDOWN: Mutex<Option<(String, String)>> = Mutex::new(None);

fn remember_token(base_url: &str, token: &str) {
	if let Ok(mut state) = SHUTDOWN.lock() {
		*state = Some((base_url.to_string(), token.to_string()));
	}
}

fn forget_token() {
	if let Ok(mut state) = SHUTDOWN.lock() {
		*state = None;
	}
}

/// Instala el aviso de caida para Ctrl+C, cierre de consola, logoff y apagado.
///
/// `TerminateProcess` o la parada como servicio no pasan por aqui: cuando el
/// sistema mata el proceso sin darle tiempo no hay forma de avisar.
#[cfg(windows)]
fn install_shutdown_handler() {
	unsafe {
		SetConsoleCtrlHandler(Some(on_console_ctrl), 1);
	}
}

#[cfg(windows)]
unsafe extern "system" fn on_console_ctrl(ctrl_type: u32) -> i32 {
	if matches!(
		ctrl_type,
		CTRL_C_EVENT
			| CTRL_BREAK_EVENT
			| CTRL_CLOSE_EVENT
			| CTRL_LOGOFF_EVENT
			| CTRL_SHUTDOWN_EVENT
	) {
		send_offline_snapshot();
	}
	// FALSE: tras avisar, que el manejador por defecto cierre el proceso.
	0
}

/// Ultimo snapshot al cerrar: solo `reachable = false`, sin datos opcionales,
/// para que el servidor marque el equipo caido sin esperar al timeout.
fn send_offline_snapshot() {
	let Some((base_url, token)) = SHUTDOWN.lock().ok().and_then(|mut state| state.take())
	else {
		return;
	};

	let agent = ureq::AgentBuilder::new()
		.timeout(Duration::from_secs(3))
		.build();
	let _ = agent
		.post(&format!("{base_url}/api/agent/snapshots"))
		.set("Authorization", &format!("Bearer {token}"))
		.send_json(serde_json::json!({ "reachable": false }));
}

fn http_failure(error: ureq::Error) -> HttpFailure {
	match error {
		ureq::Error::Status(401, _) => HttpFailure::Unauthorized,
		ureq::Error::Status(code, response) => {
			let body = response.into_string().unwrap_or_default();
			HttpFailure::Other(format!("HTTP {code}: {body}"))
		}
		ureq::Error::Transport(transport) => {
			HttpFailure::Other(format!("error de transporte: {transport}"))
		}
	}
}

/**
 * Igual que `http_failure`, pero guarda el token nuevo que el servidor incluye
 * tambien en las respuestas de error (salvo el 401, donde no hay sesion).
 */
fn http_failure_with_token(error: ureq::Error, session: &mut Session) -> HttpFailure {
	match error {
		ureq::Error::Status(401, _) => HttpFailure::Unauthorized,
		ureq::Error::Status(code, response) => {
			apply_token(&response, session);
			let body = response.into_string().unwrap_or_default();
			HttpFailure::Other(format!("HTTP {code}: {body}"))
		}
		ureq::Error::Transport(transport) => {
			HttpFailure::Other(format!("error de transporte: {transport}"))
		}
	}
}

/// Guarda el token nuevo que el servidor entrega en cada respuesta.
fn apply_token(response: &ureq::Response, session: &mut Session) {
	if let Some(token) = response.header("X-Auth-Token") {
		if !token.is_empty() {
			session.token = token.to_string();
		}
	}
}

/// Envia un log al servidor central sin bloquear el flujo del agente.
///
/// Si el envio falla solo queda constancia en stderr: no se reintenta para no
/// encadenar fallos cuando el problema es justamente la conectividad.
struct LogReporter<'a> {
	agent: &'a ureq::Agent,
	base_url: &'a str,
	name: &'a str,
	/// Ultimos mensajes difundidos, para no repetirlos en cada ciclo.
	last: HashSet<String>,
}

impl<'a> LogReporter<'a> {
	fn new(agent: &'a ureq::Agent, base_url: &'a str, name: &'a str) -> Self {
		Self {
			agent,
			base_url,
			name,
			last: HashSet::new(),
		}
	}

	fn report(&mut self, session: &mut Session, mode: &str, message: String) {
		eprintln!("[agent] {message}");

		if !self.last.insert(format!("{mode}:{message}")) {
			return;
		}

		let payload = serde_json::json!({
			"mode": mode,
			"source": LOG_SOURCE,
			"message": format!("[{}] {message}", self.name),
		});

		let result = self
			.agent
			.post(&format!("{}/api/logs", self.base_url))
			.set("Authorization", &format!("Bearer {}", session.token))
			.send_json(payload);

		match result {
			Ok(response) => {
				apply_token(&response, session);
				remember_token(self.base_url, &session.token);
			}
			Err(error) => {
				let failure = http_failure_with_token(error, session);
				remember_token(self.base_url, &session.token);
				eprintln!("[agent] no se pudo enviar el log: {}", failure.message());
			}
		}
	}

	/// Tras un ciclo limpio se permite volver a reportar los mismos fallos.
	fn reset(&mut self) {
		self.last.clear();
	}
}

fn login(
	agent: &ureq::Agent,
	base_url: &str,
	user: &str,
	password: &str,
) -> Result<String, HttpFailure> {
	let response = agent
		.post(&format!("{base_url}/api/auth/login"))
		.send_json(serde_json::json!({ "username": user, "password": password }))
		.map_err(http_failure)?;

	response
		.into_json::<LoginResponse>()
		.map(|body| body.token)
		.map_err(|error| HttpFailure::Other(format!("respuesta de login invalida: {error}")))
}

fn register_agent(
	agent: &ureq::Agent,
	base_url: &str,
	session: &mut Session,
	name: &str,
) -> Result<RegisterResponse, HttpFailure> {
	let response = agent
		.post(&format!("{base_url}/api/servers"))
		.set("Authorization", &format!("Bearer {}", session.token))
		.send_json(serde_json::json!({ "name": name }))
		.map_err(|error| http_failure_with_token(error, session))?;

	apply_token(&response, session);
	response
		.into_json::<RegisterResponse>()
		.map_err(|error| HttpFailure::Other(format!("respuesta de registro invalida: {error}")))
}

fn send_snapshot(
	agent: &ureq::Agent,
	base_url: &str,
	session: &mut Session,
	snapshot: &SnapshotPayload,
) -> Result<SnapshotResponse, SnapshotError> {
	let response = match agent
		.post(&format!("{base_url}/api/agent/snapshots"))
		.set("Authorization", &format!("Bearer {}", session.token))
		.send_json(snapshot)
	{
		Ok(response) => response,
		Err(ureq::Error::Status(401, _)) => return Err(SnapshotError::Unauthorized),
		Err(error) => {
			let failure = http_failure_with_token(error, session);
			return Err(SnapshotError::Other(failure.message()));
		}
	};

	apply_token(&response, session);
	response
		.into_json::<SnapshotResponse>()
		.map_err(|error| SnapshotError::Other(format!("respuesta de snapshot invalida: {error}")))
}

/// Latido: confirma al servidor que el agente sigue vivo, sin snapshot.
fn send_heartbeat(
	agent: &ureq::Agent,
	base_url: &str,
	session: &mut Session,
) -> Result<HeartbeatResponse, SnapshotError> {
	let response = match agent
		.post(&format!("{base_url}/api/agent/heartbeat"))
		.set("Authorization", &format!("Bearer {}", session.token))
		.call()
	{
		Ok(response) => response,
		Err(ureq::Error::Status(401, _)) => return Err(SnapshotError::Unauthorized),
		Err(error) => {
			let failure = http_failure_with_token(error, session);
			return Err(SnapshotError::Other(failure.message()));
		}
	};

	apply_token(&response, session);
	response
		.into_json::<HeartbeatResponse>()
		.map_err(|error| SnapshotError::Other(format!("respuesta de latido invalida: {error}")))
}

fn run_agent(args: &Args) -> Result<(), String> {
	instance::acquire_wait(Duration::from_secs(20))?;
	updater::start(!args.no_update);

	let server_url = args
		.server_url
		.as_deref()
		.map(config::normalize_url)
		.transpose()?
		.ok_or_else(|| "falta --server-url".to_string())?;
	let api_user = args
		.user
		.as_deref()
		.map(str::trim)
		.filter(|value| !value.is_empty())
		.map(str::to_string)
		.ok_or_else(|| "falta --user".to_string())?;
	let api_pass = args
		.password
		.clone()
		.or_else(|| config::env_value("PLESK_AGENT_PASSWORD"))
		.ok_or_else(|| "falta la contrasena (--password o PLESK_AGENT_PASSWORD)".to_string())?;
	let name = config::resolve_name(args.name.as_deref());
	let mut interval = config::clamp_interval(config::DEFAULT_INTERVAL_SEC);
	let mut heartbeat = config::clamp_heartbeat(config::DEFAULT_HEARTBEAT_SEC);
	let agent = ureq::AgentBuilder::new()
		.timeout(Duration::from_secs(10))
		.build();

	println!(
		"[agent] iniciado server={server_url} name={name} interval_sec={} heartbeat_sec={}",
		interval.as_secs(),
		heartbeat.as_secs()
	);

	let mut session: Option<Session> = None;
	let mut registered = false;
	let mut collector = Collector::new();
	let mut reporter = LogReporter::new(&agent, &server_url, &name);
	// El primer snapshot se envia en el primer ciclo; despues manda `interval`.
	let mut next_snapshot = Instant::now();
	// Verdadero cuando el proceso se sustituye por una version nueva.
	let mut restarting = false;

	let stop = ipc::StopEvent::create()?;
	#[cfg(windows)]
	install_shutdown_handler();
	#[cfg(target_os = "linux")]
	ipc::install_handlers();

	loop {
		let mut had_error = false;
		let mut reset_session = false;

		if session.is_none() {
			match login(&agent, &server_url, &api_user, &api_pass) {
				Ok(token) => {
					remember_token(&server_url, &token);
					session = Some(Session { token });
					registered = false;
					println!("[agent] sesion iniciada");
				}
				Err(error) => {
					eprintln!("[agent] fallo al iniciar sesion: {}", error.message());
					had_error = true;
				}
			}
		}

		if let Some(current) = session.as_mut() {
			if !registered {
				match register_agent(&agent, &server_url, current, &name) {
					Ok(response) => {
						if let Some(seconds) = response.interval_sec {
							interval = config::clamp_interval(seconds);
						}
						if let Some(seconds) = response.heartbeat_sec {
							heartbeat = config::clamp_heartbeat(seconds);
						}
						registered = true;
						remember_token(&server_url, &current.token);
						println!(
							"[agent] registrado interval_sec={} heartbeat_sec={}",
							interval.as_secs(),
							heartbeat.as_secs()
						);
					}
					Err(HttpFailure::Unauthorized) => {
						eprintln!("[agent] sesion rechazada; se volvera a iniciar");
						reset_session = true;
						had_error = true;
					}
					Err(error) => {
						remember_token(&server_url, &current.token);
						reporter.report(
							current,
							"error",
							format!("fallo al registrar: {}", error.message()),
						);
						had_error = true;
					}
				}
			}

			if registered && !reset_session {
				if Instant::now() >= next_snapshot {
					let snapshot = collector.collect();
					for error in collector.take_errors() {
						reporter.report(current, "warn", error);
						had_error = true;
					}
					if let Some(error) = snapshot.error.as_deref() {
						reporter.report(current, "error", format!("fallo al recoger metricas: {error}"));
						had_error = true;
					}

					let snapshot_result = send_snapshot(&agent, &server_url, current, &snapshot);
					remember_token(&server_url, &current.token);
					match snapshot_result {
						Ok(response) => {
							if let Some(seconds) = response.interval_sec {
								let next = config::clamp_interval(seconds);
								if next != interval {
									println!(
										"[agent] intervalo actualizado interval_sec={}",
										next.as_secs()
									);
									interval = next;
								}
							}
							if let Some(seconds) = response.heartbeat_sec {
								let next = config::clamp_heartbeat(seconds);
								if next != heartbeat {
									println!(
										"[agent] latido actualizado heartbeat_sec={}",
										next.as_secs()
									);
									heartbeat = next;
								}
							}
						}
						Err(SnapshotError::Unauthorized) => {
							eprintln!("[agent] sesion rechazada; se volvera a iniciar");
							reset_session = true;
							had_error = true;
						}
						Err(SnapshotError::Other(error)) => {
							reporter.report(current, "error", format!("fallo al enviar snapshot: {error}"));
							had_error = true;
						}
					}

					next_snapshot = Instant::now() + interval;
				} else {
					match send_heartbeat(&agent, &server_url, current) {
						Ok(response) => {
							if let Some(seconds) = response.interval_sec {
								let next = config::clamp_interval(seconds);
								if next != interval {
									println!(
										"[agent] intervalo actualizado interval_sec={}",
										next.as_secs()
									);
									let cap = Instant::now() + next;
									if next_snapshot > cap {
										next_snapshot = cap;
									}
									interval = next;
								}
							}
							if let Some(seconds) = response.heartbeat_sec {
								let next = config::clamp_heartbeat(seconds);
								if next != heartbeat {
									println!(
										"[agent] latido actualizado heartbeat_sec={}",
										next.as_secs()
									);
									heartbeat = next;
								}
							}
						}
						Err(SnapshotError::Unauthorized) => {
							eprintln!("[agent] sesion rechazada; se volvera a iniciar");
							reset_session = true;
							had_error = true;
						}
						Err(SnapshotError::Other(error)) => {
							reporter.report(current, "error", format!("fallo al enviar latido: {error}"));
							had_error = true;
						}
					}
					// El token rota en cada latido: el aviso de apagado debe usar
					// el ultimo, no el del ultimo snapshot.
					remember_token(&server_url, &current.token);
				}
			}
		}

		if reset_session {
			session = None;
			registered = false;
			forget_token();
		}

		if !had_error {
			reporter.reset();
		}

		// Despierta con la cadencia mas corta: si toca snapshot se envia, y si
		// no, un latido. Asi el agente sigue vivo sin esperar `interval`.
		// Actualizacion descargada: se sustituye el binario y se relanza. El
		// aviso de caida se omite, el relevo dura menos que un latido.
		if let Some((version, staged)) = updater::take_staged() {
			let exe = updater::exe_path();
			match updater::install(&exe, &staged, &version) {
				Ok(()) => {
					eprintln!("[agent] actualizado a {version}; relanzando");
					forget_token();
					match setup::spawn_agent(&exe, &server_url, &api_user, &api_pass, &name) {
						Ok(_) => {
							restarting = true;
							break;
						}
						Err(error) => {
							eprintln!("[agent] no se pudo relanzar {version}: {error}");
						}
					}
				}
				Err(error) => {
					let _ = std::fs::remove_file(&staged);
					let message = format!("no se pudo instalar la actualizacion {version}: {error}");
					eprintln!("[agent] {message}");
					if let Some(current) = session.as_mut() {
						reporter.report(current, "warn", message);
					}
				}
			}
		}

		let wait = heartbeat.min(interval);
		if stop.wait(wait) {
			break;
		}
	}

	if restarting {
		eprintln!("[agent] relevo al proceso actualizado");
		return Ok(());
	}

	// Parada pedida por el lanzador: el mismo aviso que Ctrl+C o el apagado.
	eprintln!("[agent] detenido por peticion");
	send_offline_snapshot();

	Ok(())
}

fn main() {
	let args = Args::parse();

	if args.stop {
		if let Err(error) = setup::stop() {
			eprintln!("{error}");
			std::process::exit(1);
		}
		return;
	}

	if args.status {
		if let Err(error) = setup::status() {
			eprintln!("{error}");
			std::process::exit(1);
		}
		return;
	}

	if args.agent {
		if let Err(error) = run_agent(&args) {
			eprintln!("[agent] error fatal: {error}");
			std::process::exit(1);
		}
		return;
	}

	if let Err(error) = setup::run(args) {
		eprintln!("{error}");
		std::process::exit(1);
	}
}
