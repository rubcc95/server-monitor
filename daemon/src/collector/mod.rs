//! Colector de metricas.
//!
//! La orquestacion es comun a todas las plataformas; cada sistema aporta su
//! propia fuente en `collector::windows` o `collector::linux`. Aqui solo vive
//! lo que no depende del sistema operativo: el delta de CPU entre ciclos, el
//! calculo de procesos respecto al snapshot anterior y el relleno del payload.

mod types;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows::Source;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux::Source;

use std::{
	collections::HashMap,
	time::{SystemTime, UNIX_EPOCH},
};

use crate::payload::{ProcessPayload, ProcessesPayload, SnapshotPayload};

use types::RawProcess;

const TOP_PROCESSES: usize = 10;

pub struct Collector {
	source: Source,
	cpu_state: CpuState,
	process_state: ProcessState,
	/// Errores no fatales del ultimo `collect`, pendientes de reportar.
	errors: Vec<String>,
}

impl Default for Collector {
	fn default() -> Self {
		Self::new()
	}
}

impl Collector {
	pub fn new() -> Self {
		Self {
			source: Source::new(),
			cpu_state: CpuState::default(),
			process_state: ProcessState::default(),
			errors: Vec::new(),
		}
	}

	pub fn collect(&mut self) -> SnapshotPayload {
		match self.try_collect() {
			Ok(snapshot) => snapshot,
			Err(error) => unreachable_snapshot(error),
		}
	}

	/// Errores parciales del ultimo `collect`. Se vacian al leerlos.
	pub fn take_errors(&mut self) -> Vec<String> {
		std::mem::take(&mut self.errors)
	}

	fn try_collect(&mut self) -> Result<SnapshotPayload, String> {
		let cpu = self.source.cpu()?;
		let memory = self.source.memory()?;
		let (swap_total_mb, swap_used_mb) = match self.source.swap() {
			Ok(values) => values,
			Err(error) => {
				self.errors.push(format!("fallo al leer el swap: {error}"));
				(0, 0)
			}
		};
		let (disk_total_mb, disk_used_mb) = self.source.disk()?;

		let cores = cpu.cores;
		let mut procs_total = None;
		let mut procs_running = None;
		let mut load1 = None;
		let mut load5 = None;

		let collected_at = now_ms();
		let process_sample = self.source.processes();
		let processes = match process_sample {
			Ok(sample) => {
				procs_total = Some(sample.total);
				procs_running = Some(sample.running);
				if let Some((next_load1, next_load5)) = self.source.load(sample.running) {
					load1 = Some(next_load1);
					load5 = Some(next_load5);
				}
				build_processes(
					&sample.processes,
					&mut self.process_state,
					collected_at,
					memory.total_mb,
					cores,
				)
			}
			Err(error) => {
				self.errors.push(format!("fallo al leer procesos: {error}"));
				empty_processes()
			}
		};

		let (tcp_total, tcp_established) = match self.source.tcp() {
			Ok(counts) => (Some(counts.total), Some(counts.established)),
			Err(error) => {
				self.errors.push(format!("fallo al leer conexiones TCP: {error}"));
				(None, None)
			}
		};

		let counters = CpuCounters {
			user: cpu.user,
			system: cpu.system,
			idle: cpu.idle,
			iowait: cpu.iowait,
			total: cpu.total,
		};
		let cpu_pct = self.cpu_state.update(counters);

		Ok(SnapshotPayload {
			reachable: true,
			error: None,
			uptime_sec: Some(self.source.uptime()),
			cores: Some(cores),
			load1,
			load5,
			procs_running,
			procs_total,
			cpu_busy: cpu_pct.busy,
			cpu_user: cpu_pct.user,
			cpu_system: cpu_pct.system,
			cpu_iowait: cpu_pct.iowait,
			mem_total_mb: Some(memory.total_mb),
			mem_used_mb: Some(memory.used_mb),
			swap_total_mb: Some(swap_total_mb),
			swap_used_mb: Some(swap_used_mb),
			disk_total_mb: Some(disk_total_mb),
			disk_used_mb: Some(disk_used_mb),
			tcp_total,
			tcp_established,
			processes,
		})
	}
}

fn now_ms() -> i64 {
	SystemTime::now()
		.duration_since(UNIX_EPOCH)
		.map(|delta| delta.as_millis() as i64)
		.unwrap_or(0)
}

fn empty_processes() -> ProcessesPayload {
	ProcessesPayload::Pct {
		cpu: Vec::new(),
		ram: Vec::new(),
	}
}

fn build_processes(
	raw: &[RawProcess],
	state: &mut ProcessState,
	collected_at: i64,
	mem_total_mb: u64,
	cores: u32,
) -> ProcessesPayload {
	let elapsed_ms = collected_at - state.collected_at;
	let cores = cores.max(1) as f64;
	let mut cpu: Vec<ProcessPayload> = Vec::new();
	let mut ram: Vec<ProcessPayload> = Vec::new();
	let mut next = HashMap::new();

	for process in raw {
		let key = process.key();
		let previous = state.previous.get(&key);

		if state.collected_at > 0 && elapsed_ms > 0 {
			if let Some(previous_cpu) = previous {
				if process.cpu >= *previous_cpu {
					// Los tiempos de proceso vienen ya en milisegundos.
					let delta_ms = (process.cpu - *previous_cpu) as f64;
					let pct = delta_ms / (elapsed_ms as f64 * cores) * 100.0;
					cpu.push(ProcessPayload {
						user: process.user.clone(),
						pid: process.pid,
						pct: clamp_pct(pct),
						command: process.command.clone(),
					});
				}
			}
		}

		let mem_mb = process.ram as f64 / 1_048_576.0;
		let ram_pct = if mem_total_mb > 0 {
			(mem_mb / mem_total_mb as f64) * 100.0
		} else {
			0.0
		};
		ram.push(ProcessPayload {
			user: process.user.clone(),
			pid: process.pid,
			pct: clamp_pct(ram_pct),
			command: process.command.clone(),
		});

		next.insert(key, process.cpu);
	}

	cpu.sort_by(|a, b| b.pct.total_cmp(&a.pct));
	ram.sort_by(|a, b| b.pct.total_cmp(&a.pct));

	state.collected_at = collected_at;
	state.previous = next;

	ProcessesPayload::Pct {
		cpu: cpu.into_iter().take(TOP_PROCESSES).collect(),
		ram: ram.into_iter().take(TOP_PROCESSES).collect(),
	}
}

fn clamp_pct(value: f64) -> f64 {
	if !value.is_finite() {
		return 0.0;
	}
	value.clamp(0.0, 100.0)
}

/// Contadores acumulados de CPU en jiffies (1 jiffy = 10 ms).
#[derive(Clone, Copy)]
struct CpuCounters {
	user: u64,
	system: u64,
	idle: u64,
	iowait: u64,
	total: u64,
}

/// Porcentajes de CPU derivados del delta entre dos muestras.
#[derive(Default)]
struct CpuPercentages {
	busy: Option<f64>,
	user: Option<f64>,
	system: Option<f64>,
	iowait: Option<f64>,
}

/// Conserva los contadores del snapshot anterior para calcular el siguiente
/// delta. Vive en memoria: el primer snapshot tras arrancar el agente se envia
/// sin porcentajes.
#[derive(Default)]
struct CpuState {
	previous: Option<CpuCounters>,
}

impl CpuState {
	/// Deriva los porcentajes comparando con la muestra anterior y guarda la
	/// actual como base del siguiente snapshot.
	fn update(&mut self, current: CpuCounters) -> CpuPercentages {
		let percentages = match self.previous {
			Some(previous) => derive_cpu(previous, current),
			None => CpuPercentages::default(),
		};
		self.previous = Some(current);
		percentages
	}
}

/// Mismo criterio que usaba el servidor: `iowait` cuenta como tiempo libre y un
/// delta negativo (contadores reiniciados por un reboot) deja la muestra sin
/// datos.
fn derive_cpu(previous: CpuCounters, current: CpuCounters) -> CpuPercentages {
	if current.user < previous.user
		|| current.system < previous.system
		|| current.idle < previous.idle
		|| current.iowait < previous.iowait
		|| current.total < previous.total
	{
		return CpuPercentages::default();
	}

	let user = current.user - previous.user;
	let system = current.system - previous.system;
	let idle = current.idle - previous.idle;
	let iowait = current.iowait - previous.iowait;
	let total = current.total - previous.total;
	if total == 0 {
		return CpuPercentages::default();
	}

	let total = total as f64;
	CpuPercentages {
		busy: Some(((total - idle as f64 - iowait as f64) / total) * 100.0),
		user: Some((user as f64 / total) * 100.0),
		system: Some((system as f64 / total) * 100.0),
		iowait: Some((iowait as f64 / total) * 100.0),
	}
}

#[derive(Default)]
struct ProcessState {
	collected_at: i64,
	previous: HashMap<String, u64>,
}

fn unreachable_snapshot(error: String) -> SnapshotPayload {
	SnapshotPayload {
		reachable: false,
		error: Some(error),
		uptime_sec: None,
		cores: None,
		load1: None,
		load5: None,
		procs_running: None,
		procs_total: None,
		cpu_busy: None,
		cpu_user: None,
		cpu_system: None,
		cpu_iowait: None,
		mem_total_mb: None,
		mem_used_mb: None,
		swap_total_mb: None,
		swap_used_mb: None,
		disk_total_mb: None,
		disk_used_mb: None,
		tcp_total: None,
		tcp_established: None,
		processes: empty_processes(),
	}
}
