//! Estructuras del snapshot que viaja al servidor.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessPayload {
	pub user: String,
	pub pid: u32,
	pub pct: f64,
	pub command: String,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ProcessesPayload {
	Pct {
		cpu: Vec<ProcessPayload>,
		ram: Vec<ProcessPayload>,
	},
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotPayload {
	pub reachable: bool,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub error: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub uptime_sec: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub cores: Option<u32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub load1: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub load5: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub procs_running: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub procs_total: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub cpu_busy: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub cpu_user: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub cpu_system: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub cpu_iowait: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub mem_total_mb: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub mem_used_mb: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub swap_total_mb: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub swap_used_mb: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub disk_total_mb: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub disk_used_mb: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub tcp_total: Option<u64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub tcp_established: Option<u64>,
	pub processes: ProcessesPayload,
}
