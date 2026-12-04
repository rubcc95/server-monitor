//! Tiempos de CPU globales desde `/proc/stat`.
//!
//! Linux ya entrega los acumulados en jiffies (1 jiffy = 10 ms) desde el
//! arranque; el porcentaje se sigue calculando por delta entre dos muestras,
//! igual que con `GetSystemTimes` en Windows.

use crate::collector::types::CpuSample;

pub fn read() -> Result<CpuSample, String> {
	let text = std::fs::read_to_string("/proc/stat")
		.map_err(|error| format!("no se pudo leer /proc/stat: {error}"))?;

	let mut aggregate = None;
	let mut cores = 0u32;

	for line in text.lines() {
		let Some(rest) = line.strip_prefix("cpu") else {
			continue;
		};
		if rest.starts_with(char::is_whitespace) {
			if aggregate.is_none() {
				aggregate = Some(parse_aggregate(rest)?);
			}
		} else {
			// Cualquier otra linea `cpuN` es un nucleo.
			cores += 1;
		}
	}

	let mut sample = aggregate.ok_or_else(|| "/proc/stat no tiene la linea cpu".to_string())?;
	sample.cores = cores.max(1);
	Ok(sample)
}

fn parse_aggregate(rest: &str) -> Result<CpuSample, String> {
	let fields: Vec<u64> = rest
		.split_whitespace()
		.map(|value| value.parse::<u64>().unwrap_or(0))
		.collect();

	if fields.len() < 4 {
		return Err("/proc/stat: linea cpu incompleta".to_string());
	}

	let user = fields[0];
	let nice = fields[1];
	let system = fields[2];
	let idle = fields[3];
	let iowait = fields.get(4).copied().unwrap_or(0);
	let irq = fields.get(5).copied().unwrap_or(0);
	let softirq = fields.get(6).copied().unwrap_or(0);
	let steal = fields.get(7).copied().unwrap_or(0);

	let user = user.saturating_add(nice);
	let system = system.saturating_add(irq).saturating_add(softirq);
	let total = user
		.saturating_add(system)
		.saturating_add(idle)
		.saturating_add(iowait)
		.saturating_add(steal);

	Ok(CpuSample {
		user,
		system,
		idle,
		iowait,
		total,
		cores: 1,
	})
}
