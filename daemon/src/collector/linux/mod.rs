//! Fuente de metricas de Linux.
//!
//! Todo se lee de `/proc` y de `libc` (`statvfs`, `getpwuid_r`): no se ejecuta
//! ningun comando externo. Las muestras salen en las mismas unidades que en
//! Windows para que la orquestacion sea comun.

mod cpu;
mod disk;
mod memory;
mod net;
mod process;
mod system;

use crate::collector::types::{CpuSample, MemorySample, ProcessSample, TcpCounts};

/// Fuente de metricas con el estado que sobrevive entre ciclos.
pub struct Source {
	processes: process::State,
}

impl Default for Source {
	fn default() -> Self {
		Self::new()
	}
}

impl Source {
	pub fn new() -> Self {
		Self {
			processes: process::State::default(),
		}
	}

	pub fn cpu(&mut self) -> Result<CpuSample, String> {
		cpu::read()
	}

	pub fn memory(&mut self) -> Result<MemorySample, String> {
		memory::read_memory()
	}

	pub fn swap(&mut self) -> Result<(u64, u64), String> {
		memory::read_swap()
	}

	pub fn disk(&mut self) -> Result<(u64, u64), String> {
		disk::read()
	}

	pub fn processes(&mut self) -> Result<ProcessSample, String> {
		process::read(&mut self.processes)
	}

	pub fn tcp(&mut self) -> Result<TcpCounts, String> {
		net::read()
	}

	pub fn uptime(&mut self) -> u64 {
		system::uptime_sec()
	}

	/// Linux publica un load average real en `/proc/loadavg`. Si no se puede
	/// leer, se usa el numero de procesos en ejecucion como aproximacion.
	pub fn load(&mut self, runnable: u64) -> Option<(f64, f64)> {
		system::load().or(Some((runnable as f64, runnable as f64)))
	}
}
