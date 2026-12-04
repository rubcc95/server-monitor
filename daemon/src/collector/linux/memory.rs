//! Memoria fisica y swap desde `/proc/meminfo`.

use std::collections::HashMap;

use crate::collector::types::MemorySample;

const KB_PER_MB: u64 = 1024;

fn read_meminfo() -> Result<HashMap<String, u64>, String> {
	let text = std::fs::read_to_string("/proc/meminfo")
		.map_err(|error| format!("no se pudo leer /proc/meminfo: {error}"))?;

	let mut values = HashMap::new();
	for line in text.lines() {
		let Some((key, rest)) = line.split_once(':') else {
			continue;
		};
		let value = rest
			.split_whitespace()
			.next()
			.and_then(|value| value.parse::<u64>().ok())
			.unwrap_or(0);
		values.insert(key.to_string(), value);
	}

	Ok(values)
}

pub fn read_memory() -> Result<MemorySample, String> {
	let info = read_meminfo()?;
	let total_kb = info.get("MemTotal").copied().unwrap_or(0);
	if total_kb == 0 {
		return Err("/proc/meminfo no informa de MemTotal".to_string());
	}

	// MemAvailable es la estimacion que da el kernel de memoria disponible para
	// nuevas aplicaciones; si falta (kernels antiguos) se compone a mano.
	let available_kb = info.get("MemAvailable").copied().unwrap_or_else(|| {
		["MemFree", "Buffers", "Cached"]
			.iter()
			.filter_map(|key| info.get(*key).copied())
			.sum()
	});

	Ok(MemorySample {
		total_mb: total_kb / KB_PER_MB,
		used_mb: total_kb.saturating_sub(available_kb) / KB_PER_MB,
	})
}

pub fn read_swap() -> Result<(u64, u64), String> {
	let info = read_meminfo()?;
	let total_kb = info.get("SwapTotal").copied().unwrap_or(0);
	let free_kb = info.get("SwapFree").copied().unwrap_or(0);

	Ok((
		total_kb / KB_PER_MB,
		total_kb.saturating_sub(free_kb) / KB_PER_MB,
	))
}
