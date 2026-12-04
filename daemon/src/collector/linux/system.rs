//! Datos globales del sistema: uptime y load average.

use std::fs;

pub fn uptime_sec() -> u64 {
	fs::read_to_string("/proc/uptime")
		.ok()
		.and_then(|text| {
			text.split_whitespace()
				.next()
				.and_then(|value| value.parse::<f64>().ok())
		})
		.unwrap_or(0.0) as u64
}

/// `load1` y `load5` reales de `/proc/loadavg`.
pub fn load() -> Option<(f64, f64)> {
	let text = fs::read_to_string("/proc/loadavg").ok()?;
	let mut values = text.split_whitespace();
	let load1 = values.next()?.parse::<f64>().ok()?;
	let load5 = values.next()?.parse::<f64>().ok()?;
	Some((load1, load5))
}
