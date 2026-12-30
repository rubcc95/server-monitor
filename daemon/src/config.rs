//! Resolucion de la configuracion del agente.
//!
//! La configuracion nunca se guarda en disco: el lanzador pregunta lo que
//! falte y se lo pasa al agente por argumentos. La contrasena viaja por la
//! variable de entorno `PLESK_AGENT_PASSWORD` para no aparecer en el listado
//! de procesos.

use std::{env, time::Duration};

pub const MIN_INTERVAL_SEC: u64 = 36;
pub const DEFAULT_INTERVAL_SEC: u64 = 300;
pub const MIN_HEARTBEAT_SEC: u64 = 5;
pub const DEFAULT_HEARTBEAT_SEC: u64 = 15;

pub fn env_value(name: &str) -> Option<String> {
	env::var(name)
		.ok()
		.map(|value| value.trim().to_string())
		.filter(|value| !value.is_empty())
}

/// Valida y normaliza la URL del servidor: exige esquema http/https y quita
/// las barras finales.
pub fn normalize_url(raw: &str) -> Result<String, String> {
	let url = raw.trim().trim_end_matches('/').to_string();
	let host = url
		.strip_prefix("https://")
		.or_else(|| url.strip_prefix("http://"))
		.ok_or_else(|| "la URL debe empezar por http:// o https://".to_string())?;

	if host.is_empty() || host.contains(char::is_whitespace) {
		return Err("la URL no tiene un servidor valido".to_string());
	}

	Ok(url)
}

/// Nombre del equipo, que es el nombre por defecto del agente.
#[cfg(windows)]
pub fn default_name() -> String {
	env_value("COMPUTERNAME").unwrap_or_else(|| "unknown".to_string())
}

#[cfg(target_os = "linux")]
pub fn default_name() -> String {
	if let Some(name) = env_value("HOSTNAME") {
		return name;
	}

	std::fs::read_to_string("/proc/sys/kernel/hostname")
		.ok()
		.map(|name| name.trim().to_string())
		.filter(|name| !name.is_empty())
		.unwrap_or_else(|| "unknown".to_string())
}

pub fn resolve_name(explicit: Option<&str>) -> String {
	explicit
		.map(str::trim)
		.filter(|value| !value.is_empty())
		.map(str::to_string)
		.unwrap_or_else(default_name)
}

pub fn clamp_interval(seconds: u64) -> Duration {
	Duration::from_secs(seconds.max(MIN_INTERVAL_SEC))
}

pub fn clamp_heartbeat(seconds: u64) -> Duration {
	Duration::from_secs(seconds.max(MIN_HEARTBEAT_SEC))
}
