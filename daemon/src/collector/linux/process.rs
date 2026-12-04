//! Procesos desde `/proc/<pid>`.
//!
//! `stat` da tiempos de CPU, arranque y RSS; `status` el UID real, que se
//! resuelve a nombre con `getpwuid_r`; `cmdline` la linea de comandos. Sin
//! privilegios, los procesos de otros usuarios pueden no dejar leer `status` o
//! `cmdline`: en ese caso se cae al nombre del ejecutable y usuario vacio.

use std::{collections::HashMap, ffi::CStr, fs};

use crate::collector::types::{ProcessSample, RawProcess};

const MAX_COMMAND_CHARS: usize = 300;

#[derive(Default)]
pub struct State {
	uid_cache: HashMap<u32, String>,
}

pub fn read(state: &mut State) -> Result<ProcessSample, String> {
	let entries = fs::read_dir("/proc")
		.map_err(|error| format!("no se pudo leer /proc: {error}"))?;

	let clock_ticks = clock_ticks();
	let page_size = page_size();
	let mut sample = ProcessSample::default();

	for entry in entries.flatten() {
		let Some(pid) = entry
			.file_name()
			.to_str()
			.and_then(|name| name.parse::<u32>().ok())
		else {
			continue;
		};

		let Ok(stat) = fs::read_to_string(format!("/proc/{pid}/stat")) else {
			// El proceso ha terminado entre el listado y la lectura.
			continue;
		};

		let Some(fields) = parse_stat(&stat) else {
			continue;
		};

		if fields.state == "R" {
			sample.running += 1;
		}

		let cpu_ms = fields
			.utime
			.saturating_add(fields.stime)
			.saturating_mul(1000)
			/ clock_ticks.max(1);
		let ram = fields.rss.max(0) as u64 * page_size;
		let user = state.user_for(pid);
		let command = command_line(pid).unwrap_or_else(|| fields.comm.clone());

		sample.processes.push(RawProcess {
			pid,
			cpu: cpu_ms,
			ram,
			start_time: fields.start_time,
			user,
			command: command.chars().take(MAX_COMMAND_CHARS).collect(),
		});
		sample.total += 1;
	}

	Ok(sample)
}

struct StatFields {
	comm: String,
	state: String,
	utime: u64,
	stime: u64,
	start_time: u64,
	rss: i64,
}

/// Extrae los campos utiles de `/proc/<pid>/stat`.
///
/// El campo `comm` va entre parentesis y puede contener espacios o parentesis,
/// asi que se delimita con el primer `(` y el ultimo `)`. A partir de ahi el
/// primer campo es el estado (campo 3 del formato).
fn parse_stat(stat: &str) -> Option<StatFields> {
	let open = stat.find('(')?;
	let close = stat.rfind(')')?;
	if close <= open {
		return None;
	}

	let comm = stat[open + 1..close].to_string();
	let rest = stat.get(close + 1..)?;
	let fields: Vec<&str> = rest.split_whitespace().collect();
	if fields.len() < 22 {
		return None;
	}

	Some(StatFields {
		comm,
		state: fields[0].to_string(),
		utime: fields[11].parse().ok()?,
		stime: fields[12].parse().ok()?,
		start_time: fields[19].parse().ok()?,
		rss: fields[21].parse().ok()?,
	})
}

impl State {
	fn user_for(&mut self, pid: u32) -> String {
		let Ok(status) = fs::read_to_string(format!("/proc/{pid}/status")) else {
			return String::new();
		};

		let uid = status
			.lines()
			.find_map(|line| line.strip_prefix("Uid:"))
			.and_then(|rest| rest.split_whitespace().next())
			.and_then(|value| value.parse::<u32>().ok());

		let Some(uid) = uid else {
			return String::new();
		};

		if let Some(name) = self.uid_cache.get(&uid) {
			return name.clone();
		}

		let name = username(uid).unwrap_or_else(|| uid.to_string());
		self.uid_cache.insert(uid, name.clone());
		name
	}
}

fn username(uid: u32) -> Option<String> {
	let mut password: libc::passwd = unsafe { std::mem::zeroed() };
	let mut result: *mut libc::passwd = std::ptr::null_mut();
	let size = unsafe { libc::sysconf(libc::_SC_GETPW_R_SIZE_MAX) };
	let size = if size > 0 { size as usize } else { 4096 };
	let mut buffer = vec![0 as libc::c_char; size];

	let status = unsafe {
		libc::getpwuid_r(
			uid,
			&mut password,
			buffer.as_mut_ptr(),
			buffer.len(),
			&mut result,
		)
	};
	if status != 0 || result.is_null() || password.pw_name.is_null() {
		return None;
	}

	let name = unsafe { CStr::from_ptr(password.pw_name) };
	name.to_str().ok().map(str::to_string)
}

fn command_line(pid: u32) -> Option<String> {
	let bytes = fs::read(format!("/proc/{pid}/cmdline")).ok()?;
	if bytes.is_empty() {
		return None;
	}

	let mut parts = Vec::new();
	for chunk in bytes.split(|byte| *byte == 0) {
		if chunk.is_empty() {
			continue;
		}
		parts.push(String::from_utf8_lossy(chunk).into_owned());
	}

	if parts.is_empty() {
		return None;
	}

	Some(parts.join(" "))
}

fn clock_ticks() -> u64 {
	let value = unsafe { libc::sysconf(libc::_SC_CLK_TCK) };
	if value > 0 { value as u64 } else { 100 }
}

fn page_size() -> u64 {
	let value = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
	if value > 0 { value as u64 } else { 4096 }
}
