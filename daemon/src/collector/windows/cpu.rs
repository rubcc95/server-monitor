//! Tiempos de CPU globales mediante `GetSystemTimes`.
//!
//! `GetSystemTimes` devuelve contadores acumulados en unidades de 100 ns; aqui
//! se convierten a jiffies (10 ms) para que la orquestacion use las mismas
//! unidades que Linux.

use std::mem;

use windows_sys::Win32::{
	Foundation::FILETIME,
	System::Threading::{ALL_PROCESSOR_GROUPS, GetActiveProcessorCount, GetSystemTimes},
};

use crate::collector::types::CpuSample;

use super::ffi;

pub fn read() -> Result<CpuSample, String> {
	let mut idle: FILETIME = unsafe { mem::zeroed() };
	let mut kernel: FILETIME = unsafe { mem::zeroed() };
	let mut user: FILETIME = unsafe { mem::zeroed() };

	if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } == 0 {
		return Err(ffi::last_os_error("GetSystemTimes"));
	}

	let idle = ffi::filetime_to_u64(&idle);
	let kernel = ffi::filetime_to_u64(&kernel);
	let user = ffi::filetime_to_u64(&user);
	let cores = unsafe { GetActiveProcessorCount(ALL_PROCESSOR_GROUPS) };

	Ok(CpuSample {
		user: user / 100_000,
		// El tiempo de kernel incluye el idle: se descuenta para dejar solo
		// tiempo de sistema ocupado.
		system: kernel.saturating_sub(idle) / 100_000,
		idle: idle / 100_000,
		iowait: 0,
		total: user.saturating_add(kernel) / 100_000,
		cores: cores.max(1),
	})
}
