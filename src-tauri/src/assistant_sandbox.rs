//! Retired as a requirement (2026-11-29): agents now run with their own safety boundary; see
//! docs/specs/ai-native-agent-tools.md. Kept until it is decided whether Landlock stays as an
//! optional extra layer on Linux.
#![allow(dead_code)]
//! Restrict the entire agent process tree, not only tools routed through ACP.

use std::path::Path;
use std::process::Command;

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::ffi::CString;
    use std::fs::File;
    use std::io;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::{ffi::OsStrExt, process::CommandExt};

    const READ: u64 = (1 << 0) | (1 << 2) | (1 << 3);
    const ALL: u64 = (1 << 15) - 1;
    const RULE_PATH_BENEATH: u32 = 1;

    #[repr(C)]
    struct RulesetAttr {
        handled_access_fs: u64,
    }

    #[repr(C, packed)]
    struct PathAttr {
        allowed_access: u64,
        parent_fd: i32,
    }

    pub fn available() -> bool {
        // SAFETY: the version query takes no pointers and does not change process state.
        unsafe {
            libc::syscall(
                libc::SYS_landlock_create_ruleset,
                std::ptr::null::<u8>(),
                0,
                1,
            ) >= 3
        }
    }

    pub fn restrict(
        command: &mut Command,
        writable: &Path,
        readable: &[std::path::PathBuf],
    ) -> io::Result<()> {
        if !available() {
            return Err(io::Error::other(
                "Linux Landlock ABI 3 or newer is required for AI assistance",
            ));
        }
        let attr = RulesetAttr {
            handled_access_fs: ALL,
        };
        // SAFETY: attr is a valid ruleset attribute with its exact ABI size.
        let raw = unsafe {
            libc::syscall(
                libc::SYS_landlock_create_ruleset,
                &attr,
                std::mem::size_of_val(&attr),
                0,
            )
        };
        if raw < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: a successful create_ruleset returns a new owned file descriptor.
        let ruleset = unsafe { File::from_raw_fd(raw as i32) };
        add_rule(&ruleset, writable, ALL)?;
        for path in readable {
            if path.exists() {
                add_rule(&ruleset, path, READ)?;
            }
        }
        // Runtimes use /dev/null for logging and stdin; no other device writes are allowed.
        add_rule(
            &ruleset,
            Path::new("/dev/null"),
            (1 << 1) | (1 << 2) | (1 << 14),
        )?;
        // SAFETY: the closure only makes async-signal-safe syscalls between fork and exec.
        // The owned ruleset stays alive in the closure until after restrict_self.
        unsafe {
            command.pre_exec(move || {
                if libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 {
                    return Err(io::Error::last_os_error());
                }
                if libc::syscall(libc::SYS_landlock_restrict_self, ruleset.as_raw_fd(), 0) != 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        Ok(())
    }

    fn add_rule(ruleset: &File, path: &Path, access: u64) -> io::Result<()> {
        let cpath = CString::new(path.as_os_str().as_bytes()).map_err(io::Error::other)?;
        // SAFETY: cpath is NUL terminated; open returns a new owned descriptor.
        let fd = unsafe { libc::open(cpath.as_ptr(), libc::O_PATH | libc::O_CLOEXEC) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: fd came from a successful open and has one owner.
        let parent = unsafe { File::from_raw_fd(fd) };
        let allowed_access = if path.is_dir() {
            access
        } else {
            access & !((1 << 3) | (0x3ff << 4))
        };
        let attr = PathAttr {
            allowed_access,
            parent_fd: parent.as_raw_fd(),
        };
        // SAFETY: descriptors and the packed path attribute match the Landlock ABI.
        let result = unsafe {
            libc::syscall(
                libc::SYS_landlock_add_rule,
                ruleset.as_raw_fd(),
                RULE_PATH_BENEATH,
                &attr,
                0,
            )
        };
        if result < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

pub fn available() -> bool {
    #[cfg(target_os = "linux")]
    {
        linux::available()
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

pub fn restrict(
    command: &mut Command,
    writable: &Path,
    readable: &[std::path::PathBuf],
) -> std::io::Result<()> {
    #[cfg(target_os = "linux")]
    {
        linux::restrict(command, writable, readable)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (command, writable, readable);
        Err(std::io::Error::other(
            "AI assistance currently requires Linux Landlock",
        ))
    }
}

pub fn platform_reads() -> Vec<std::path::PathBuf> {
    let mut paths = [
        "/usr",
        "/bin",
        "/lib",
        "/lib64",
        "/etc",
        "/proc",
        "/sys/devices/system/cpu",
        "/dev/urandom",
        "/dev/random",
    ]
    .map(std::path::PathBuf::from)
    .to_vec();
    // Resolver and certificate files can point outside /etc (e.g. /run).
    // Grant those exact targets, without exposing the rest of those directories.
    for path in [
        "/etc/resolv.conf",
        "/etc/hosts",
        "/etc/ssl/certs/ca-certificates.crt",
    ] {
        if let Ok(target) = std::fs::canonicalize(path) {
            paths.push(target);
        }
    }
    paths
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn agent_children_cannot_read_or_overwrite_notes_outside_their_runtime() {
        assert!(
            available(),
            "Landlock support is required to validate the assistant sandbox"
        );
        let directory = tempfile::tempdir().unwrap();
        let runtime = directory.path().join("runtime");
        std::fs::create_dir(&runtime).unwrap();
        let note = directory.path().join("note.md");
        std::fs::write(&note, "original").unwrap();
        let mut command = Command::new("/bin/sh");
        command
            .arg("-c")
            .arg("cat \"$1\"; printf changed > \"$1\"; printf private > \"$2\"")
            .arg("sh")
            .arg(&note)
            .arg(runtime.join("draft"));
        restrict(&mut command, &runtime, &platform_reads()).unwrap();
        let result = command.output().unwrap();
        assert!(!String::from_utf8_lossy(&result.stdout).contains("original"));
        assert_eq!(std::fs::read_to_string(note).unwrap(), "original");
        assert_eq!(
            std::fs::read_to_string(runtime.join("draft")).unwrap(),
            "private"
        );
    }
}
