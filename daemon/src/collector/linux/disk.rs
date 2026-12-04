//! Discos locales reales desde `/proc/self/mounts` y `statvfs`.
//!
//! Se excluyen los sistemas de ficheros pseudo, de red y los montajes FUSE
//! (que incluyen sshfs y ntfs-3g), y se deduplica por `st_dev` para no contar
//! dos veces bind mounts ni subvolumenes del mismo dispositivo.

use std::{
	collections::HashSet,
	ffi::CString,
	fs,
	os::unix::fs::MetadataExt,
};

const MIB: u64 = 1024 * 1024;

/// Pseudo sistemas de ficheros y sistemas de red que no representan disco
/// local. `squashfs` se excluye porque suele ser la imagen de un snap montada
/// desde el propio disco y duplicaria el uso.
const SKIP_FSTYPES: &[&str] = &[
	"proc",
	"sysfs",
	"devtmpfs",
	"devpts",
	"tmpfs",
	"ramfs",
	"cgroup",
	"cgroup2",
	"pstore",
	"bpf",
	"tracefs",
	"debugfs",
	"securityfs",
	"configfs",
	"fusectl",
	"mqueue",
	"hugetlbfs",
	"autofs",
	"binfmt_misc",
	"rpc_pipefs",
	"nsfs",
	"efivarfs",
	"squashfs",
	"nfs",
	"nfs4",
	"cifs",
	"smb3",
	"sshfs",
	"9p",
	"ceph",
	"glusterfs",
	"afs",
];

fn is_skipped(fstype: &str) -> bool {
	SKIP_FSTYPES.contains(&fstype) || fstype.starts_with("fuse.")
}

/// Deshace los escapes octales que usa `/proc/mounts` (`\040` = espacio).
fn unescape(value: &str) -> String {
	let bytes = value.as_bytes();
	let mut result = Vec::with_capacity(bytes.len());
	let mut index = 0;

	while index < bytes.len() {
		if bytes[index] == b'\\' && index + 3 < bytes.len() {
			let octal = &value[index + 1..index + 4];
			if let Ok(code) = u8::from_str_radix(octal, 8) {
				result.push(code);
				index += 4;
				continue;
			}
		}
		result.push(bytes[index]);
		index += 1;
	}

	String::from_utf8_lossy(&result).into_owned()
}

pub fn read() -> Result<(u64, u64), String> {
	let mounts = fs::read_to_string("/proc/self/mounts")
		.map_err(|error| format!("no se pudo leer /proc/self/mounts: {error}"))?;

	let mut seen = HashSet::new();
	let mut total_bytes = 0u64;
	let mut free_bytes = 0u64;

	for line in mounts.lines() {
		let mut fields = line.split_whitespace();
		let Some(_device) = fields.next() else {
			continue;
		};
		let Some(mount_point) = fields.next() else {
			continue;
		};
		let Some(fstype) = fields.next() else {
			continue;
		};

		if is_skipped(fstype) {
			continue;
		}

		let mount_point = unescape(mount_point);
		let Ok(metadata) = fs::metadata(&mount_point) else {
			continue;
		};
		if !seen.insert(metadata.dev()) {
			continue;
		}

		let Ok(path) = CString::new(mount_point) else {
			continue;
		};
		let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
		if unsafe { libc::statvfs(path.as_ptr(), &mut stats) } != 0 {
			continue;
		}

		let block_size = if stats.f_frsize > 0 {
			stats.f_frsize
		} else {
			stats.f_bsize
		} as u64;
		total_bytes += stats.f_blocks as u64 * block_size;
		free_bytes += stats.f_bfree as u64 * block_size;
	}

	Ok((
		total_bytes / MIB,
		total_bytes.saturating_sub(free_bytes) / MIB,
	))
}
