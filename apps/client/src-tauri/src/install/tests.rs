use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use sha2::{Digest, Sha256};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

use super::{
    manager::{Config, Manager},
    manifest::{ArchiveEntry, ComponentSpec, EntryMethod, FileSpec, Group, License, Manifest},
    store::FileState,
    transfer::part_path,
};
use crate::test_directory::TestDirectory;

#[derive(Clone)]
struct Server {
    address: String,
    files: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    ranges: Arc<AtomicBool>,
    delay_micros: Arc<AtomicU64>,
    fail_next: Arc<AtomicU64>,
    requests: Arc<Mutex<Vec<(String, Option<String>)>>>,
}

impl Server {
    async fn start(runtime: &tokio::runtime::Handle) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let server = Self {
            address: format!("http://{}", listener.local_addr().unwrap()),
            files: Arc::default(),
            ranges: Arc::new(AtomicBool::new(true)),
            delay_micros: Arc::new(AtomicU64::new(0)),
            fail_next: Arc::new(AtomicU64::new(0)),
            requests: Arc::default(),
        };
        let state = server.clone();
        runtime.spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else { return };
                let state = state.clone();
                tokio::spawn(async move {
                    let mut request = Vec::new();
                    while !request.windows(4).any(|window| window == b"\r\n\r\n") {
                        let mut buffer = [0; 1024];
                        match stream.read(&mut buffer).await {
                            Ok(0) | Err(_) => return,
                            Ok(count) => request.extend_from_slice(&buffer[..count]),
                        }
                    }
                    let text = String::from_utf8_lossy(&request).to_string();
                    let path = text.split_whitespace().nth(1).unwrap_or("/").to_string();
                    let range = text
                        .lines()
                        .find_map(|line| line.to_ascii_lowercase().strip_prefix("range: bytes=").map(str::to_string));
                    state.requests.lock().unwrap().push((path.clone(), range.clone()));
                    if state
                        .fail_next
                        .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |count| count.checked_sub(1))
                        .is_ok()
                    {
                        let _ = stream.write_all(b"HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").await;
                        return;
                    }
                    let Some(body) = state.files.lock().unwrap().get(&path).cloned() else {
                        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").await;
                        return;
                    };
                    let (status, start, end) = match range.filter(|_| state.ranges.load(Ordering::SeqCst)) {
                        Some(range) => {
                            let (start, end) = range.split_once('-').unwrap();
                            let start: usize = start.trim().parse().unwrap();
                            let end: usize = end.trim().parse().map(|end: usize| end + 1).unwrap_or(body.len());
                            ("206 Partial Content", start, end.min(body.len()))
                        }
                        None => ("200 OK", 0, body.len()),
                    };
                    let header = format!(
                        "HTTP/1.1 {status}\r\ncontent-length: {}\r\ncontent-range: bytes {start}-{}/{}\r\nconnection: close\r\n\r\n",
                        end - start,
                        end.saturating_sub(1),
                        body.len()
                    );
                    if stream.write_all(header.as_bytes()).await.is_err() {
                        return;
                    }
                    for chunk in body[start..end].chunks(4096) {
                        let delay = state.delay_micros.load(Ordering::SeqCst);
                        if delay > 0 {
                            tokio::time::sleep(Duration::from_micros(delay)).await;
                        }
                        if stream.write_all(chunk).await.is_err() {
                            return;
                        }
                    }
                    let _ = stream.flush().await;
                });
            }
        });
        server
    }

    fn put(&self, name: &str, body: Vec<u8>) -> String {
        self.files.lock().unwrap().insert(format!("/{name}"), body);
        format!("{}/{name}", self.address)
    }
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn payload(size: usize, seed: u8) -> Vec<u8> {
    (0..size)
        .map(|index| (index as u8).wrapping_mul(31).wrapping_add(seed))
        .collect()
}

fn file(path: &str, url: String, body: &[u8]) -> FileSpec {
    FileSpec {
        path: path.to_string(),
        repo: "test:fixture".to_string(),
        revision: "1".to_string(),
        source: path.to_string(),
        url,
        size: body.len() as u64,
        sha256: digest(body),
        entry: None,
        executable: false,
        platforms: Vec::new(),
    }
}

fn manifest(files: Vec<FileSpec>) -> Manifest {
    Manifest {
        version: 1,
        components: vec![ComponentSpec {
            id: "fixture".to_string(),
            group: Group::Image,
            name: "Fixture".to_string(),
            purpose: "Fixture".to_string(),
            license: License {
                name: "MIT".to_string(),
                file: files[0].path.clone(),
                requires_acceptance: false,
            },
            platforms: Vec::new(),
            requires: Vec::new(),
            hardware: None,
            recommended: false,
            media_model: None,
            files,
            derived: Vec::new(),
        }],
    }
}

fn temp(label: &str) -> TestDirectory {
    TestDirectory::new(std::env::temp_dir().join(format!(
        "machdoch-install-{label}-{}-{}",
        std::process::id(),
        rand_suffix()
    )))
}

fn rand_suffix() -> u128 {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).unwrap();
    u64::from_le_bytes(bytes) as u128
}

fn config() -> Config {
    Config {
        concurrency: 2,
        verifiers: 2,
        retry_delays: vec![Duration::from_millis(10); 2],
    }
}

fn wait_for(
    manager: &Manager,
    timeout: Duration,
    condition: impl Fn(FileState) -> bool,
) -> FileState {
    let deadline = Instant::now() + timeout;
    let component = manager.manifest().components[0].clone();
    loop {
        let state = manager.status_of(&component).state;
        if condition(state) || Instant::now() > deadline {
            return state;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn wait_received(manager: &Manager, minimum: u64) {
    let component = manager.manifest().components[0].clone();
    let deadline = Instant::now() + Duration::from_secs(20);
    while manager.status_of(&component).received < minimum {
        assert!(Instant::now() < deadline, "download did not progress");
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
}

fn start(location: &Path, manifest: Manifest, runtime: &tokio::runtime::Runtime) -> Arc<Manager> {
    Manager::new(
        location.to_path_buf(),
        manifest,
        config(),
        runtime.handle().clone(),
    )
    .unwrap()
}

#[test]
fn download_resumes_with_a_range_request_after_restart() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let body = payload(2 * 1024 * 1024, 3);
    let spec = file("model.bin", server.put("model.bin", body.clone()), &body);
    server.delay_micros.store(2_000, Ordering::SeqCst);
    let location = temp("restart");

    let first_runtime = runtime();
    let first = start(&location, manifest(vec![spec.clone()]), &first_runtime);
    first.start(&["fixture".to_string()]);
    wait_received(&first, 256 * 1024);
    drop(first);
    first_runtime.shutdown_background();
    let partial = std::fs::metadata(part_path(&location.join("model.bin")))
        .unwrap()
        .len();
    assert!(partial > 0 && partial < body.len() as u64);

    server.delay_micros.store(0, Ordering::SeqCst);
    let second_runtime = runtime();
    let second = start(&location, manifest(vec![spec]), &second_runtime);
    assert_eq!(
        wait_for(&second, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert_eq!(std::fs::read(location.join("model.bin")).unwrap(), body);
    let requests = server.requests.lock().unwrap().clone();
    let resumed = requests.last().unwrap().1.clone().unwrap();
    let offset: u64 = resumed.trim_end_matches('-').parse().unwrap();
    assert!(offset > 0 && offset <= partial);
    assert!(!part_path(&location.join("model.bin")).exists());
}

#[test]
fn server_without_range_support_restarts_from_zero() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    server.ranges.store(false, Ordering::SeqCst);
    let body = payload(300_000, 9);
    let spec = file(
        "weights.bin",
        server.put("weights.bin", body.clone()),
        &body,
    );
    let location = temp("no-range");
    std::fs::create_dir_all(&*location).unwrap();
    std::fs::write(part_path(&location.join("weights.bin")), &body[..1000]).unwrap();
    let runtime = runtime();
    let manager = start(&location, manifest(vec![spec]), &runtime);
    let status = manager.status_of(&manager.manifest().components[0]);
    assert_eq!(status.state, FileState::Partial);
    assert_eq!(status.received, 1000);
    assert_eq!(
        manager.remaining_bytes(&manager.manifest().components),
        body.len() as u64 - 1000
    );
    manager.resume(&["fixture".to_string()], &[]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert_eq!(std::fs::read(location.join("weights.bin")).unwrap(), body);
    assert_eq!(
        server.requests.lock().unwrap()[0].1.as_deref(),
        Some("1000-")
    );
}

#[test]
fn hash_mismatch_marks_the_file_corrupt_and_repair_recovers_it() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let body = payload(100_000, 1);
    let mut tampered = body.clone();
    tampered[500] ^= 0xff;
    let spec = file("data.bin", server.put("data.bin", tampered), &body);
    let location = temp("corrupt");
    let runtime = runtime();
    let manager = start(&location, manifest(vec![spec]), &runtime);
    manager.start(&["fixture".to_string()]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Corrupt),
        FileState::Corrupt
    );
    let status = manager.status_of(&manager.manifest().components[0]);
    assert!(status.files[0]
        .reason
        .as_deref()
        .unwrap()
        .contains("SHA-256"));
    assert!(!location.join("data.bin").exists());
    server.put("data.bin", body.clone());
    manager.repair(&[]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
}

#[test]
fn pause_keeps_the_partial_file_and_cancel_removes_it() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let body = payload(2 * 1024 * 1024, 5);
    let spec = file("big.bin", server.put("big.bin", body.clone()), &body);
    server.delay_micros.store(2_000, Ordering::SeqCst);
    let location = temp("pause");
    let runtime = runtime();
    let manager = start(&location, manifest(vec![spec]), &runtime);
    let id = vec!["fixture".to_string()];
    manager.start(&id);
    wait_received(&manager, 128 * 1024);
    manager.pause(&id, &[]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(5), |state| state
            == FileState::Paused),
        FileState::Paused
    );
    let paused = std::fs::metadata(part_path(&location.join("big.bin")))
        .unwrap()
        .len();
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(
        std::fs::metadata(part_path(&location.join("big.bin")))
            .unwrap()
            .len(),
        paused
    );

    manager.resume(&id, &[]);
    wait_received(&manager, paused + 64 * 1024);
    manager.cancel(&id, &[]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(5), |state| state
            == FileState::Missing),
        FileState::Missing
    );
    assert!(!part_path(&location.join("big.bin")).exists());

    server.delay_micros.store(0, Ordering::SeqCst);
    manager.start(&id);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
}

#[test]
fn changing_the_location_moves_and_verifies_files() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let first = payload(50_000, 2);
    let second = payload(70_000, 4);
    let specs = vec![
        file("LICENSE", server.put("LICENSE", first.clone()), &first),
        file(
            "nested/weights.bin",
            server.put("weights.bin", second.clone()),
            &second,
        ),
    ];
    let source = temp("move-from");
    let destination = temp("move-to");
    let runtime = runtime();
    let manager = start(&source, manifest(specs.clone()), &runtime);
    manager.start(&["fixture".to_string()]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    manager.relocate(destination.to_path_buf()).unwrap();
    assert_eq!(manager.location(), *destination);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert_eq!(
        std::fs::read(destination.join("nested/weights.bin")).unwrap(),
        second
    );
    assert!(!source.join("nested/weights.bin").exists());
    drop(manager);

    let reopened = start(&destination, manifest(specs.clone()), &runtime);
    assert_eq!(
        reopened.status_of(&reopened.manifest().components[0]).state,
        FileState::Complete
    );
    std::fs::remove_file(super::store::state_path(&destination)).unwrap();
    let recognized = start(&destination, manifest(specs), &runtime);
    assert_eq!(
        wait_for(&recognized, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
}

#[test]
fn a_changed_pin_marks_the_file_outdated_until_updated() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let old = payload(40_000, 6);
    let new = payload(41_000, 7);
    let location = temp("outdated");
    let runtime = runtime();
    let manager = start(
        &location,
        manifest(vec![file(
            "model.bin",
            server.put("v1/model.bin", old.clone()),
            &old,
        )]),
        &runtime,
    );
    manager.start(&["fixture".to_string()]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    drop(manager);

    let updated = start(
        &location,
        manifest(vec![file(
            "model.bin",
            server.put("v2/model.bin", new.clone()),
            &new,
        )]),
        &runtime,
    );
    assert_eq!(
        updated.status_of(&updated.manifest().components[0]).state,
        FileState::Outdated
    );
    updated.start(&["fixture".to_string()]);
    assert_eq!(
        wait_for(&updated, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert_eq!(std::fs::read(location.join("model.bin")).unwrap(), new);
}

#[test]
fn archive_entries_are_fetched_by_range_and_verified_after_extraction() {
    use std::io::Write;
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let content = payload(200_000, 8);
    let mut archive = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut archive));
        zip.start_file::<_, ()>("padding.txt", zip::write::FileOptions::default())
            .unwrap();
        zip.write_all(&payload(10_000, 1)).unwrap();
        zip.start_file::<_, ()>("bin/runtime.dll", zip::write::FileOptions::default())
            .unwrap();
        zip.write_all(&content).unwrap();
        zip.finish().unwrap();
    }
    let (offset, compressed_size) = {
        let mut reader = zip::ZipArchive::new(std::io::Cursor::new(&archive)).unwrap();
        let entry = reader.by_name("bin/runtime.dll").unwrap();
        (entry.data_start(), entry.compressed_size())
    };
    let url = server.put("package.nupkg", archive);
    let mut spec = file("runtime/runtime.dll", url, &content);
    spec.entry = Some(ArchiveEntry {
        offset,
        compressed_size,
        method: EntryMethod::Deflate,
    });
    let location = temp("entry");
    let runtime = runtime();
    let manager = start(&location, manifest(vec![spec]), &runtime);
    manager.start(&["fixture".to_string()]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert_eq!(
        std::fs::read(location.join("runtime/runtime.dll")).unwrap(),
        content
    );
    let requested = server.requests.lock().unwrap()[0].1.clone().unwrap();
    assert_eq!(
        requested,
        format!("{offset}-{}", offset + compressed_size - 1)
    );
}

#[test]
fn derived_files_follow_their_inputs() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let body = payload(10_000, 2);
    let mut manifest = manifest(vec![file(
        "weights.bin",
        server.put("weights.bin", body.clone()),
        &body,
    )]);
    manifest.components[0]
        .derived
        .push(super::manifest::DerivedSpec {
            path: "cache/weights.q4".to_string(),
            kind: "test-copy".to_string(),
            inputs: vec!["weights.bin".to_string()],
            options: Default::default(),
            size: 10_000,
            platforms: Vec::new(),
        });
    let location = temp("derived");
    let runtime = runtime();
    let manager = start(&location, manifest.clone(), &runtime);
    manager.register(
        "test-copy",
        Arc::new(|job: &super::manager::DerivedJob| {
            std::fs::create_dir_all(job.output.parent().unwrap())
                .map_err(|error| error.to_string())?;
            std::fs::copy(job.location.join(&job.spec.inputs[0]), &job.output)
                .map(|_| ())
                .map_err(|error| error.to_string())
        }),
    );
    manager.start(&["fixture".to_string()]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert_eq!(
        std::fs::read(location.join("cache/weights.q4")).unwrap(),
        body
    );
    drop(manager);
    let reopened = start(&location, manifest, &runtime);
    assert_eq!(
        reopened.status_of(&reopened.manifest().components[0]).state,
        FileState::Complete
    );
    std::fs::write(location.join("cache/weights.q4"), b"tampered").unwrap();
    reopened.verify_all();
    assert_eq!(
        wait_for(&reopened, Duration::from_secs(20), |state| state
            == FileState::Corrupt),
        FileState::Corrupt
    );
}

fn file_state(manager: &Manager, path: &str) -> (FileState, Option<String>) {
    let component = manager.manifest().components[0].clone();
    let status = manager.status_of(&component);
    let file = status
        .files
        .into_iter()
        .find(|file| file.path == path)
        .unwrap();
    (file.state, file.reason)
}

fn wait_file(manager: &Manager, path: &str, state: FileState) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while file_state(manager, path).0 != state {
        assert!(
            Instant::now() < deadline,
            "{path} stayed {:?} instead of {state:?}",
            file_state(manager, path).0
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn retries_show_their_reason_until_the_download_resumes() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    server.fail_next.store(1, Ordering::SeqCst);
    let body = payload(50_000, 4);
    let spec = file("retry.bin", server.put("retry.bin", body.clone()), &body);
    let location = temp("retry");
    let runtime = runtime();
    let manager = Manager::new(
        location.to_path_buf(),
        manifest(vec![spec]),
        Config {
            retry_delays: vec![Duration::from_millis(600)],
            ..config()
        },
        runtime.handle().clone(),
    )
    .unwrap();
    manager.start(&["fixture".to_string()]);
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let (state, reason) = file_state(&manager, "retry.bin");
        if reason
            .as_deref()
            .is_some_and(|reason| reason.contains("Retrying") && reason.contains("503"))
        {
            assert_eq!(state, FileState::Downloading);
            break;
        }
        assert!(
            Instant::now() < deadline,
            "the retry reason was never shown"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
    wait_file(&manager, "retry.bin", FileState::Complete);
    assert_eq!(file_state(&manager, "retry.bin").1, None);
}

#[test]
fn a_damaged_partial_file_is_detected_and_repaired() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let body = payload(200_000, 6);
    let spec = file(
        "weights.bin",
        server.put("weights.bin", body.clone()),
        &body,
    );
    let location = temp("damaged-part");
    std::fs::create_dir_all(&*location).unwrap();
    std::fs::write(part_path(&location.join("weights.bin")), vec![0u8; 4096]).unwrap();
    let runtime = runtime();
    let manager = start(&location, manifest(vec![spec]), &runtime);
    manager.resume(&["fixture".to_string()], &[]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Corrupt),
        FileState::Corrupt
    );
    assert!(!part_path(&location.join("weights.bin")).exists());
    manager.repair(&[]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert_eq!(std::fs::read(location.join("weights.bin")).unwrap(), body);
}

#[test]
fn a_damaged_state_file_is_rebuilt_from_the_files_on_disk() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let body = payload(30_000, 8);
    let spec = file("model.bin", server.put("model.bin", body.clone()), &body);
    let location = temp("damaged-state");
    let runtime = runtime();
    let manager = start(&location, manifest(vec![spec.clone()]), &runtime);
    manager.start(&["fixture".to_string()]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    drop(manager);
    std::fs::write(super::store::state_path(&location), b"{\"files\": {").unwrap();
    let reopened = start(&location, manifest(vec![spec]), &runtime);
    assert_eq!(
        wait_for(&reopened, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert_eq!(server.requests.lock().unwrap().len(), 1);
}

#[test]
fn unaccepted_licenses_block_an_install_and_its_dependents() {
    let runtime = runtime();
    let server = runtime.block_on(Server::start(runtime.handle()));
    let licensed_body = payload(1024, 21);
    let dependent_body = payload(1024, 22);
    let mut manifest = manifest(vec![file(
        "licensed.bin",
        server.put("licensed.bin", licensed_body.clone()),
        &licensed_body,
    )]);
    let mut dependent = manifest.components[0].clone();
    dependent.id = "dependent".to_string();
    dependent.requires = vec!["fixture".to_string()];
    dependent.files = vec![file(
        "dependent.bin",
        server.put("dependent.bin", dependent_body.clone()),
        &dependent_body,
    )];
    manifest.components[0].license.requires_acceptance = true;
    manifest.components.push(dependent);
    let location = temp("license");
    let manager = start(&location, manifest, &runtime);
    let licensed = ["fixture".to_string()];
    let dependent = ["dependent".to_string()];

    for components in [&licensed, &dependent] {
        let error = super::start_selection(&manager, components, &[]).unwrap_err();
        assert!(error.contains("Fixture requires accepting the MIT"));
    }
    let error = super::start_selection(&manager, &dependent, &dependent).unwrap_err();
    assert!(error.contains("Fixture requires accepting the MIT"));
    assert!(manager
        .manifest()
        .components
        .iter()
        .all(|component| manager.status_of(component).state == FileState::Missing));

    super::start_selection(&manager, &licensed, &licensed).unwrap();
    assert_eq!(
        wait_for(&manager, Duration::from_secs(10), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    super::start_selection(&manager, &dependent, &[]).unwrap();
}

#[test]
fn cancelling_ends_a_waiting_install_with_an_error() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    server.delay_micros.store(2_000, Ordering::SeqCst);
    let body = payload(2 * 1024 * 1024, 2);
    let spec = file("slow.bin", server.put("slow.bin", body.clone()), &body);
    let location = temp("wait-cancel");
    let runtime = runtime();
    let manager = start(&location, manifest(vec![spec]), &runtime);
    let ids = vec!["fixture".to_string()];
    manager.start(&ids);
    let waiting = {
        let manager = Arc::clone(&manager);
        let ids = ids.clone();
        runtime.spawn(async move { manager.wait_installed(&ids).await })
    };
    wait_received(&manager, 64 * 1024);
    manager.cancel(&ids, &[]);
    let outcome = runtime
        .block_on(async { tokio::time::timeout(Duration::from_secs(5), waiting).await })
        .expect("the waiting install did not end")
        .unwrap();
    assert!(outcome.unwrap_err().contains("cancelled"));
}

#[test]
fn preparation_can_be_paused_cancelled_and_deleted_while_running() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let body = payload(10_000, 5);
    let mut manifest = manifest(vec![file(
        "weights.bin",
        server.put("weights.bin", body.clone()),
        &body,
    )]);
    manifest.components[0]
        .derived
        .push(super::manifest::DerivedSpec {
            path: "cache/prepared".to_string(),
            kind: "test-slow".to_string(),
            inputs: vec!["weights.bin".to_string()],
            options: Default::default(),
            size: 10_000,
            platforms: Vec::new(),
        });
    let location = temp("prepare-stop");
    let runtime = runtime();
    let manager = start(&location, manifest, &runtime);
    let blocked = Arc::new(AtomicBool::new(true));
    let handler_blocked = Arc::clone(&blocked);
    manager.register(
        "test-slow",
        Arc::new(move |job: &super::manager::DerivedJob| {
            std::fs::create_dir_all(&job.output).map_err(|error| error.to_string())?;
            std::fs::write(job.output.join("partial"), b"x").map_err(|error| error.to_string())?;
            let started = Instant::now();
            while handler_blocked.load(Ordering::SeqCst) {
                if started.elapsed() > Duration::from_secs(15) {
                    return Err("the preparation was never stopped".to_string());
                }
                if job.stop.is_cancelled() {
                    return Err("stopped".to_string());
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            Ok(())
        }),
    );
    let ids = vec!["fixture".to_string()];
    let output = location.join("cache/prepared");

    manager.start(&ids);
    wait_file(&manager, "cache/prepared", FileState::Preparing);
    assert_eq!(
        manager.status_of(&manager.manifest().components[0]).state,
        FileState::Preparing
    );
    manager.pause(&ids, &[]);
    wait_file(&manager, "cache/prepared", FileState::Paused);
    assert!(!output.exists());

    manager.resume(&ids, &[]);
    wait_file(&manager, "cache/prepared", FileState::Preparing);
    manager.cancel(&ids, &[]);
    wait_file(&manager, "cache/prepared", FileState::Missing);
    assert!(!output.exists());

    manager.start(&ids);
    wait_file(&manager, "cache/prepared", FileState::Preparing);
    let started = Instant::now();
    manager.delete("fixture").unwrap();
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(!output.exists());
    assert!(!location.join("weights.bin").exists());
    assert_eq!(
        manager.status_of(&manager.manifest().components[0]).state,
        FileState::Missing
    );

    blocked.store(false, Ordering::SeqCst);
    manager.start(&ids);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
}

#[test]
fn a_failed_move_puts_the_files_back() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let first = payload(20_000, 1);
    let second = payload(30_000, 2);
    let specs = vec![
        file("LICENSE", server.put("LICENSE", first.clone()), &first),
        file(
            "nested/weights.bin",
            server.put("weights.bin", second.clone()),
            &second,
        ),
    ];
    let source = temp("move-fail-from");
    let destination = temp("move-fail-to");
    let runtime = runtime();
    let manager = start(&source, manifest(specs), &runtime);
    manager.start(&["fixture".to_string()]);
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    std::fs::create_dir_all(&*destination).unwrap();
    std::fs::write(destination.join("nested"), b"blocks the folder").unwrap();

    assert!(manager.relocate(destination.to_path_buf()).is_err());
    assert_eq!(manager.location(), *source);
    assert!(!destination.join("LICENSE").exists());
    assert_eq!(std::fs::read(source.join("LICENSE")).unwrap(), first);
    assert_eq!(
        std::fs::read(source.join("nested/weights.bin")).unwrap(),
        second
    );
    assert_eq!(
        wait_for(&manager, Duration::from_secs(20), |state| state
            == FileState::Complete),
        FileState::Complete
    );
    assert!(manager
        .relocate(source.join("inside"))
        .unwrap_err()
        .contains("outside"));
}

#[test]
fn shared_files_do_not_mark_other_components_as_started() {
    let server_runtime = runtime();
    let server = server_runtime.block_on(Server::start(server_runtime.handle()));
    let license = payload(400_000, 1);
    let tiny = payload(20_000, 2);
    let base = payload(30_000, 3);
    let shared = file(
        "speech/LICENSE",
        server.put("LICENSE", license.clone()),
        &license,
    );
    let component = |id: &str, own: FileSpec| ComponentSpec {
        id: id.to_string(),
        name: id.to_string(),
        files: vec![own, shared.clone()],
        license: License {
            name: "MIT".to_string(),
            file: shared.path.clone(),
            requires_acceptance: false,
        },
        ..manifest(vec![shared.clone()]).components[0].clone()
    };
    let manifest = Manifest {
        version: 1,
        components: vec![
            component(
                "tiny",
                file(
                    "speech/tiny.bin",
                    server.put("tiny.bin", tiny.clone()),
                    &tiny,
                ),
            ),
            component(
                "base",
                file(
                    "speech/base.bin",
                    server.put("base.bin", base.clone()),
                    &base,
                ),
            ),
        ],
    };
    let location = temp("shared");
    let runtime = runtime();
    let manager = start(&location, manifest, &runtime);
    let state = |id: &str| {
        let manifest = manager.manifest();
        manager.status_of(manifest.component(id).unwrap()).state
    };
    server.delay_micros.store(5_000, Ordering::SeqCst);
    manager.start(&["tiny".to_string()]);
    assert!(state("tiny").in_progress());
    assert_eq!(state("base"), FileState::Missing);
    manager.pause(&["base".to_string()], &[]);
    manager.cancel(&["base".to_string()], &[]);
    assert!(state("tiny").in_progress());
    server.delay_micros.store(0, Ordering::SeqCst);
    let deadline = Instant::now() + Duration::from_secs(20);
    while state("tiny") != FileState::Complete {
        assert!(Instant::now() < deadline, "tiny was not installed");
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(state("base"), FileState::Missing);

    manager.delete("tiny").unwrap();
    assert_eq!(state("tiny"), FileState::Missing);
    assert!(!location.join("speech/LICENSE").exists());
    assert!(!location.join("speech/tiny.bin").exists());
}

#[test]
fn volumes_are_compared_by_their_root() {
    let location = temp("volume");
    std::fs::create_dir_all(location.join("nested")).unwrap();
    assert!(super::same_volume(&location, &location.join("nested")));
    #[cfg(windows)]
    {
        let other = if location.starts_with("C:\\") {
            "D:\\"
        } else {
            "C:\\"
        };
        if Path::new(other).exists() {
            assert!(!super::same_volume(&location, Path::new(other)));
        }
    }
}

#[test]
#[ignore = "downloads a real component; set MACHDOCH_COMPONENTS_DIR"]
fn resumes_a_real_download_after_a_restart() {
    let location = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let component = std::env::var("MACHDOCH_RESUME_COMPONENT")
        .unwrap_or_else(|_| "model-workflow-upscale".to_string());
    let manifest = super::manifest::canonical().for_platform(&super::manifest::current_platform());
    let spec = manifest.component(&component).unwrap().clone();
    let largest = spec
        .files
        .iter()
        .max_by_key(|file| file.size)
        .unwrap()
        .clone();

    let first_runtime = runtime();
    let first = Manager::new(
        location.clone(),
        manifest.clone(),
        Config::default(),
        first_runtime.handle().clone(),
    )
    .unwrap();
    first.start(&[component.clone()]);
    let deadline = Instant::now() + Duration::from_secs(120);
    let threshold = largest.size / 4;
    loop {
        let received = first
            .status_of(&spec)
            .files
            .iter()
            .find(|file| file.path == largest.path)
            .map_or(0, |file| file.received);
        if received >= threshold {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "the real download did not progress"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    drop(first);
    first_runtime.shutdown_background();
    let partial = std::fs::metadata(part_path(&location.join(&largest.path)))
        .unwrap()
        .len();
    println!(
        "interrupted {} at {partial} of {} bytes",
        largest.path, largest.size
    );
    assert!(partial > 0 && partial < largest.size);

    let second_runtime = runtime();
    let second = Manager::new(
        location.clone(),
        manifest,
        Config::default(),
        second_runtime.handle().clone(),
    )
    .unwrap();
    let restored = second.status_of(&spec);
    assert!(restored.received >= partial);
    second.resume(&[component.clone()], &[]);
    let started = Instant::now();
    let deadline = started + Duration::from_secs(600);
    loop {
        let status = second.status_of(&spec);
        match status.state {
            FileState::Complete => break,
            FileState::Failed | FileState::Corrupt => panic!("{:?}", status.files),
            _ => {}
        }
        assert!(
            Instant::now() < deadline,
            "the resumed download did not finish"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
    println!(
        "resumed and verified in {:.1}s",
        started.elapsed().as_secs_f64()
    );
    assert!(!part_path(&location.join(&largest.path)).exists());
}

#[test]
#[ignore = "downloads real components; set MACHDOCH_COMPONENTS_DIR and MACHDOCH_INSTALL_COMPONENTS"]
fn installs_canonical_components() {
    let location = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let requested: Vec<String> = std::env::var("MACHDOCH_INSTALL_COMPONENTS")
        .unwrap()
        .split(',')
        .map(str::to_string)
        .collect();
    let runtime = runtime();
    let manifest = super::manifest::canonical().for_platform(&super::manifest::current_platform());
    let manager = Manager::new(
        location,
        manifest,
        Config::default(),
        runtime.handle().clone(),
    )
    .unwrap();
    for (kind, handler) in super::prepare::handlers()
        .into_iter()
        .chain(crate::inference::handlers())
    {
        manager.register(kind, handler);
    }
    let ids = manager.manifest().with_requirements(&requested);
    manager.start(&ids);
    let started = Instant::now();
    loop {
        let manifest = manager.manifest();
        let statuses: Vec<_> = ids
            .iter()
            .map(|id| manager.status_of(manifest.component(id).unwrap()))
            .collect();
        let line: Vec<String> = statuses
            .iter()
            .map(|status| {
                format!(
                    "{} {:?} {} MB",
                    status.id,
                    status.state,
                    status.received / 1_048_576
                )
            })
            .collect();
        println!("{:>5}s {}", started.elapsed().as_secs(), line.join(" | "));
        if let Some(failed) = statuses
            .iter()
            .find(|status| matches!(status.state, FileState::Failed | FileState::Corrupt))
        {
            let reasons: Vec<_> = failed
                .files
                .iter()
                .filter_map(|file| file.reason.clone())
                .collect();
            panic!("{} failed: {}", failed.id, reasons.join("; "));
        }
        if statuses
            .iter()
            .all(|status| status.state == FileState::Complete)
        {
            break;
        }
        std::thread::sleep(Duration::from_secs(5));
    }
}

#[test]
#[ignore = "speed measurement; run explicitly with --ignored --nocapture"]
fn measure_overview_and_verification_speed() {
    let location = temp("speed");
    let runtime = runtime();
    let manifest = super::manifest::canonical().for_platform(&super::manifest::current_platform());
    let manager = Manager::new(
        location.to_path_buf(),
        manifest,
        Config::default(),
        runtime.handle().clone(),
    )
    .unwrap();
    let rounds = 50;
    let started = Instant::now();
    for _ in 0..rounds {
        let manifest = manager.manifest();
        for component in &manifest.components {
            std::hint::black_box(manager.status_of(component));
            std::hint::black_box(manager.is_complete(&component.id));
        }
    }
    println!(
        "overview statuses: {:.2} ms per poll",
        started.elapsed().as_secs_f64() * 1000.0 / rounds as f64
    );

    let sample = location.join("sample.bin");
    std::fs::create_dir_all(&*location).unwrap();
    {
        use std::io::Write;
        let mut output = std::fs::File::create(&sample).unwrap();
        let block = payload(1 << 20, 3);
        for _ in 0..512 {
            output.write_all(&block).unwrap();
        }
        output.sync_all().unwrap();
    }
    for threads in [1usize, 2, 4] {
        let started = Instant::now();
        std::thread::scope(|scope| {
            for _ in 0..threads {
                scope.spawn(|| super::transfer::hash_file(&sample, None).unwrap());
            }
        });
        let seconds = started.elapsed().as_secs_f64();
        println!(
            "hashing with {threads} thread(s): {:.0} MB/s aggregate",
            (512.0 * threads as f64) / seconds
        );
    }
}
