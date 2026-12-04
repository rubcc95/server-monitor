//! Tipos y utilidades compartidas de la API nativa de Windows.
//!
//! `windows-sys` no expone con nombres los campos de
//! `SYSTEM_PROCESS_INFORMATION` ni declara `SYSTEM_PAGEFILE_INFORMATION`, asi
//! que aqui se definen con el layout exacto de Win32 (x64).

use std::{mem, ptr, slice};

use windows_sys::{
	Win32::{
		Foundation::{FILETIME, GetLastError, UNICODE_STRING},
		System::SystemInformation::{GetSystemInfo, SYSTEM_INFO},
	},
	Wdk::System::SystemInformation::NtQuerySystemInformation,
};

pub const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004_u32 as i32;
pub const STATUS_BUFFER_TOO_SMALL: i32 = 0xC000_0023_u32 as i32;

pub const SYSTEM_PROCESS_INFORMATION_CLASS: i32 = 5;
pub const SYSTEM_PAGEFILE_INFORMATION_CLASS: i32 = 35;

const MIN_BUFFER: usize = 256 * 1024;
const MAX_BUFFER: usize = 64 * 1024 * 1024;

/// Subconjunto de `SYSTEM_PROCESS_INFORMATION`; a continuacion vienen los
/// `SYSTEM_THREAD_INFORMATION` de `number_of_threads` entradas.
#[repr(C)]
#[derive(Clone, Copy)]
#[allow(dead_code)]
pub struct SystemProcessInformation {
	pub next_entry_offset: u32,
	pub number_of_threads: u32,
	pub working_set_private_size: i64,
	pub hard_fault_count: u32,
	pub number_of_threads_high_watermark: u32,
	pub cycle_time: u64,
	pub create_time: i64,
	pub user_time: i64,
	pub kernel_time: i64,
	pub image_name: UNICODE_STRING,
	pub base_priority: i32,
	pub unique_process_id: usize,
	pub inherited_from_unique_process_id: usize,
	pub handle_count: u32,
	pub session_id: u32,
	pub unique_process_key: usize,
	pub peak_virtual_size: usize,
	pub virtual_size: usize,
	pub page_fault_count: u32,
	pub peak_working_set_size: usize,
	pub working_set_size: usize,
	pub quota_peak_paged_pool_usage: usize,
	pub quota_paged_pool_usage: usize,
	pub quota_peak_non_paged_pool_usage: usize,
	pub quota_non_paged_pool_usage: usize,
	pub pagefile_usage: usize,
	pub peak_pagefile_usage: usize,
	pub private_page_count: usize,
	pub read_operation_count: i64,
	pub write_operation_count: i64,
	pub other_operation_count: i64,
	pub read_transfer_count: i64,
	pub write_transfer_count: i64,
	pub other_transfer_count: i64,
}

#[repr(C)]
#[derive(Clone, Copy)]
#[allow(dead_code)]
pub struct SystemThreadInformation {
	pub kernel_time: i64,
	pub user_time: i64,
	pub create_time: i64,
	pub wait_time: u32,
	pub start_address: *mut core::ffi::c_void,
	pub unique_process: usize,
	pub unique_thread: usize,
	pub priority: i32,
	pub base_priority: i32,
	pub context_switches: u32,
	pub thread_state: u32,
	pub wait_reason: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
#[allow(dead_code)]
pub struct SystemPageFileInformation {
	pub next_entry_offset: u32,
	pub total_size: u32,
	pub total_in_use: u32,
	pub peak_usage: u32,
	pub page_file_name: UNICODE_STRING,
}

/// Pide un bloque de informacion del sistema reintentando si el buffer crece
/// entre la peticion de tamano y la lectura.
pub fn nt_query_system(class: i32, buffer: &mut Vec<u8>) -> Result<usize, String> {
	let mut size = buffer.len().max(MIN_BUFFER);

	loop {
		buffer.resize(size, 0);
		let mut needed = 0u32;
		let status = unsafe {
			NtQuerySystemInformation(class, buffer.as_mut_ptr().cast(), size as u32, &mut needed)
		};

		if status >= 0 {
			return Ok(size);
		}
		if status == STATUS_INFO_LENGTH_MISMATCH {
			if needed == 0 {
				return Ok(0);
			}
			let next = (needed as usize).max(size.saturating_add(MIN_BUFFER));
			if next > MAX_BUFFER {
				return Err(format!(
					"NtQuerySystemInformation({class}) requiere un buffer demasiado grande: {next} bytes"
				));
			}
			size = next;
			continue;
		}

		return Err(format!(
			"NtQuerySystemInformation({class}) fallo: 0x{:08X}",
			status as u32
		));
	}
}

pub fn read_struct<T>(bytes: &[u8], offset: usize) -> Option<T> {
	let end = offset.checked_add(mem::size_of::<T>())?;
	if end > bytes.len() {
		return None;
	}
	Some(unsafe { ptr::read_unaligned(bytes.as_ptr().add(offset) as *const T) })
}

pub fn read_u32(bytes: &[u8], offset: usize) -> Option<u32> {
	let end = offset.checked_add(4)?;
	if end > bytes.len() {
		return None;
	}
	Some(unsafe { ptr::read_unaligned(bytes.as_ptr().add(offset) as *const u32) })
}

pub fn unicode_to_string(value: &UNICODE_STRING) -> String {
	if value.Buffer.is_null() || value.Length == 0 {
		return String::new();
	}
	let units = value.Length as usize / 2;
	let text = unsafe { slice::from_raw_parts(value.Buffer, units) };
	String::from_utf16_lossy(text)
}

pub fn filetime_to_u64(value: &FILETIME) -> u64 {
	((value.dwHighDateTime as u64) << 32) | value.dwLowDateTime as u64
}

pub fn page_size() -> u64 {
	let mut info: SYSTEM_INFO = unsafe { mem::zeroed() };
	unsafe { GetSystemInfo(&mut info) };
	(info.dwPageSize as u64).max(4096)
}

pub fn last_os_error(context: &str) -> String {
	let code = unsafe { GetLastError() };
	format!("{context}: error Win32 {code}")
}
