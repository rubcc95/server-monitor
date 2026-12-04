//! Dialogo de configuracion y lanzamiento del agente en segundo plano.
//!
//! Este es el comportamiento por defecto del ejecutable. Pregunta por consola
//! los datos que no vengan por argumentos, comprueba las credenciales contra el
//! servidor y lanza el mismo binario con `--agent` en un proceso sin ventana,
//! de forma que cerrar esta consola no detiene al agente.

use std::{
	fs::{self, OpenOptions},
	io::{self, IsTerminal, Write},
	path::PathBuf,
	process::{Command, Stdio},
	time::Duration,
};

use dialoguer::{Confirm, Input, Password};

use crate::{config, instance, ipc, login, Args, HttpFailure};

/// Tiempo maximo para validar las credenciales antes de lanzar el agente.
const LOGIN_TIMEOUT: Duration = Duration::from_secs(10);

pub fn run(args: Args) -> Result<(), String> {
	if instance::is_running() {
		return stop_running_agent();
	}

	println!("Server Monitor Daemon");
	println!();

	let server_url = resolve_url(args.server_url)?;
	let user = resolve_user(args.user)?;
	let password = resolve_password(&server_url, &user, args.password)?;
	let name = resolve_name(args.name)?;

	let (pid, log_path) = spawn_agent(&server_url, &user, &password, &name)?;

	println!();
	println!("Agente listo: {name}");
	println!("  servidor: {server_url}");
	println!("  proceso:  {pid}");
	if let Some(path) = log_path {
		println!("  log:      {}", path.display());
	}
	println!();
	println!("Ya puedes cerrar esta ventana: el agente seguira ejecutandose en segundo plano.");
	print!("Pulsa Enter para cerrar... ");
	let _ = io::stdout().flush();
	let mut line = String::new();
	let _ = io::stdin().read_line(&mut line);

	Ok(())
}

/// Ya hay un agente en marcha: se ofrece pararlo con el mismo cierre ordenado
/// que usa el propio agente.
fn stop_running_agent() -> Result<(), String> {
	println!("El agente ya se esta ejecutando en este equipo.");

	if !io::stdin().is_terminal() {
		return Err("usa --stop para pararlo".to_string());
	}

	let answer: String = Input::new()
		.with_prompt("¿Pararlo? [s/N]")
		.default("n".to_string())
		.interact_text()
		.map_err(|error| format!("entrada cancelada: {error}"))?;

	let answer = answer.trim().to_lowercase();
	if !matches!(answer.as_str(), "s" | "si" | "sí") {
		println!("No se ha parado el agente.");
		return Ok(());
	}

	stop()
}

/// Para el agente desde otro proceso y espera a que termine.
pub fn stop() -> Result<(), String> {
	if !instance::is_running() {
		println!("No hay ningun agente en ejecucion.");
		return Ok(());
	}

	println!("Parando el agente...");

	if !ipc::request_stop()? {
		println!("No hay ningun agente en ejecucion.");
		return Ok(());
	}

	if ipc::wait_stopped(ipc::STOP_TIMEOUT) {
		println!("Agente detenido.");
		Ok(())
	} else {
		Err(format!(
			"el agente no ha terminado en {} s; revisa el log o finalizalo a mano",
			ipc::STOP_TIMEOUT.as_secs()
		))
	}
}

pub fn status() -> Result<(), String> {
	if instance::is_running() {
		println!("Agente en ejecucion.");
	} else {
		println!("No hay ningun agente en ejecucion.");
	}

	Ok(())
}

fn require_console() -> Result<(), String> {
	if io::stdin().is_terminal() {
		return Ok(());
	}
	Err(
		"no hay consola interactiva; pasa --server-url, --user y --password por argumentos"
			.to_string(),
	)
}

fn resolve_url(value: Option<String>) -> Result<String, String> {
	if let Some(value) = value {
		return config::normalize_url(&value);
	}

	require_console()?;

	let url: String = Input::new()
		.with_prompt("URL del servidor")
		.validate_with(|input: &String| config::normalize_url(input).map(|_| ()))
		.interact_text()
		.map_err(|error| format!("entrada cancelada: {error}"))?;

	config::normalize_url(&url)
}

fn resolve_user(value: Option<String>) -> Result<String, String> {
	if let Some(value) = value {
		let value = value.trim().to_string();
		if value.is_empty() {
			return Err("el usuario no puede estar vacio".to_string());
		}
		return Ok(value);
	}

	require_console()?;

	let user: String = Input::new()
		.with_prompt("Usuario")
		.validate_with(|input: &String| {
			if input.trim().is_empty() {
				Err("el usuario no puede estar vacio".to_string())
			} else {
				Ok(())
			}
		})
		.interact_text()
		.map_err(|error| format!("entrada cancelada: {error}"))?;

	Ok(user.trim().to_string())
}

/// Valida las credenciales antes de lanzar nada: si el servidor las rechaza o
/// no responde, se resuelve aqui y no con un agente reintentando en segundo
/// plano.
fn resolve_password(
	server_url: &str,
	user: &str,
	provided: Option<String>,
) -> Result<String, String> {
	let http = ureq::AgentBuilder::new().timeout(LOGIN_TIMEOUT).build();
	let mut password = provided;

	loop {
		let candidate = match password.take() {
			Some(candidate) => candidate,
			None => {
				require_console()?;
				Password::new()
					.with_prompt(format!("Contrasena de {user}"))
					.allow_empty_password(false)
					.interact()
					.map_err(|error| format!("entrada cancelada: {error}"))?
			}
		};

		match login(&http, server_url, user, &candidate) {
			Ok(_) => {
				println!("Conexion correcta con {server_url}.");
				return Ok(candidate);
			}
			Err(HttpFailure::Unauthorized) => {
				eprintln!("Usuario o contrasena incorrectos.");
				password = None;
			}
			Err(HttpFailure::Other(message)) => {
				eprintln!("No se pudo conectar con el servidor: {message}");
				require_console()?;
				let retry = Confirm::new()
					.with_prompt("Reintentar")
					.default(true)
					.interact()
					.map_err(|error| format!("entrada cancelada: {error}"))?;
				if !retry {
					return Err("configuracion cancelada".to_string());
				}
			}
		}
	}
}

fn resolve_name(value: Option<String>) -> Result<String, String> {
	if let Some(value) = value {
		return Ok(config::resolve_name(Some(&value)));
	}

	require_console()?;

	let name: String = Input::new()
		.with_prompt("Nombre del agente")
		.default(config::default_name())
		.validate_with(|input: &String| {
			if input.trim().is_empty() {
				Err("el nombre no puede estar vacio".to_string())
			} else {
				Ok(())
			}
		})
		.interact_text()
		.map_err(|error| format!("entrada cancelada: {error}"))?;

	Ok(config::resolve_name(Some(&name)))
}

/// Abre el log del agente en segundo plano. Si no se puede crear, el hijo se
/// queda sin salida en vez de heredar la consola del lanzador (que va a
/// desaparecer).
fn log_stdio() -> (Stdio, Stdio, Option<PathBuf>) {
	if let Some(path) = log_path() {
		if let Some(parent) = path.parent() {
			let _ = fs::create_dir_all(parent);
		}

		if let Ok(file) = OpenOptions::new().create(true).append(true).open(&path) {
			if let Ok(errors) = file.try_clone() {
				return (Stdio::from(file), Stdio::from(errors), Some(path));
			}
		}
	}

	(Stdio::null(), Stdio::null(), None)
}

#[cfg(windows)]
fn log_path() -> Option<PathBuf> {
	let base = std::env::var_os("LOCALAPPDATA")
		.map(PathBuf::from)
		.or_else(|| std::env::var_os("TEMP").map(PathBuf::from))?;

	Some(base.join("PleskAgent").join("agent.log"))
}

/// `$XDG_STATE_HOME`, luego `~/.local/state` y, como ultimo recurso, el
/// directorio de estado de la sesion.
#[cfg(target_os = "linux")]
fn log_path() -> Option<PathBuf> {
	if let Some(dir) = std::env::var_os("XDG_STATE_HOME").filter(|value| !value.is_empty()) {
		return Some(PathBuf::from(dir).join("plesk-agent").join("agent.log"));
	}

	if let Some(home) = std::env::var_os("HOME").filter(|value| !value.is_empty()) {
		return Some(
			PathBuf::from(home)
				.join(".local")
				.join("state")
				.join("plesk-agent")
				.join("agent.log"),
		);
	}

	Some(instance::state_dir().join("agent.log"))
}

/// Relanza el propio ejecutable en modo agente, sin consola y sin heredar la
/// de este proceso.
///
/// Se intenta primero con `CREATE_BREAKAWAY_FROM_JOB` para sobrevivir a
/// terminales que matan el arbol de procesos al cerrar la pestana; si el job
/// del terminal no lo permite, se relanza sin esa opcion.
#[cfg(windows)]
fn spawn_agent(
	server_url: &str,
	user: &str,
	password: &str,
	name: &str,
) -> Result<(u32, Option<PathBuf>), String> {
	use std::os::windows::process::CommandExt;
	use windows_sys::Win32::System::Threading::{
		CREATE_BREAKAWAY_FROM_JOB, CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW,
	};

	const BASE_FLAGS: u32 = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;

	let exe = std::env::current_exe()
		.map_err(|error| format!("no se pudo localizar el ejecutable: {error}"))?;

	let attempt = |flags: u32| -> std::io::Result<(std::process::Child, Option<PathBuf>)> {
		let (stdout, stderr, log_path) = log_stdio();
		let child = Command::new(&exe)
			.arg("--agent")
			.arg("--server-url")
			.arg(server_url)
			.arg("--user")
			.arg(user)
			.arg("--name")
			.arg(name)
			// La contrasena no va por argumentos para no dejarla visible en el
			// listado de procesos.
			.env("PLESK_AGENT_PASSWORD", password)
			.stdin(Stdio::null())
			.stdout(stdout)
			.stderr(stderr)
			.creation_flags(flags)
			.spawn()?;

		Ok((child, log_path))
	};

	let (child, log_path) = attempt(BASE_FLAGS | CREATE_BREAKAWAY_FROM_JOB)
		.or_else(|_| attempt(BASE_FLAGS))
		.map_err(|error| format!("no se pudo iniciar el agente: {error}"))?;

	Ok((child.id(), log_path))
}

/// En Linux el hijo se coloca en su propio grupo de procesos para que el
/// cierre de la terminal donde corre el lanzador no le envie `SIGHUP`.
#[cfg(target_os = "linux")]
fn spawn_agent(
	server_url: &str,
	user: &str,
	password: &str,
	name: &str,
) -> Result<(u32, Option<PathBuf>), String> {
	use std::os::unix::process::CommandExt;

	let exe = std::env::current_exe()
		.map_err(|error| format!("no se pudo localizar el ejecutable: {error}"))?;

	let (stdout, stderr, log_path) = log_stdio();
	let child = Command::new(&exe)
		.arg("--agent")
		.arg("--server-url")
		.arg(server_url)
		.arg("--user")
		.arg(user)
		.arg("--name")
		.arg(name)
		// La contrasena no va por argumentos para no dejarla visible en el
		// listado de procesos.
		.env("PLESK_AGENT_PASSWORD", password)
		.stdin(Stdio::null())
		.stdout(stdout)
		.stderr(stderr)
		.process_group(0)
		.spawn()
		.map_err(|error| format!("no se pudo iniciar el agente: {error}"))?;

	Ok((child.id(), log_path))
}
