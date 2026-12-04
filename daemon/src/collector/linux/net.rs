//! Conexiones TCP desde `/proc/net/tcp` y `/proc/net/tcp6`.
//!
//! El estado se codifica en hexadecimal: `01` es `ESTABLISHED`. Solo se ve el
//! network namespace en el que corre el agente, igual que `ss` en ese mismo
//! namespace.

use crate::collector::types::TcpCounts;

const TCP_STATE_ESTABLISHED: u32 = 0x01;

pub fn read() -> Result<TcpCounts, String> {
	let (total4, established4) = count_file("/proc/net/tcp")?;
	// IPv6 puede estar deshabilitado en el kernel: no es un fallo del agente.
	let (total6, established6) = count_file("/proc/net/tcp6").unwrap_or((0, 0));

	Ok(TcpCounts {
		total: total4 + total6,
		established: established4 + established6,
	})
}

fn count_file(path: &str) -> Result<(u64, u64), String> {
	let text = std::fs::read_to_string(path)
		.map_err(|error| format!("no se pudo leer {path}: {error}"))?;

	let mut total = 0u64;
	let mut established = 0u64;

	// La primera linea es la cabecera.
	for line in text.lines().skip(1) {
		let Some(state) = line.split_whitespace().nth(3) else {
			continue;
		};
		let Ok(state) = u32::from_str_radix(state, 16) else {
			continue;
		};
		total += 1;
		if state == TCP_STATE_ESTABLISHED {
			established += 1;
		}
	}

	Ok((total, established))
}
