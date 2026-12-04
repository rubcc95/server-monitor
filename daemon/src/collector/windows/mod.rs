//! Fuente de metricas nativa de Windows.
//!
//! Cada episodio de lectura es una llamada directa a la API de Win32 o a
//! `ntdll`: no se ejecuta PowerShell ni se consulta WMI. Las muestras salen ya
//! normalizadas (jiffies, milisegundos) para que la orquestacion sea comun con
//! Linux.

mod cpu;
mod disk;
mod ffi;
mod memory;
mod net;
mod process;

use std::{collections::HashMap, time::Instant};

use crate::collector::types::{CpuSample, MemorySample, ProcessSample, TcpCounts};

/// Fuente de metricas con el estado que sobrevive entre ciclos.
pub struct Source {
	process_buffer: Vec<u8>,
	pagefile_buffer: Vec<u8>,
	user_cache: HashMap<Vec<u8>, String>,
	load: LoadState,
}

impl Default for Source {
	fn default() -> Self {
		Self::new()
	}
}

impl Source {
	pub fn new() -> Self {
		Self {
			process_buffer: Vec::new(),
			pagefile_buffer: Vec::new(),
			user_cache: HashMap::new(),
			load: LoadState::default(),
		}
	}

	pub fn cpu(&mut self) -> Result<CpuSample, String> {
		cpu::read()
	}

	pub fn memory(&mut self) -> Result<MemorySample, String> {
		memory::read_memory()
	}

	pub fn swap(&mut self) -> Result<(u64, u64), String> {
		memory::read_pagefile(&mut self.pagefile_buffer)
	}

	pub fn disk(&mut self) -> Result<(u64, u64), String> {
		disk::read_fixed()
	}

	pub fn processes(&mut self) -> Result<ProcessSample, String> {
		process::read(&mut self.process_buffer, &mut self.user_cache)
	}

	pub fn tcp(&mut self) -> Result<TcpCounts, String> {
		net::read()
	}

	pub fn uptime(&mut self) -> u64 {
		use windows_sys::Win32::System::SystemInformation::GetTickCount64;
		(unsafe { GetTickCount64() }) / 1000
	}

	/// Windows no tiene load average: se aproxima con medias exponenciales
	/// sobre los hilos en estado Running o Ready.
	pub fn load(&mut self, runnable: u64) -> Option<(f64, f64)> {
		Some(self.load.update(runnable as f64))
	}
}

/// Medias exponenciales al estilo `/proc/loadavg` sobre hilos runnable.
#[derive(Default)]
struct LoadState {
	last: Option<Instant>,
	load1: f64,
	load5: f64,
}

impl LoadState {
	fn update(&mut self, runnable: f64) -> (f64, f64) {
		let now = Instant::now();
		let Some(previous) = self.last else {
			self.last = Some(now);
			self.load1 = runnable;
			self.load5 = runnable;
			return (self.load1, self.load5);
		};

		let elapsed = now.duration_since(previous).as_secs_f64().max(0.001);
		self.load1 += (runnable - self.load1) * (-elapsed / 60.0).exp();
		self.load5 += (runnable - self.load5) * (-elapsed / 300.0).exp();
		self.last = Some(now);

		(self.load1, self.load5)
	}
}
