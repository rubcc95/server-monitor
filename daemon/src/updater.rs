//! Auto-actualizacion del agente.
//!
//! Un hilo consulta las releases de GitHub y, si hay una version mas nueva con
//! binario para esta plataforma, la descarga a `<exe>.new`. El bucle del agente
//! llama a `take_staged` en cada ciclo: si hay algo, `install` sustituye el
//! ejecutable y el agente se relanza con `setup::spawn_agent`. El proceso nuevo
//! espera el cerrojo de instancia a que el anterior termine.

use std::{
	fs,
	io::{Read, Write},
	path::{Path, PathBuf},
	process::{Command, Stdio},
	sync::{Mutex, OnceLock},
	thread,
	time::Duration,
};

use serde::Deserialize;
use sha2::{Digest, Sha256};

// Lista de releases (no solo `latest`): la ultima release no siempre trae el
// binario del daemon, porque daemon.yml solo compila si cambia daemon/.
const RELEASES_URL: &str =
	"https://api.github.com/repos/rubcc95/server-monitor/releases?per_page=30";
const USER_AGENT: &str = "server-monitor-daemon-updater";
const FIRST_CHECK: Duration = Duration::from_secs(60);
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const API_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);

type Res<T> = Result<T, Box<dyn std::error::Error>>;

/// Ruta del ejecutable al arrancar. Tras el cambio de nombre, `current_exe`
/// no sirve en todos los sistemas, por eso se guarda aqui.
static EXE: OnceLock<PathBuf> = OnceLock::new();

/// Version descargada (sin `v`) y ruta del binario listo para instalar.
static STAGED: Mutex<Option<(String, PathBuf)>> = Mutex::new(None);

#[derive(Deserialize)]
struct Release {
	tag_name: String,
	#[serde(default)]
	draft: bool,
	#[serde(default)]
	prerelease: bool,
	assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
	name: String,
	browser_download_url: String,
	size: u64,
	digest: Option<String>,
}

/// Nombre del asset de la release para esta plataforma (ver daemon.yml).
fn asset_name() -> Option<&'static str> {
	match (std::env::consts::OS, std::env::consts::ARCH) {
		("windows", "x86_64") => Some("server-monitor-daemon-windows-x64.exe"),
		("linux", "x86_64") => Some("server-monitor-daemon-linux-x64"),
		_ => None,
	}
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
	let mut name = path.as_os_str().to_owned();
	name.push(suffix);
	PathBuf::from(name)
}

/// "v1.2.3" / "1.2.3-beta" -> (1, 2, 3). Ignora prerelease y build.
fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
	let core = v.trim().trim_start_matches('v');
	let core = core.split(['-', '+']).next()?;
	let mut parts = core.split('.');
	let mut next = || -> Option<u64> {
		match parts.next() {
			Some(p) => p.parse().ok(),
			None => Some(0),
		}
	};
	Some((next()?, next()?, next()?))
}

/// Ruta del ejecutable del agente en ejecucion.
pub fn exe_path() -> PathBuf {
	EXE.get().cloned().unwrap_or_default()
}

/// Guarda la ruta del ejecutable, limpia restos de la actualizacion anterior
/// y, si `enabled`, arranca el hilo que busca actualizaciones.
///
/// Llamar despues de tomar el cerrojo de instancia: entonces el proceso
/// anterior ya ha terminado y sus `.old` ya no estan en uso.
pub fn start(enabled: bool) {
	let Ok(exe) = std::env::current_exe() else {
		return;
	};
	let _ = EXE.set(exe.clone());

	let _ = fs::remove_file(with_suffix(&exe, ".old"));
	let _ = fs::remove_file(with_suffix(&exe, ".new"));

	if !enabled {
		return;
	}

	thread::spawn(move || {
		thread::sleep(FIRST_CHECK);
		loop {
			if let Err(error) = check() {
				eprintln!("[agent] actualizacion: {error}");
			}
			thread::sleep(CHECK_INTERVAL);
		}
	});
}

/// Devuelve la actualizacion descargada, si la hay, y la saca del estado.
pub fn take_staged() -> Option<(String, PathBuf)> {
	STAGED.lock().ok()?.take()
}

fn check() -> Res<()> {
	let Some(asset_name) = asset_name() else {
		return Ok(());
	};

	let agent = ureq::AgentBuilder::new().timeout(API_TIMEOUT).build();
	let releases: Vec<Release> = agent
		.get(RELEASES_URL)
		.set("User-Agent", USER_AGENT)
		.set("Accept", "application/vnd.github+json")
		.call()?
		.into_json()?;

	let local = parse_version(env!("CARGO_PKG_VERSION")).ok_or("version local no valida")?;
	// No descargar de nuevo lo que ya esta preparado.
	let staged_version =
		STAGED.lock().ok().and_then(|staged| staged.as_ref().and_then(|(v, _)| parse_version(v)));
	let floor = staged_version.unwrap_or(local).max(local);

	// La version mas alta publicada (no borrador ni prerelease) que traiga
	// binario para esta plataforma.
	let best = releases
		.iter()
		.filter(|r| !r.draft && !r.prerelease)
		.filter_map(|r| {
			let version = parse_version(&r.tag_name)?;
			let asset = r.assets.iter().find(|a| a.name == asset_name)?;
			Some((version, r, asset))
		})
		.max_by_key(|(version, _, _)| *version);

	let Some((remote, release, asset)) = best else {
		return Ok(());
	};
	if remote <= floor {
		return Ok(());
	}

	let version = release.tag_name.trim_start_matches('v').to_string();
	let target = with_suffix(&exe_path(), ".new");
	eprintln!("[agent] actualizacion {version} disponible; descargando");

	if let Err(error) = download(asset, &target) {
		let _ = fs::remove_file(&target);
		return Err(error);
	}

	if let Ok(mut staged) = STAGED.lock() {
		*staged = Some((version.clone(), target));
	}
	eprintln!("[agent] actualizacion {version} lista; se aplicara en el siguiente ciclo");
	Ok(())
}

fn download(asset: &Asset, target: &Path) -> Res<()> {
	let agent = ureq::AgentBuilder::new().timeout(DOWNLOAD_TIMEOUT).build();
	let response = agent
		.get(&asset.browser_download_url)
		.set("User-Agent", USER_AGENT)
		.call()?;

	let mut reader = response.into_reader();
	let mut file = fs::File::create(target)?;
	let mut hasher = Sha256::new();
	let mut size = 0u64;
	let mut buffer = [0u8; 64 * 1024];
	loop {
		let read = reader.read(&mut buffer)?;
		if read == 0 {
			break;
		}
		hasher.update(&buffer[..read]);
		file.write_all(&buffer[..read])?;
		size += read as u64;
	}
	file.sync_all()?;
	drop(file);

	if size != asset.size {
		return Err(format!("tamano incorrecto: {size} != {}", asset.size).into());
	}
	if let Some(expected) = asset.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")) {
		let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
		if !actual.eq_ignore_ascii_case(expected) {
			return Err("sha256 no coincide".into());
		}
	}

	#[cfg(unix)]
	{
		use std::os::unix::fs::PermissionsExt;
		fs::set_permissions(target, fs::Permissions::from_mode(0o755))?;
	}
	Ok(())
}

/// Comprueba que el binario descargado arranca y dice la version esperada.
/// Evita sustituir el agente por un binario roto antes de tocar nada.
fn validate(staged: &Path, version: &str) -> Res<()> {
	let mut command = Command::new(staged);
	command.arg("--version").stdin(Stdio::null()).stderr(Stdio::null());

	#[cfg(windows)]
	{
		use std::os::windows::process::CommandExt;
		const CREATE_NO_WINDOW: u32 = 0x0800_0000;
		command.creation_flags(CREATE_NO_WINDOW);
	}

	let output = command.output()?;
	let text = String::from_utf8_lossy(&output.stdout);
	if output.status.success() && text.split_whitespace().any(|word| word == version) {
		Ok(())
	} else {
		Err(format!("el binario descargado no responde como {version}").into())
	}
}

/// Sustituye el ejecutable `exe` por el binario `staged` descargado.
pub fn install(exe: &Path, staged: &Path, version: &str) -> Res<()> {
	validate(staged, version)?;
	replace(exe, staged)?;
	Ok(())
}

fn replace(exe: &Path, staged: &Path) -> Res<()> {
	// En Windows no se puede sobrescribir un .exe en ejecucion, pero si
	// renombrarlo. El `.old` se borra en el siguiente arranque.
	#[cfg(windows)]
	{
		let old = with_suffix(exe, ".old");
		let _ = fs::remove_file(&old);
		fs::rename(exe, &old)?;
		if let Err(error) = fs::rename(staged, exe) {
			let _ = fs::rename(&old, exe);
			return Err(error.into());
		}
	}

	// En Unix el rename sobre el binario en ejecucion es atomico.
	#[cfg(not(windows))]
	fs::rename(staged, exe)?;

	Ok(())
}
