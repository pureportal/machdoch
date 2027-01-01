use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
#[cfg(windows)]
use windows::Win32::Foundation::ERROR_SHARING_VIOLATION;

const LOCK_SUFFIX: &str = ".machdoch.lock";
const OWNER_DIRECTORY_PREFIX: &str = "owner.";
const OWNER_FILE_NAME: &str = "owner.json";
const LOCK_RETRY_DELAY: Duration = Duration::from_millis(20);
const LOCK_TIMEOUT: Duration = Duration::from_secs(10);
const LOCK_CLEANUP_RETRY_TIMEOUT: Duration = Duration::from_secs(2);
const DEFERRED_RELEASE_RETRY_DELAY: Duration = Duration::from_secs(1);
const STALE_LOCK_AGE: Duration = Duration::from_secs(120);
const PROCESS_START_TOLERANCE: Duration = Duration::from_secs(5);
static TOKEN_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct FileLockOwner {
    token: String,
    pid: u32,
    #[serde(
        rename = "acquiredAt",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    acquired_at: Option<String>,
}

#[derive(Debug)]
struct ObservedFileLockOwner {
    owner: FileLockOwner,
    path: PathBuf,
}

trait LockRuntime {
    fn now(&self) -> SystemTime;
    fn is_process_alive(&self, pid: u32) -> bool;
    fn process_started_at(&self, pid: u32) -> Option<SystemTime>;
    fn elapsed(&self, started: std::time::Instant) -> Duration;
    fn sleep(&self, duration: Duration);
}

struct SystemLockRuntime;

impl LockRuntime for SystemLockRuntime {
    fn now(&self) -> SystemTime {
        SystemTime::now()
    }

    fn is_process_alive(&self, pid: u32) -> bool {
        process_is_alive(pid)
    }

    fn process_started_at(&self, pid: u32) -> Option<SystemTime> {
        let pid = Pid::from_u32(pid);
        let mut system = System::new();
        system.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[pid]),
            true,
            ProcessRefreshKind::nothing(),
        );
        system
            .process(pid)
            .map(|process| UNIX_EPOCH + Duration::from_secs(process.start_time()))
    }

    fn elapsed(&self, started: std::time::Instant) -> Duration {
        started.elapsed()
    }

    fn sleep(&self, duration: Duration) {
        thread::sleep(duration);
    }
}

/// Cross-process lock shared with the Node runtime. Both implementations use
/// an atomically-created sibling directory named `<destination>.machdoch.lock`
/// containing the same owner metadata shape.
pub(crate) struct CooperativeFileLock {
    path: PathBuf,
    token: String,
}

impl Drop for CooperativeFileLock {
    fn drop(&mut self) {
        if release_owned_lock(&self.path, &self.token).is_err() {
            release_owned_lock_in_background(self.path.clone(), self.token.clone());
        }
    }
}

fn lock_path(destination: &Path) -> PathBuf {
    PathBuf::from(format!("{}{}", destination.to_string_lossy(), LOCK_SUFFIX))
}

fn owner_path(path: &Path) -> PathBuf {
    path.join(OWNER_FILE_NAME)
}

fn owner_directory_path(path: &Path, token: &str) -> PathBuf {
    path.join(format!("{OWNER_DIRECTORY_PREFIX}{token}"))
}

fn is_transient_file_error(error: &io::Error) -> bool {
    #[cfg(windows)]
    if error.raw_os_error() == Some(ERROR_SHARING_VIOLATION.0 as i32) {
        return true;
    }
    matches!(
        error.kind(),
        io::ErrorKind::PermissionDenied | io::ErrorKind::ResourceBusy
    )
}

fn create_token() -> String {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let sequence = TOKEN_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    format!("{}-{timestamp}-{sequence}", std::process::id())
}

fn load_observed_owner(path: &Path) -> Option<ObservedFileLockOwner> {
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            if !file_type.is_dir() || !name.starts_with(OWNER_DIRECTORY_PREFIX) {
                continue;
            }

            let Some(token) = name.strip_prefix(OWNER_DIRECTORY_PREFIX) else {
                continue;
            };
            let owner_path = entry.path();
            let Ok(raw) = fs::read_to_string(owner_path.join(OWNER_FILE_NAME)) else {
                continue;
            };
            let Ok(owner) = serde_json::from_str::<FileLockOwner>(&raw) else {
                continue;
            };
            if owner.token == token && owner.pid != 0 {
                return Some(ObservedFileLockOwner {
                    owner,
                    path: owner_path,
                });
            }
        }
    }

    None
}

#[cfg(windows)]
fn process_is_alive(pid: u32) -> bool {
    use windows::Win32::{
        Foundation::{CloseHandle, E_INVALIDARG},
        System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    };

    unsafe {
        match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            Ok(handle) => {
                let mut exit_code = 0_u32;
                let alive = GetExitCodeProcess(handle, &mut exit_code).is_err() || exit_code == 259;
                let _ = CloseHandle(handle);
                alive
            }
            Err(error) => error.code() != E_INVALIDARG,
        }
    }
}

#[cfg(unix)]
fn process_is_alive(pid: u32) -> bool {
    unsafe extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }

    let result = unsafe { kill(pid as i32, 0) };
    result == 0 || io::Error::last_os_error().raw_os_error() != Some(3)
}

#[cfg(not(any(unix, windows)))]
fn process_is_alive(_pid: u32) -> bool {
    true
}

fn is_owner_running(owner: &FileLockOwner, runtime: &impl LockRuntime) -> bool {
    if !runtime.is_process_alive(owner.pid) {
        return false;
    }
    let Some(acquired_at) = owner
        .acquired_at
        .as_deref()
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .map(SystemTime::from)
    else {
        return true;
    };
    if runtime
        .now()
        .duration_since(acquired_at)
        .map_or(true, |age| age < STALE_LOCK_AGE)
    {
        return true;
    }

    runtime
        .process_started_at(owner.pid)
        .is_none_or(|started_at| started_at <= acquired_at + PROCESS_START_TOLERANCE)
}

fn create_quarantine_path(path: &Path, token: &str) -> PathBuf {
    PathBuf::from(format!(
        "{}.quarantine.{}.{}.{}",
        path.to_string_lossy(),
        std::process::id(),
        token,
        create_token()
    ))
}

fn is_path_stale(path: &Path, runtime: &impl LockRuntime) -> bool {
    fs::metadata(path)
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .and_then(|modified| runtime.now().duration_since(modified).ok())
        .is_some_and(|age| age >= STALE_LOCK_AGE)
}

fn remove_directory_tree(path: &Path, runtime: &impl LockRuntime) -> io::Result<()> {
    let started = std::time::Instant::now();

    loop {
        match fs::remove_dir_all(path) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error)
                if (error.kind() == io::ErrorKind::DirectoryNotEmpty
                    || is_transient_file_error(&error))
                    && runtime.elapsed(started) < LOCK_CLEANUP_RETRY_TIMEOUT =>
            {
                runtime.sleep(LOCK_RETRY_DELAY);
            }
            Err(error) => return Err(error),
        }
    }
}

fn cleanup_quarantined_owner(
    lock_path: &Path,
    quarantine_path: &Path,
    runtime: &impl LockRuntime,
) -> io::Result<()> {
    // This is deliberately non-recursive: a successor may have installed its
    // own token directory after this owner was quarantined.
    let canonical_result =
        remove_empty_lock_directory_with_runtime(lock_path, runtime, |path| fs::remove_dir(path));
    let quarantine_result = remove_directory_tree(quarantine_path, runtime);

    canonical_result?;
    quarantine_result
}

fn remove_empty_lock_directory_with_runtime(
    path: &Path,
    runtime: &impl LockRuntime,
    mut remove_directory: impl FnMut(&Path) -> io::Result<()>,
) -> io::Result<()> {
    let started = std::time::Instant::now();

    loop {
        match remove_directory(path) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) if error.kind() == io::ErrorKind::DirectoryNotEmpty => return Ok(()),
            Err(error)
                if is_transient_file_error(&error)
                    && runtime.elapsed(started) < LOCK_CLEANUP_RETRY_TIMEOUT =>
            {
                runtime.sleep(LOCK_RETRY_DELAY);
            }
            Err(error) => return Err(error),
        }
    }
}

fn create_owned_directory_candidate(target: &Path, token: &str) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(format!(
        "{}.candidate.{}.{}.{}",
        target.to_string_lossy(),
        std::process::id(),
        token,
        create_token()
    ));
    fs::create_dir(&candidate).map_err(|error| {
        format!(
            "Failed to create configuration lock candidate {}: {error}",
            candidate.display()
        )
    })?;
    let owner = FileLockOwner {
        token: token.to_string(),
        pid: std::process::id(),
        acquired_at: Some(Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)),
    };
    let raw = serde_json::to_vec(&owner)
        .map_err(|error| format!("Failed to serialize configuration lock owner: {error}"))?;
    let owner_directory = owner_directory_path(&candidate, token);
    if let Err(error) =
        fs::create_dir(&owner_directory).and_then(|()| fs::write(owner_path(&owner_directory), raw))
    {
        let _ = fs::remove_dir_all(&candidate);
        return Err(format!(
            "Failed to record configuration lock candidate {}: {error}",
            candidate.display()
        ));
    }
    Ok(candidate)
}

fn cleanup_stale_candidates(path: &Path, runtime: &impl LockRuntime) {
    let Some(parent) = path.parent() else {
        return;
    };
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    let candidate_marker = format!("{LOCK_SUFFIX}.candidate.");
    let quarantine_marker = format!("{LOCK_SUFFIX}.quarantine.");

    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        if name.contains(&quarantine_marker) {
            if is_path_stale(&entry.path(), runtime) {
                let _ = remove_directory_tree(&entry.path(), runtime);
            }
            continue;
        }
        if !name.contains(&candidate_marker) {
            continue;
        }

        let candidate = entry.path();
        let owner = load_observed_owner(&candidate);
        let metadata_path = owner
            .as_ref()
            .map(|observed| owner_path(&observed.path))
            .unwrap_or_else(|| candidate.clone());
        if !is_path_stale(&metadata_path, runtime) {
            continue;
        }
        if owner
            .as_ref()
            .is_some_and(|observed| is_owner_running(&observed.owner, runtime))
        {
            continue;
        }

        let _ = remove_directory_tree(&candidate, runtime);
    }
}

fn quarantine_abandoned_lock(path: &Path, runtime: &impl LockRuntime) -> Result<(), String> {
    let Some(observed) = load_observed_owner(path) else {
        if let Ok(entries) = fs::read_dir(path) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let Some(name) = name.to_str() else {
                    continue;
                };
                let Ok(file_type) = entry.file_type() else {
                    continue;
                };
                if !file_type.is_dir() || !name.starts_with(OWNER_DIRECTORY_PREFIX) {
                    continue;
                }

                let stale_path = entry.path();
                let owner_file = owner_path(&stale_path);
                let metadata_path = if owner_file.exists() {
                    owner_file
                } else {
                    stale_path.clone()
                };
                if !is_path_stale(&metadata_path, runtime) {
                    continue;
                }

                let token = name
                    .strip_prefix(OWNER_DIRECTORY_PREFIX)
                    .expect("token owner prefix was checked");
                let quarantine_path = create_quarantine_path(path, token);
                match fs::rename(&stale_path, &quarantine_path) {
                    Ok(()) => {
                        cleanup_quarantined_owner(path, &quarantine_path, runtime).map_err(
                            |error| {
                                format!(
                                "Failed to remove malformed stale configuration lock {}: {error}",
                                quarantine_path.display()
                            )
                            },
                        )?;
                    }
                    Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                    Err(error) if is_transient_file_error(&error) => {}
                    Err(error) => {
                        return Err(format!(
                            "Failed to quarantine malformed stale configuration lock {}: {error}",
                            stale_path.display()
                        ));
                    }
                }
            }
        }

        if is_path_stale(path, runtime) {
            // Non-recursive removal reaps only a genuinely empty abandoned
            // lock and preserves any unrecognized user data.
            let _ = fs::remove_dir(path);
        }
        return Ok(());
    };
    if is_owner_running(&observed.owner, runtime) {
        return Ok(());
    }

    let quarantine_path = create_quarantine_path(path, &observed.owner.token);
    match fs::rename(&observed.path, &quarantine_path) {
        Ok(()) => {
            cleanup_quarantined_owner(path, &quarantine_path, runtime).map_err(|error| {
                format!(
                    "Failed to remove stale configuration lock {}: {error}",
                    quarantine_path.display()
                )
            })?;
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => {
            let still_same_owner = load_observed_owner(path).is_some_and(|current| {
                current.owner.token == observed.owner.token
                    && current.owner.pid == observed.owner.pid
            });
            if !still_same_owner {
                return Ok(());
            }
            if is_transient_file_error(&error) {
                // Windows can report access denied while the winning rename is
                // still being finalized. Defer to the acquisition retry loop.
                return Ok(());
            }
            return Err(format!(
                "Failed to quarantine stale configuration lock {}: {error}",
                path.display()
            ));
        }
    }

    Ok(())
}

fn release_owned_lock(path: &Path, token: &str) -> Result<(), String> {
    release_owned_lock_with_runtime(path, token, &SystemLockRuntime, |source, target| {
        fs::rename(source, target)
    })
}

/// A lock left behind by a live process is never reclaimed by its contenders,
/// so a release blocked by an antivirus or indexing scan has to be finished.
fn release_owned_lock_in_background(path: PathBuf, token: String) {
    let _ = thread::Builder::new()
        .name("file-lock-release".to_string())
        .spawn(move || {
            while release_owned_lock(&path, &token).is_err() {
                thread::sleep(DEFERRED_RELEASE_RETRY_DELAY);
            }
        });
}

/// The token-named owner directory alone identifies the lock to release. Its
/// metadata may be temporarily unreadable while another program scans it.
fn release_owned_lock_with_runtime(
    path: &Path,
    token: &str,
    runtime: &impl LockRuntime,
    mut rename_owner: impl FnMut(&Path, &Path) -> io::Result<()>,
) -> Result<(), String> {
    let owner_directory = owner_directory_path(path, token);
    let quarantine_path = create_quarantine_path(path, token);
    let started = std::time::Instant::now();

    loop {
        match rename_owner(&owner_directory, &quarantine_path) {
            Ok(()) => {
                return cleanup_quarantined_owner(path, &quarantine_path, runtime).map_err(
                    |error| {
                        format!(
                            "Failed to remove released configuration lock {}: {error}",
                            quarantine_path.display()
                        )
                    },
                );
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return remove_empty_lock_directory_with_runtime(path, runtime, |path| {
                    fs::remove_dir(path)
                })
                .map_err(|error| {
                    format!(
                        "Failed to remove released configuration lock {}: {error}",
                        path.display()
                    )
                });
            }
            Err(_) if runtime.elapsed(started) < LOCK_CLEANUP_RETRY_TIMEOUT => {
                runtime.sleep(LOCK_RETRY_DELAY);
            }
            Err(error) => {
                return Err(format!(
                    "Failed to release configuration lock {}: {error}",
                    path.display()
                ));
            }
        }
    }
}

pub(crate) fn acquire_cooperative_file_lock(
    destination: &Path,
) -> Result<CooperativeFileLock, String> {
    acquire_cooperative_file_lock_with_runtime(destination, &SystemLockRuntime)
}

fn acquire_cooperative_file_lock_with_runtime(
    destination: &Path,
    runtime: &impl LockRuntime,
) -> Result<CooperativeFileLock, String> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Failed to create {}: {error}", parent.display()))?;
    }

    let path = lock_path(destination);
    cleanup_stale_candidates(&path, runtime);
    let token = create_token();
    let candidate = create_owned_directory_candidate(&path, &token)?;
    let started = std::time::Instant::now();

    let acquired = (|| -> Result<(), String> {
        loop {
            match fs::rename(&candidate, &path) {
                Ok(()) => return Ok(()),
                Err(_error) if candidate.exists() => {
                    if path.exists() {
                        quarantine_abandoned_lock(&path, runtime)?;
                    }

                    if runtime.elapsed(started) >= LOCK_TIMEOUT {
                        return Err(format!(
                            "Timed out waiting for configuration lock {}.",
                            path.display()
                        ));
                    }

                    runtime.sleep(LOCK_RETRY_DELAY);
                }
                Err(error) => {
                    return Err(format!(
                        "Failed to acquire configuration lock {}: {error}",
                        path.display()
                    ));
                }
            }
        }
    })();

    if acquired.is_err() {
        let _ = fs::remove_dir_all(&candidate);
    }
    acquired?;

    Ok(CooperativeFileLock { path, token })
}

pub(crate) fn with_cooperative_file_lock<T, E>(
    destination: &Path,
    operation: impl FnOnce() -> Result<T, E>,
) -> Result<T, E>
where
    E: From<String>,
{
    let _lock = acquire_cooperative_file_lock(destination).map_err(E::from)?;
    operation()
}

#[cfg(test)]
mod tests {
    use std::{
        fs::{self, FileTimes, OpenOptions},
        sync::{
            atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
            Arc,
        },
        thread,
        time::{Duration, Instant, SystemTime},
    };

    use super::*;

    struct TestLockRuntime {
        now: SystemTime,
        elapsed_millis: AtomicU64,
        processes_alive: AtomicBool,
        process_started_at: Option<SystemTime>,
    }

    impl TestLockRuntime {
        fn new(now: SystemTime, processes_alive: bool) -> Self {
            Self {
                now,
                elapsed_millis: AtomicU64::new(0),
                processes_alive: AtomicBool::new(processes_alive),
                process_started_at: None,
            }
        }
    }

    impl LockRuntime for TestLockRuntime {
        fn now(&self) -> SystemTime {
            self.now
        }

        fn is_process_alive(&self, _pid: u32) -> bool {
            self.processes_alive.load(Ordering::SeqCst)
        }

        fn process_started_at(&self, _pid: u32) -> Option<SystemTime> {
            self.process_started_at
        }

        fn elapsed(&self, _started: Instant) -> Duration {
            Duration::from_millis(self.elapsed_millis.load(Ordering::SeqCst))
        }

        fn sleep(&self, duration: Duration) {
            // Advance at least one second so production's ten-second timeout is
            // exercised in a bounded number of filesystem retries.
            let millis = duration.as_millis().max(1_000) as u64;
            self.elapsed_millis.fetch_add(millis, Ordering::SeqCst);
        }
    }

    fn test_destination() -> (PathBuf, PathBuf) {
        let unique = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .expect("system time should be valid")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("machdoch-lock-{unique}"));
        fs::create_dir_all(&directory).expect("test directory should exist");
        (directory.join("config.json"), directory)
    }

    #[test]
    fn serializes_operations_for_the_same_destination() {
        let (destination, directory) = test_destination();
        let first =
            acquire_cooperative_file_lock(&destination).expect("first lock should be acquired");
        assert!(lock_path(&destination).is_dir());
        drop(first);
        let second = acquire_cooperative_file_lock(&destination)
            .expect("released lock should be acquired again");
        drop(second);

        assert!(!lock_path(&destination).exists());
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn acquisition_reaps_stale_candidates_from_dead_processes() {
        let (destination, directory) = test_destination();
        let stale_candidate =
            directory.join("old-runtime.machdoch.lock.candidate.2000000000.dead-owner.abandoned");
        let owner_directory = stale_candidate.join("owner.dead-owner");
        fs::create_dir_all(&owner_directory).expect("stale candidate should be created");
        fs::write(
            owner_path(&owner_directory),
            serde_json::to_vec(&FileLockOwner {
                token: "dead-owner".to_string(),
                pid: 2_000_000_000,
                acquired_at: None,
            })
            .expect("stale candidate owner should serialize"),
        )
        .expect("stale candidate owner should write");
        let now = SystemTime::now();
        let owner_file = OpenOptions::new()
            .write(true)
            .open(owner_path(&owner_directory))
            .expect("stale candidate owner should open");
        owner_file
            .set_times(FileTimes::new().set_modified(now - Duration::from_secs(180)))
            .expect("stale candidate timestamp should update");
        drop(owner_file);
        let runtime = TestLockRuntime::new(now, false);

        let acquired = acquire_cooperative_file_lock_with_runtime(&destination, &runtime)
            .expect("lock acquisition should succeed");

        assert!(!stale_candidate.exists());
        drop(acquired);
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn acquisition_reaps_only_stale_quarantined_owners() {
        let (destination, directory) = test_destination();
        let quarantine = PathBuf::from(format!(
            "{}.quarantine.2000000000.dead-owner.interrupted",
            lock_path(&destination).display()
        ));
        fs::create_dir_all(quarantine.join("owner.dead-owner"))
            .expect("quarantined owner should be created");

        let recent = acquire_cooperative_file_lock_with_runtime(
            &destination,
            &TestLockRuntime::new(SystemTime::now(), true),
        )
        .expect("lock acquisition should succeed");
        drop(recent);
        assert!(quarantine.exists());

        let later = acquire_cooperative_file_lock_with_runtime(
            &destination,
            &TestLockRuntime::new(SystemTime::now() + Duration::from_secs(180), true),
        )
        .expect("lock acquisition should succeed");
        drop(later);
        assert!(!quarantine.exists());
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn stale_zero_pid_owner_is_treated_as_malformed() {
        let (destination, directory) = test_destination();
        let path = lock_path(&destination);
        let owner_directory = path.join("owner.invalid-pid");
        fs::create_dir_all(&owner_directory).expect("invalid owner directory should be created");
        fs::write(
            owner_path(&owner_directory),
            serde_json::to_vec(&FileLockOwner {
                token: "invalid-pid".to_string(),
                pid: 0,
                acquired_at: None,
            })
            .expect("invalid owner should serialize"),
        )
        .expect("invalid owner should write");
        let now = SystemTime::now();
        let owner_file = OpenOptions::new()
            .write(true)
            .open(owner_path(&owner_directory))
            .expect("invalid owner should open");
        owner_file
            .set_times(FileTimes::new().set_modified(now - Duration::from_secs(180)))
            .expect("invalid owner timestamp should update");
        drop(owner_file);
        let runtime = TestLockRuntime::new(now, true);

        let acquired = acquire_cooperative_file_lock_with_runtime(&destination, &runtime)
            .expect("malformed stale owner should be recovered");

        assert_ne!(
            load_observed_owner(&path)
                .expect("replacement owner should be observable")
                .owner
                .token,
            "invalid-pid"
        );
        drop(acquired);
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn release_retries_transient_rename_failures() {
        let (destination, directory) = test_destination();
        let lock = acquire_cooperative_file_lock(&destination).expect("lock should be acquired");
        let runtime = TestLockRuntime::new(SystemTime::now(), true);
        let attempts = AtomicUsize::new(0);

        release_owned_lock_with_runtime(&lock.path, &lock.token, &runtime, |source, target| {
            if attempts.fetch_add(1, Ordering::SeqCst) < 2 {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "simulated transient rename failure",
                ));
            }
            fs::rename(source, target)
        })
        .expect("transient release failure should be retried");

        assert_eq!(attempts.load(Ordering::SeqCst), 3);
        assert!(!lock.path.exists());
        drop(lock);
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[cfg(windows)]
    fn release_while_another_program_holds(
        select_path: impl FnOnce(&Path) -> PathBuf,
        duration: Duration,
    ) {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::FILE_FLAG_BACKUP_SEMANTICS;

        let (destination, directory) = test_destination();
        let lock = acquire_cooperative_file_lock(&destination).expect("lock should be acquired");
        let handle = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
            .open(select_path(&owner_directory_path(&lock.path, &lock.token)))
            .expect("lock owner should open exclusively");
        let holder = thread::spawn(move || {
            thread::sleep(duration);
            drop(handle);
        });

        drop(lock);
        holder.join().expect("exclusive handle should close");

        acquire_cooperative_file_lock(&destination)
            .expect("released lock should be acquired again");
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[cfg(windows)]
    #[test]
    fn release_succeeds_after_the_owner_file_was_unreadable() {
        release_while_another_program_holds(owner_path, Duration::from_millis(200));
    }

    #[cfg(windows)]
    #[test]
    fn release_succeeds_after_the_owner_directory_was_in_use() {
        release_while_another_program_holds(Path::to_path_buf, Duration::from_millis(200));
    }

    #[cfg(windows)]
    #[test]
    fn release_finishes_in_the_background_when_the_owner_stays_in_use() {
        release_while_another_program_holds(
            owner_path,
            LOCK_CLEANUP_RETRY_TIMEOUT + Duration::from_millis(500),
        );
    }

    #[test]
    fn release_does_not_remove_a_lock_owned_by_another_token() {
        let (destination, directory) = test_destination();
        let lock = acquire_cooperative_file_lock(&destination).expect("lock should be acquired");
        let replacement = owner_directory_path(&lock.path, "replacement");
        fs::rename(owner_directory_path(&lock.path, &lock.token), &replacement)
            .expect("owner should be replaced");
        fs::write(
            owner_path(&replacement),
            serde_json::to_vec(&FileLockOwner {
                token: "replacement".to_string(),
                pid: std::process::id(),
                acquired_at: None,
            })
            .expect("replacement owner should serialize"),
        )
        .expect("replacement owner should write");

        drop(lock);
        assert!(owner_path(&replacement).exists());

        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn quarantined_owner_cleanup_cannot_remove_a_successor_lock() {
        let (destination, directory) = test_destination();
        let path = lock_path(&destination);
        fs::create_dir(&path).expect("lock directory should be created");
        let old_owner = path.join("owner.old");
        fs::create_dir(&old_owner).expect("old owner directory should be created");
        fs::write(
            owner_path(&old_owner),
            serde_json::to_vec(&FileLockOwner {
                token: "old".to_string(),
                pid: std::process::id(),
                acquired_at: None,
            })
            .expect("old owner should serialize"),
        )
        .expect("old owner should write");
        let quarantine = create_quarantine_path(&path, "old");
        fs::rename(&old_owner, &quarantine).expect("old owner should be quarantined");

        let successor = path.join("owner.successor");
        fs::create_dir(&successor).expect("successor directory should be created");
        fs::write(
            owner_path(&successor),
            serde_json::to_vec(&FileLockOwner {
                token: "successor".to_string(),
                pid: std::process::id(),
                acquired_at: None,
            })
            .expect("successor should serialize"),
        )
        .expect("successor should write");

        cleanup_quarantined_owner(&path, &quarantine, &SystemLockRuntime)
            .expect("quarantined owner should be cleaned");

        assert!(path.is_dir(), "canonical successor lock must remain");
        assert_eq!(
            load_observed_owner(&path)
                .expect("successor owner should remain observable")
                .owner
                .token,
            "successor"
        );
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn canonical_lock_cleanup_retries_transient_remove_failures() {
        let (_destination, directory) = test_destination();
        let path = directory.join("config.json.machdoch.lock");
        fs::create_dir(&path).expect("empty lock directory should be created");
        let runtime = TestLockRuntime::new(SystemTime::now(), true);
        let attempts = AtomicUsize::new(0);

        remove_empty_lock_directory_with_runtime(&path, &runtime, |target| {
            if attempts.fetch_add(1, Ordering::SeqCst) < 2 {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "simulated transient remove failure",
                ));
            }
            fs::remove_dir(target)
        })
        .expect("transient empty-lock removal failure should be retried");

        assert_eq!(attempts.load(Ordering::SeqCst), 3);
        assert!(!path.exists());
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn deterministic_runtime_times_out_for_a_live_stale_owner_without_wall_clock_delay() {
        let (destination, directory) = test_destination();
        let path = lock_path(&destination);
        let owner_directory = path.join("owner.live");
        fs::create_dir_all(&owner_directory).expect("live owner directory should be created");
        fs::write(
            owner_path(&owner_directory),
            serde_json::to_vec(&FileLockOwner {
                token: "live".to_string(),
                pid: 42,
                acquired_at: None,
            })
            .expect("live owner should serialize"),
        )
        .expect("live owner should write");
        let now = SystemTime::now();
        let owner_file = OpenOptions::new()
            .write(true)
            .open(owner_path(&owner_directory))
            .expect("live owner should open");
        owner_file
            .set_times(FileTimes::new().set_modified(now - Duration::from_secs(180)))
            .expect("live owner timestamp should update");
        drop(owner_file);
        let runtime = TestLockRuntime::new(now, true);

        let error = acquire_cooperative_file_lock_with_runtime(&destination, &runtime)
            .err()
            .expect("a live owner should cause timeout");

        assert!(error.contains("Timed out waiting for configuration lock"));
        assert!(runtime.elapsed_millis.load(Ordering::SeqCst) >= LOCK_TIMEOUT.as_millis() as u64);
        assert_eq!(
            load_observed_owner(&path)
                .expect("live owner must remain")
                .owner
                .token,
            "live"
        );
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn deterministic_runtime_recovers_a_dead_owner_without_waiting_for_staleness() {
        let (destination, directory) = test_destination();
        let path = lock_path(&destination);
        let owner_directory = path.join("owner.dead");
        fs::create_dir_all(&owner_directory).expect("dead owner directory should be created");
        fs::write(
            owner_path(&owner_directory),
            serde_json::to_vec(&FileLockOwner {
                token: "dead".to_string(),
                pid: 42,
                acquired_at: None,
            })
            .expect("dead owner should serialize"),
        )
        .expect("dead owner should write");
        let now = SystemTime::now();
        let owner_file = OpenOptions::new()
            .write(true)
            .open(owner_path(&owner_directory))
            .expect("dead owner should open");
        owner_file
            .set_times(FileTimes::new().set_modified(now - Duration::from_millis(84_681)))
            .expect("dead owner timestamp should update");
        drop(owner_file);
        let runtime = TestLockRuntime::new(now, false);

        let acquired = acquire_cooperative_file_lock_with_runtime(&destination, &runtime)
            .expect("recent dead owner should be recovered");
        assert!(runtime.elapsed_millis.load(Ordering::SeqCst) < LOCK_TIMEOUT.as_millis() as u64);
        assert_ne!(
            load_observed_owner(&path)
                .expect("new owner should be observable")
                .owner
                .token,
            "dead"
        );
        drop(acquired);

        assert!(!path.exists());
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    fn acquire_over_live_pid_owner(process_started_ago: Duration) -> (Result<(), String>, String) {
        let (destination, directory) = test_destination();
        let path = lock_path(&destination);
        let owner_directory = path.join("owner.previous");
        fs::create_dir_all(&owner_directory).expect("owner directory should be created");
        let now = SystemTime::now();
        fs::write(
            owner_path(&owner_directory),
            serde_json::to_vec(&FileLockOwner {
                token: "previous".to_string(),
                pid: 42,
                acquired_at: Some(
                    DateTime::<Utc>::from(now - Duration::from_secs(3_600))
                        .to_rfc3339_opts(SecondsFormat::Millis, true),
                ),
            })
            .expect("owner should serialize"),
        )
        .expect("owner should write");
        let runtime = TestLockRuntime {
            process_started_at: Some(now - process_started_ago),
            ..TestLockRuntime::new(now, true)
        };

        let result = acquire_cooperative_file_lock_with_runtime(&destination, &runtime).map(drop);
        let remaining_token = load_observed_owner(&path)
            .map(|observed| observed.owner.token)
            .unwrap_or_default();
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
        (result, remaining_token)
    }

    #[test]
    fn recovers_a_lock_whose_pid_was_reused_after_acquisition() {
        let (result, remaining_token) = acquire_over_live_pid_owner(Duration::from_secs(600));

        result.expect("lock with a reused pid should be recovered");
        assert_eq!(remaining_token, "");
    }

    #[test]
    fn keeps_a_long_held_lock_whose_owner_started_before_acquisition() {
        let (result, remaining_token) = acquire_over_live_pid_owner(Duration::from_secs(7_200));

        assert!(result
            .expect_err("a genuine owner should cause timeout")
            .contains("Timed out waiting for configuration lock"));
        assert_eq!(remaining_token, "previous");
    }

    #[test]
    fn serializes_two_contenders_recovering_the_same_recent_dead_owner() {
        let (destination, directory) = test_destination();
        let path = lock_path(&destination);
        fs::create_dir(&path).expect("stale lock directory should be created");
        let owner_directory = path.join("owner.dead-owner");
        fs::create_dir(&owner_directory).expect("stale owner directory should be created");
        fs::write(
            owner_path(&owner_directory),
            serde_json::to_vec(&FileLockOwner {
                token: "dead-owner".to_string(),
                pid: 2_000_000_000,
                acquired_at: None,
            })
            .expect("stale owner should serialize"),
        )
        .expect("stale owner should write");
        let active = Arc::new(AtomicUsize::new(0));
        let max_active = Arc::new(AtomicUsize::new(0));
        let handles = (0..2)
            .map(|_| {
                let destination = destination.clone();
                let active = Arc::clone(&active);
                let max_active = Arc::clone(&max_active);
                thread::spawn(move || {
                    with_cooperative_file_lock(&destination, || {
                        let current = active.fetch_add(1, Ordering::SeqCst) + 1;
                        max_active.fetch_max(current, Ordering::SeqCst);
                        thread::sleep(Duration::from_millis(30));
                        active.fetch_sub(1, Ordering::SeqCst);
                        Ok::<(), String>(())
                    })
                })
            })
            .collect::<Vec<_>>();

        for handle in handles {
            handle
                .join()
                .expect("lock contender should not panic")
                .expect("lock contender should complete");
        }

        assert_eq!(max_active.load(Ordering::SeqCst), 1);
        assert!(!path.exists());
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn preserves_recent_incomplete_owner_metadata() {
        let (destination, directory) = test_destination();
        let path = lock_path(&destination);
        let owner_directory = path.join("owner.incomplete");
        fs::create_dir_all(&owner_directory).expect("owner directory should be created");
        fs::write(owner_path(&owner_directory), []).expect("incomplete owner should be written");
        let runtime = TestLockRuntime::new(SystemTime::now(), false);

        let error = acquire_cooperative_file_lock_with_runtime(&destination, &runtime)
            .err()
            .expect("incomplete metadata should retain its grace period");

        assert!(error.contains("Timed out waiting for configuration lock"));
        assert!(owner_path(&owner_directory).exists());
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }

    #[test]
    fn distinguishes_a_running_process_from_a_missing_process() {
        assert!(process_is_alive(std::process::id()));
        assert!(!process_is_alive(2_000_000_000));
    }

    #[test]
    fn reports_the_start_time_of_a_running_process() {
        let started_at = SystemLockRuntime
            .process_started_at(std::process::id())
            .expect("current process start time should be available");

        assert!(started_at <= SystemTime::now());
        assert!(SystemTime::now().duration_since(started_at).unwrap() < Duration::from_secs(3_600));
    }

    #[test]
    fn recovers_a_stale_token_directory_with_truncated_owner_metadata() {
        let (destination, directory) = test_destination();
        let path = lock_path(&destination);
        fs::create_dir(&path).expect("stale lock directory should be created");
        let owner_directory = path.join("owner.truncated-owner");
        fs::create_dir(&owner_directory).expect("stale owner directory should be created");
        fs::write(owner_path(&owner_directory), []).expect("truncated owner should be written");
        let owner_file = OpenOptions::new()
            .write(true)
            .open(owner_path(&owner_directory))
            .expect("truncated owner should open");
        owner_file
            .set_times(FileTimes::new().set_modified(SystemTime::now() - Duration::from_secs(180)))
            .expect("stale owner timestamp should update");
        drop(owner_file);

        with_cooperative_file_lock(&destination, || Ok::<(), String>(()))
            .expect("truncated stale lock should be recovered");

        assert!(!path.exists());
        remove_directory_tree(&directory, &SystemLockRuntime)
            .expect("test directory should be removable");
    }
}
