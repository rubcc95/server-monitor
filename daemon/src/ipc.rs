//! Canal de parada del agente.
//!
//! Matar el proceso (Administrador de tareas, `kill -9`) no ejecuta ningun
//! aviso, asi que el agente necesita una via propia para cerrarse ordenadamente
//! y enviar el ultimo snapshot `reachable: false`.
//!
//! - Windows: evento con nombre; lo crea el agente y lo senala el lanzador.
//! - Linux: el agente escribe su PID y atiende `SIGTERM`; `--stop` envia esa
//!   senal, que solo marca un flag (async-signal-safe) y el bucle principal
//!   hace el cierre ordenado en su siguiente comprobacion.

#[cfg(windows)]
mod imp {
	use std::{
		io,
		time::{Duration, Instant},
	};

	use windows_sys::Win32::{
		Foundation::{CloseHandle, GetLastError, ERROR_FILE_NOT_FOUND, WAIT_OBJECT_0, WAIT_TIMEOUT},
		System::Threading::{
			CreateEventW, EVENT_MODIFY_STATE, OpenEventW, SetEvent, WaitForSingleObject,
		},
	};

	use crate::instance;

	const STOP_EVENT: &str = "Local\\PleskWindowsAgentStop";

	/// Tiempo maximo que espera el lanzador a que el agente termine.
	pub const STOP_TIMEOUT: Duration = Duration::from_secs(20);

	/// Cada cuanto se comprueba si el agente ya ha terminado.
	const POLL_INTERVAL: Duration = Duration::from_millis(200);

	/// Trozo maximo de espera del agente, para atender la parada con rapidez
	/// aunque el intervalo entre snapshots sea largo.
	const WAIT_SLICE: Duration = Duration::from_millis(500);

	fn wide(value: &str) -> Vec<u16> {
		value.encode_utf16().chain(std::iter::once(0)).collect()
	}

	/// Evento de parada que el agente mantiene abierto mientras vive.
	pub struct StopEvent {
		handle: usize,
	}

	impl StopEvent {
		pub fn create() -> Result<Self, String> {
			let name = wide(STOP_EVENT);

			unsafe {
				let handle = CreateEventW(std::ptr::null(), 0, 0, name.as_ptr());
				if handle.is_null() {
					return Err(format!(
						"no se pudo crear el evento de parada: {}",
						io::Error::last_os_error()
					));
				}

				Ok(Self {
					handle: handle as usize,
				})
			}
		}

		/// Espera hasta `limit` y dice si se ha pedido la parada.
		pub fn wait(&self, limit: Duration) -> bool {
			let deadline = Instant::now() + limit;

			loop {
				let remaining = deadline.saturating_duration_since(Instant::now());
				if remaining.is_zero() {
					return false;
				}

				let timeout = remaining.min(WAIT_SLICE).as_millis() as u32;

				match unsafe { WaitForSingleObject(self.handle as *mut _, timeout) } {
					WAIT_OBJECT_0 => return true,
					WAIT_TIMEOUT => {}
					// Sin senal valida, el agente sigue su ciclo normal.
					_ => return false,
				}
			}
		}
	}

	/// Pide al agente que se pare. Devuelve `false` si no habia ninguno.
	pub fn request_stop() -> Result<bool, String> {
		let name = wide(STOP_EVENT);

		unsafe {
			let handle = OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr());
			if handle.is_null() {
				let error = GetLastError();
				if error == ERROR_FILE_NOT_FOUND {
					return Ok(false);
				}
				return Err(format!(
					"no se pudo abrir el canal de parada: {}",
					io::Error::from_raw_os_error(error as i32)
				));
			}

			let signaled = SetEvent(handle);
			CloseHandle(handle);

			if signaled == 0 {
				return Err(format!(
					"no se pudo senalar la parada: {}",
					io::Error::last_os_error()
				));
			}
		}

		Ok(true)
	}

	/// Espera a que el agente libere el mutex de instancia, es decir, a que su
	/// proceso haya terminado.
	pub fn wait_stopped(timeout: Duration) -> bool {
		let deadline = Instant::now() + timeout;

		loop {
			if !instance::is_running() {
				return true;
			}

			if Instant::now() >= deadline {
				return false;
			}

			std::thread::sleep(POLL_INTERVAL);
		}
	}
}

#[cfg(target_os = "linux")]
mod imp {
	use std::{
		fs,
		sync::atomic::{AtomicBool, Ordering},
		time::{Duration, Instant},
	};

	use crate::instance;

	/// Tiempo maximo que espera el lanzador a que el agente termine.
	pub const STOP_TIMEOUT: Duration = Duration::from_secs(20);

	/// Cada cuanto se comprueba si el agente ya ha terminado.
	const POLL_INTERVAL: Duration = Duration::from_millis(200);

	/// Trozo maximo de espera del agente, para atender la parada con rapidez
	/// aunque el intervalo entre snapshots sea largo.
	const WAIT_SLICE: Duration = Duration::from_millis(500);

	/// Lo unico que hace el handler de senal: marcar la parada.
	static STOP_REQUESTED: AtomicBool = AtomicBool::new(false);

	extern "C" fn on_signal(_signal: libc::c_int) {
		STOP_REQUESTED.store(true, Ordering::SeqCst);
	}

	/// Registra `SIGTERM`, `SIGINT`, `SIGHUP` y `SIGQUIT`.
	pub fn install_handlers() {
		let function: extern "C" fn(libc::c_int) = on_signal;
		let handler = function as usize;
		unsafe {
			libc::signal(libc::SIGTERM, handler);
			libc::signal(libc::SIGINT, handler);
			libc::signal(libc::SIGHUP, handler);
			libc::signal(libc::SIGQUIT, handler);
		}
	}

	/// Fichero con el PID del agente. Se crea al arrancar y se borra al salir.
	pub struct StopEvent {
		pid_path: std::path::PathBuf,
	}

	impl StopEvent {
		pub fn create() -> Result<Self, String> {
			let pid_path = instance::pid_path();
			fs::write(&pid_path, std::process::id().to_string()).map_err(|error| {
				format!(
					"no se pudo escribir el fichero de PID {}: {error}",
					pid_path.display()
				)
			})?;

			Ok(Self { pid_path })
		}

		/// Espera hasta `limit` y dice si se ha pedido la parada.
		pub fn wait(&self, limit: Duration) -> bool {
			let deadline = Instant::now() + limit;

			loop {
				if STOP_REQUESTED.load(Ordering::SeqCst) {
					return true;
				}

				let remaining = deadline.saturating_duration_since(Instant::now());
				if remaining.is_zero() {
					return false;
				}

				std::thread::sleep(remaining.min(WAIT_SLICE));
			}
		}
	}

	impl Drop for StopEvent {
		fn drop(&mut self) {
			let _ = fs::remove_file(&self.pid_path);
		}
	}

	/// Pide al agente que se pare. Devuelve `false` si no habia ninguno.
	pub fn request_stop() -> Result<bool, String> {
		if !instance::is_running() {
			return Ok(false);
		}

		let pid_path = instance::pid_path();
		let pid = match fs::read_to_string(&pid_path) {
			Ok(text) => text
				.trim()
				.parse::<i32>()
				.map_err(|error| format!("PID invalido en {}: {error}", pid_path.display()))?,
			Err(_) => return Ok(false),
		};

		if unsafe { libc::kill(pid, libc::SIGTERM) } == 0 {
			return Ok(true);
		}

		let error = std::io::Error::last_os_error();
		if error.raw_os_error() == Some(libc::ESRCH) {
			return Ok(false);
		}
		Err(format!("no se pudo senalar la parada: {error}"))
	}

	/// Espera a que el agente libere el cerrojo de instancia, es decir, a que su
	/// proceso haya terminado.
	pub fn wait_stopped(timeout: Duration) -> bool {
		let deadline = Instant::now() + timeout;

		loop {
			if !instance::is_running() {
				return true;
			}

			if Instant::now() >= deadline {
				return false;
			}

			std::thread::sleep(POLL_INTERVAL);
		}
	}
}

pub use imp::{request_stop, wait_stopped, StopEvent, STOP_TIMEOUT};

#[cfg(target_os = "linux")]
pub use imp::install_handlers;
