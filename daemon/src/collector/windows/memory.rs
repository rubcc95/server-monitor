//! Memoria fisica y pagefiles (el equivalente Windows del swap).

use std::mem;

use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

use crate::collector::types::MemorySample;

use super::ffi::{self, SystemPageFileInformation};

const MIB: u64 = 1024 * 1024;

pub fn read_memory() -> Result<MemorySample, String> {
	let mut status: MEMORYSTATUSEX = unsafe { mem::zeroed() };
	status.dwLength = mem::size_of::<MEMORYSTATUSEX>() as u32;

	if unsafe { GlobalMemoryStatusEx(&mut status) } == 0 {
		return Err(ffi::last_os_error("GlobalMemoryStatusEx"));
	}

	Ok(MemorySample {
		total_mb: status.ullTotalPhys / MIB,
		used_mb: status.ullTotalPhys.saturating_sub(status.ullAvailPhys) / MIB,
	})
}

/// Suma todos los pagefiles del sistema. `total_size` y `total_in_use` vienen
/// en paginas.
pub fn read_pagefile(buffer: &mut Vec<u8>) -> Result<(u64, u64), String> {
	let len = ffi::nt_query_system(ffi::SYSTEM_PAGEFILE_INFORMATION_CLASS, buffer)?;
	if len == 0 {
		return Ok((0, 0));
	}

	let bytes = &buffer[..len];
	let page_size = ffi::page_size();
	let mut total_pages = 0u64;
	let mut used_pages = 0u64;
	let mut offset = 0usize;

	loop {
		let Some(entry) = ffi::read_struct::<SystemPageFileInformation>(bytes, offset) else {
			break;
		};
		total_pages += entry.total_size as u64;
		used_pages += entry.total_in_use as u64;

		if entry.next_entry_offset == 0 {
			break;
		}
		let next = entry.next_entry_offset as usize;
		let Some(next_offset) = offset.checked_add(next) else {
			break;
		};
		if next_offset <= offset || next_offset >= bytes.len() {
			break;
		}
		offset = next_offset;
	}

	Ok((
		(total_pages * page_size) / MIB,
		(used_pages * page_size) / MIB,
	))
}
