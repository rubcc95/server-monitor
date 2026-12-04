//! Conexiones TCP mediante `GetExtendedTcpTable` (IPv4 + IPv6).

use std::{mem::size_of, ptr};

use windows_sys::Win32::{
	Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS},
	NetworkManagement::IpHelper::{
		GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_ALL,
	},
};

use crate::collector::types::TcpCounts;

const AF_INET: u32 = 2;
const AF_INET6: u32 = 23;
const TCP_STATE_ESTABLISHED: u32 = 5;

pub fn read() -> Result<TcpCounts, String> {
	let (total4, established4) =
		count_family(AF_INET, size_of::<MIB_TCPROW_OWNER_PID>(), 0)?;
	let (total6, established6) =
		count_family(AF_INET6, size_of::<MIB_TCP6ROW_OWNER_PID>(), 48)?;

	Ok(TcpCounts {
		total: total4 + total6,
		established: established4 + established6,
	})
}

fn count_family(
	family: u32,
	row_size: usize,
	state_offset: usize,
) -> Result<(u64, u64), String> {
	let mut size = 0u32;
	// Primera llamada solo para obtener el tamano de la tabla.
	let result =
		unsafe { GetExtendedTcpTable(ptr::null_mut(), &mut size, 0, family, TCP_TABLE_OWNER_PID_ALL, 0) };
	if result == ERROR_SUCCESS {
		return Ok((0, 0));
	}
	if result != ERROR_INSUFFICIENT_BUFFER {
		return Err(format!(
			"GetExtendedTcpTable({family}) fallo: {result}"
		));
	}
	if (size as usize) <= 4 {
		return Ok((0, 0));
	}

	let mut buffer = vec![0u8; size as usize];
	let result = unsafe {
		GetExtendedTcpTable(
			buffer.as_mut_ptr().cast(),
			&mut size,
			0,
			family,
			TCP_TABLE_OWNER_PID_ALL,
			0,
		)
	};
	if result != ERROR_SUCCESS {
		return Err(format!(
			"GetExtendedTcpTable({family}) fallo: {result}"
		));
	}

	let Some(count) = super::ffi::read_u32(&buffer, 0) else {
		return Ok((0, 0));
	};

	let mut total = 0u64;
	let mut established = 0u64;
	for index in 0..count as usize {
		let Some(row_offset) = index
			.checked_mul(row_size)
			.and_then(|offset| offset.checked_add(4))
		else {
			break;
		};
		let Some(state) = super::ffi::read_u32(&buffer, row_offset + state_offset) else {
			break;
		};
		total += 1;
		if state == TCP_STATE_ESTABLISHED {
			established += 1;
		}
	}

	Ok((total, established))
}
