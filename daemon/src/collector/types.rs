//! Muestras comunes que cada plataforma entrega ya normalizadas.
//!
//! La orquestacion (`collector/mod.rs`) no sabe de Win32 ni de `/proc`: solo
//! consume estas estructuras. Las unidades son las mismas en ambos sistemas:
//! contadores de CPU en jiffies (1 jiffy = 10 ms), tiempos de proceso en
//! milisegundos y memoria en bytes o megabytes segun el campo.

/// Contadores acumulados de CPU desde el arranque, en jiffies de 10 ms.
pub struct CpuSample {
	pub user: u64,
	pub system: u64,
	pub idle: u64,
	pub iowait: u64,
	pub total: u64,
	pub cores: u32,
}

pub struct MemorySample {
	pub total_mb: u64,
	pub used_mb: u64,
}

/// Proceso tal y como lo entrega la plataforma, antes de calcular porcentajes.
pub struct RawProcess {
	pub pid: u32,
	/// Tiempo de CPU acumulado en milisegundos.
	pub cpu: u64,
	/// Memoria residente en bytes.
	pub ram: u64,
	/// Identificador de arranque del proceso, para distinguir PIDs reutilizados.
	pub start_time: u64,
	pub user: String,
	pub command: String,
}

impl RawProcess {
	pub fn key(&self) -> String {
		format!("{}:{}", self.pid, self.start_time)
	}
}

#[derive(Default)]
pub struct ProcessSample {
	pub processes: Vec<RawProcess>,
	pub total: u64,
	/// Hilos o procesos en ejecucion, equivalente a `procs_running` de Linux.
	pub running: u64,
}

pub struct TcpCounts {
	pub total: u64,
	pub established: u64,
}
