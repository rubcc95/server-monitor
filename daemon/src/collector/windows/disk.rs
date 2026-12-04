//! Discos fijos locales (los que en WMI eran `Win32_LogicalDisk DriveType=3`).

use std::ptr;

use windows_sys::Win32::Storage::FileSystem::{
	GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW,
};

use super::ffi;

const DRIVE_FIXED: u32 = 3;
const MIB: u64 = 1024 * 1024;

/// Devuelve (total_mb, usado_mb) sumando todas las unidades fijas con letra.
pub fn read_fixed() -> Result<(u64, u64), String> {
	let needed = unsafe { GetLogicalDriveStringsW(0, ptr::null_mut()) };
	if needed == 0 {
		return Err(ffi::last_os_error("GetLogicalDriveStringsW"));
	}

	let mut buffer = vec![0u16; needed as usize + 1];
	let written = unsafe { GetLogicalDriveStringsW(buffer.len() as u32, buffer.as_mut_ptr()) };
	if written == 0 {
		return Err(ffi::last_os_error("GetLogicalDriveStringsW"));
	}

	let mut total_bytes = 0u64;
	let mut free_bytes = 0u64;
	let mut index = 0usize;

	while index < buffer.len() {
		let start = index;
		while index < buffer.len() && buffer[index] != 0 {
			index += 1;
		}
		if index == start {
			break;
		}
		if index >= buffer.len() {
			break;
		}

		// Incluye el terminador nulo que espera la API.
		let root = &buffer[start..=index];
		if unsafe { GetDriveTypeW(root.as_ptr()) } == DRIVE_FIXED {
			let mut drive_total = 0u64;
			let mut drive_free = 0u64;
			let ok = unsafe {
				GetDiskFreeSpaceExW(
					root.as_ptr(),
					ptr::null_mut(),
					&mut drive_total,
					&mut drive_free,
				)
			};
			if ok != 0 {
				total_bytes += drive_total;
				free_bytes += drive_free;
			}
		}

		index += 1;
	}

	Ok((
		total_bytes / MIB,
		total_bytes.saturating_sub(free_bytes) / MIB,
	))
}
