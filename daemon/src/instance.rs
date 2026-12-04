//! Cerrojo de instancia unica.
//!
//! El agente se lanza en segundo plano y sobrevive al cierre de la ventana del
//! lanzador, asi que hay que impedir que una segunda ejecucion arranque otro
//! agente enviando los mismos snapshots.
//!
//! - Windows: mutex con nombre del namespace `Local` (la sesion del usuario).
//! - Linux: `flock` sobre un fichero de la sesion, que el kernel libera solo
//!   cuando muere el proceso.

#[cfg(windows)]
mod imp {
	use windows_sys::Win32::{
		Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS},
		System::Threading::CreateMutexW,
	};

	const MUTEX_NAME: &str = "Local\\PleskWindowsAgent";

	fn wide(value: &str) -> Vec<u16> {
		value.encode_utf16().chain(std::iter::once(0)).collect()
	}

	/// Crea el mutex y devuelve su handle y si ya existia.
	fn create_mutex() -> Result<(usize, bool), String> {
		let name = wide(MUTEX_NAME);

		unsafe {
			let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
			if handle.is_null() {
				return Err(format!(
					"no se pudo crear el mutex de instancia: {}",
					std::io::Error::last_os_error()
				));
			}

			Ok((handle as usize, GetLastError() == ERROR_ALREADY_EXISTS))
		}
	}

	/// Comprueba si otro agente esta en marcha sin quedarse con el mutex.
	pub fn is_running() -> bool {
		match create_mutex() {
			Ok((handle, exists)) => {
				unsafe {
					CloseHandle(handle as *mut _);
				}
				exists
			}
			// Si el mutex no se puede crear, no bloqueamos al agente.
			Err(_) => false,
		}
	}

	/// Toma el mutex para toda la vida del proceso.
	pub fn acquire() -> Result<(), String> {
		let (handle, exists) = create_mutex()?;

		if exists {
			unsafe {
				CloseHandle(handle as *mut _);
			}
			return Err("ya hay un agente en ejecucion en este equipo".to_string());
		}

		// No se cierra: mientras el proceso viva, el mutex sigue tomado.
		Ok(())
	}
}

#[cfg(target_os = "linux")]
mod imp {
	use std::{
		env, fs,
		fs::{File, OpenOptions},
		os::unix::{
			fs::{DirBuilderExt, PermissionsExt},
			io::AsRawFd,
		},
		path::PathBuf,
		sync::{Mutex, OnceLock},
	};

	/// Fichero retenido mientras vive el agente. No se cierra nunca.
	static HELD: OnceLock<Mutex<Option<File>>> = OnceLock::new();

	/// Directorio de estado de la sesion: `$XDG_RUNTIME_DIR` o, si no existe,
	/// un directorio privado por UID en el directorio temporal.
	pub fn state_dir() -> PathBuf {
		if let Some(dir) = env::var_os("XDG_RUNTIME_DIR").filter(|value| !value.is_empty()) {
			return PathBuf::from(dir);
		}

		let path = env::temp_dir().join(format!("plesk-agent-{}", unsafe { libc::getuid() }));
		let _ = fs::DirBuilder::new()
			.recursive(true)
			.mode(0o700)
			.create(&path);
		path
	}

	pub fn pid_path() -> PathBuf {
		state_dir().join("plesk-agent.pid")
	}

	fn lock_path() -> PathBuf {
		state_dir().join("plesk-agent.lock")
	}

	fn try_lock(file: &File) -> bool {
		unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) == 0 }
	}

	/// Abre el fichero de cerrojo e intenta tomarlo sin bloquear. El segundo
	/// valor indica si se ha conseguido.
	fn create_lock() -> Result<(File, bool), String> {
		let path = lock_path();
		let file = OpenOptions::new()
			.create(true)
			.read(true)
			.write(true)
			.open(&path)
			.map_err(|error| {
				format!(
					"no se pudo abrir el cerrojo de instancia {}: {error}",
					path.display()
				)
			})?;
		let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));

		let acquired = try_lock(&file);
		Ok((file, acquired))
	}

	/// Comprueba si otro agente esta en marcha sin quedarse con el cerrojo.
	pub fn is_running() -> bool {
		match create_lock() {
			Ok((file, acquired)) => {
				// Al soltar el `File` se libera el cerrojo si lo habiamos tomado.
				drop(file);
				!acquired
			}
			// Si el cerrojo no se puede abrir, no bloqueamos al agente.
			Err(_) => false,
		}
	}

	/// Toma el cerrojo para toda la vida del proceso.
	pub fn acquire() -> Result<(), String> {
		let (file, acquired) = create_lock()?;
		if !acquired {
			return Err("ya hay un agente en ejecucion en este equipo".to_string());
		}

		let slot = HELD.get_or_init(|| Mutex::new(None));
		*slot
			.lock()
			.map_err(|_| "no se pudo retener el cerrojo de instancia".to_string())? = Some(file);
		Ok(())
	}
}

pub use imp::{acquire, is_running};

/// Como `acquire`, pero reintenta hasta `timeout`: tras una actualizacion, el
/// proceso nuevo arranca mientras el anterior aun no ha terminado.
pub fn acquire_wait(timeout: std::time::Duration) -> Result<(), String> {
	let deadline = std::time::Instant::now() + timeout;
	loop {
		match acquire() {
			Ok(()) => return Ok(()),
			Err(error) => {
				if std::time::Instant::now() >= deadline {
					return Err(error);
				}
			}
		}
		std::thread::sleep(std::time::Duration::from_millis(250));
	}
}

#[cfg(target_os = "linux")]
pub use imp::{pid_path, state_dir};
