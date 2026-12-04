//! Procesos, hilos e identidades via `NtQuerySystemInformation`.

use std::{collections::HashMap, mem, ptr, slice};

use windows_sys::{
	Win32::{
		Foundation::{CloseHandle, HANDLE, UNICODE_STRING},
		Security::{
			GetTokenInformation, LookupAccountSidW, PSID, SID_NAME_USE, TOKEN_QUERY, TOKEN_USER,
			TokenUser,
		},
		System::Threading::{OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION},
	},
	Wdk::System::Threading::{NtQueryInformationProcess, ProcessCommandLineInformation},
};

use crate::collector::types::{ProcessSample, RawProcess};

use super::ffi::{self, SystemProcessInformation, SystemThreadInformation};

const THREAD_STATE_READY: u32 = 1;
const THREAD_STATE_RUNNING: u32 = 2;
const MAX_COMMAND_CHARS: usize = 300;

pub fn read(
	buffer: &mut Vec<u8>,
	user_cache: &mut HashMap<Vec<u8>, String>,
) -> Result<ProcessSample, String> {
	let len = ffi::nt_query_system(ffi::SYSTEM_PROCESS_INFORMATION_CLASS, buffer)?;
	if len == 0 {
		return Ok(ProcessSample::default());
	}

	let bytes = &buffer[..len];
	let header_size = mem::size_of::<SystemProcessInformation>();
	let thread_size = mem::size_of::<SystemThreadInformation>();
	let mut sample = ProcessSample::default();
	let mut offset = 0usize;

	loop {
		let Some(entry) = ffi::read_struct::<SystemProcessInformation>(bytes, offset) else {
			break;
		};

		let next = entry.next_entry_offset as usize;
		let entry_end = match offset.checked_add(next) {
			Some(end) if next > 0 => end.min(bytes.len()),
			_ => bytes.len(),
		};

		let threads_start = offset.saturating_add(header_size);
		if threads_start <= entry_end {
			for index in 0..entry.number_of_threads as usize {
				let Some(thread_offset) = index
					.checked_mul(thread_size)
					.and_then(|value| value.checked_add(threads_start))
				else {
					break;
				};
				let Some(thread_end) = thread_offset.checked_add(thread_size) else {
					break;
				};
				if thread_end > entry_end {
					break;
				}
				let Some(thread) = ffi::read_struct::<SystemThreadInformation>(bytes, thread_offset)
				else {
					break;
				};
				if thread.thread_state == THREAD_STATE_RUNNING
					|| thread.thread_state == THREAD_STATE_READY
				{
					sample.running += 1;
				}
			}
		}

		let pid_value = entry.unique_process_id;
		if pid_value > 0 && pid_value <= u32::MAX as usize {
			let pid = pid_value as u32;
			let image = ffi::unicode_to_string(&entry.image_name);
			let mut user = String::new();
			let mut command = image.clone();

			let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
			if !handle.is_null() {
				user = unsafe { process_user(handle, user_cache) }.unwrap_or_default();
				if let Some(line) = unsafe { command_line(handle) } {
					if !line.is_empty() {
						command = line;
					}
				}
				unsafe { CloseHandle(handle) };
			}

			sample.processes.push(RawProcess {
				pid,
				// Los tiempos de NtQuerySystemInformation vienen en unidades de
				// 100 ns; se guardan en milisegundos.
				cpu: entry.kernel_time.saturating_add(entry.user_time).max(0) as u64 / 10_000,
				ram: entry.working_set_size as u64,
				start_time: entry.create_time.max(0) as u64,
				user,
				command: command.chars().take(MAX_COMMAND_CHARS).collect(),
			});
			sample.total += 1;
		}

		if next == 0 {
			break;
		}
		let Some(next_offset) = offset.checked_add(next) else {
			break;
		};
		if next_offset <= offset || next_offset >= bytes.len() {
			break;
		}
		offset = next_offset;
	}

	Ok(sample)
}

unsafe fn process_user(handle: HANDLE, cache: &mut HashMap<Vec<u8>, String>) -> Option<String> {
	let mut token: HANDLE = ptr::null_mut();
	if unsafe { OpenProcessToken(handle, TOKEN_QUERY, &mut token) } == 0 || token.is_null() {
		return None;
	}

	let result = unsafe { token_user_name(token, cache) };
	unsafe { CloseHandle(token) };
	result
}

unsafe fn token_user_name(
	token: HANDLE,
	cache: &mut HashMap<Vec<u8>, String>,
) -> Option<String> {
	let mut needed = 0u32;
	unsafe {
		GetTokenInformation(token, TokenUser, ptr::null_mut(), 0, &mut needed);
	}
	if needed == 0 {
		return None;
	}

	let mut buffer = vec![0u64; (needed as usize + 7) / 8];
	let ok = unsafe {
		GetTokenInformation(
			token,
			TokenUser,
			buffer.as_mut_ptr().cast(),
			needed,
			&mut needed,
		)
	};
	if ok == 0 {
		return None;
	}

	let token_user: TOKEN_USER = unsafe { ptr::read_unaligned(buffer.as_ptr() as *const TOKEN_USER) };
	let sid = token_user.User.Sid;
	if sid.is_null() {
		return None;
	}

	let key = unsafe { sid_bytes(sid) };
	if let Some(cached) = cache.get(&key) {
		return Some(cached.clone());
	}

	let name = unsafe { lookup_account(sid) }.unwrap_or_default();
	cache.insert(key, name.clone());
	Some(name)
}

unsafe fn sid_bytes(sid: PSID) -> Vec<u8> {
	let pointer = sid as *const u8;
	let count = unsafe { *pointer.add(1) } as usize;
	let length = 8 + count * 4;
	unsafe { slice::from_raw_parts(pointer, length) }.to_vec()
}

unsafe fn lookup_account(sid: PSID) -> Option<String> {
	let mut name_size = 0u32;
	let mut domain_size = 0u32;
	let mut account_type: SID_NAME_USE = 0;

	unsafe {
		LookupAccountSidW(
			ptr::null(),
			sid,
			ptr::null_mut(),
			&mut name_size,
			ptr::null_mut(),
			&mut domain_size,
			&mut account_type,
		);
	}
	if name_size == 0 {
		return None;
	}

	let mut name = vec![0u16; name_size as usize];
	let mut domain = vec![0u16; domain_size.max(1) as usize];
	let mut name_len = name.len() as u32;
	let mut domain_len = domain.len() as u32;

	let ok = unsafe {
		LookupAccountSidW(
			ptr::null(),
			sid,
			name.as_mut_ptr(),
			&mut name_len,
			domain.as_mut_ptr(),
			&mut domain_len,
			&mut account_type,
		)
	};
	if ok == 0 {
		return None;
	}

	let name = String::from_utf16_lossy(&name[..(name_len as usize).min(name.len())]);
	let domain = String::from_utf16_lossy(&domain[..(domain_len as usize).min(domain.len())]);
	if domain.is_empty() {
		Some(name)
	} else {
		Some(format!("{domain}\\{name}"))
	}
}

unsafe fn command_line(handle: HANDLE) -> Option<String> {
	let mut needed = 0u32;
	let status = unsafe {
		NtQueryInformationProcess(
			handle,
			ProcessCommandLineInformation,
			ptr::null_mut(),
			0,
			&mut needed,
		)
	};
	if (status != ffi::STATUS_INFO_LENGTH_MISMATCH && status != ffi::STATUS_BUFFER_TOO_SMALL)
		|| needed < mem::size_of::<UNICODE_STRING>() as u32
	{
		return None;
	}

	let mut buffer = vec![0u8; needed as usize];
	let status = unsafe {
		NtQueryInformationProcess(
			handle,
			ProcessCommandLineInformation,
			buffer.as_mut_ptr().cast(),
			needed,
			&mut needed,
		)
	};
	if status < 0 {
		return None;
	}

	let value: UNICODE_STRING =
		unsafe { ptr::read_unaligned(buffer.as_ptr() as *const UNICODE_STRING) };
	if value.Buffer.is_null() || value.Length == 0 {
		return None;
	}

	let units = value.Length as usize / 2;
	// El puntero apunta dentro de `buffer`, que sigue vivo en este ambito.
	let text = unsafe { slice::from_raw_parts(value.Buffer, units) };
	Some(String::from_utf16_lossy(text))
}
