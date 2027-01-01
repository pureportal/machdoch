use super::*;
use crate::test_deadline::deadline_covering_start_of;
use std::{fs, path::PathBuf, time::SystemTime};

#[path = "refmod_worker_tests.rs"]
mod refmod_worker_tests;

const WORKER_TIMEOUT: Duration = Duration::from_secs(180);

fn tested_deadline() -> Duration {
    deadline_covering_start_of(Command::new("python").args([
        "-I",
        "-Xutf8",
        "-c",
        "import json, os, pathlib, sys, time",
    ]))
}

struct Fixture {
    root: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let stamp = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "machdoch-model-memory-{}-{stamp}",
            std::process::id()
        ));
        fs::create_dir(&root).unwrap();
        fs::write(
            root.join("worker.py"),
            r#"import json, os, pathlib, sys, time
root = pathlib.Path(__file__).parent
def emit_progress(request):
    count = request.get('progressSteps', 0)
    for index in range(count):
        print('MACHDOCH_PROGRESS ' + json.dumps({'stage': 'Sampling', 'progress': (index + 1) / count}), file=sys.stderr, flush=True)
        time.sleep(request.get('progressDelay', 0))
if sys.argv[1] != 'serve':
    request = json.load(sys.stdin) if sys.argv[1] in ('canny', 'generate-video', 'refmod') else {}
    emit_progress(request)
    if request.get('delay'):
        (root / 'active.pending').write_text(str(os.getpid()))
        (root / 'active.pending').replace(root / 'active')
        time.sleep(request['delay'])
    print(json.dumps({'pid': os.getpid()}))
    sys.exit(0)
for line in sys.stdin:
    envelope = json.loads(line)
    request = envelope.get('request') or {}
    emit_progress(request)
    if request.get('delay'):
        (root / 'active.pending').write_text(str(os.getpid()))
        (root / 'active.pending').replace(root / 'active')
        time.sleep(request['delay'])
    if request.get('output'):
        print(request['output'], flush=True)
    if request.get('fail'):
        print(json.dumps({'error': 'CUDA out of memory'}), flush=True)
        sys.exit(2)
    if request.get('crash'):
        sys.exit(3)
    if envelope['command'] == 'memory':
        result = {'pressure': (root / 'pressure').exists()}
    else:
        result = {'pid': os.getpid(), 'prompt': request.get('prompt')}
    print(json.dumps({'result': result, 'retentionSeconds': 120}), flush=True)
"#,
        )
        .unwrap();
        Self { root }
    }

    fn work(
        &self,
        command: &str,
        mut input: serde_json::Value,
    ) -> (Work, mpsc::Receiver<MediaResult<Output>>) {
        if matches!(command, "generate" | "generate-video") {
            input
                .as_object_mut()
                .unwrap()
                .entry("model")
                .or_insert_with(|| serde_json::json!({"id":"fixture","revision":"1"}));
        }
        let mut process = Command::new("python");
        process
            .args(["-I", "-Xutf8"])
            .arg(self.root.join("worker.py"));
        let (result, receiver) = mpsc::sync_channel(1);
        (
            Work {
                process,
                command: command.into(),
                input: Some(serde_json::to_vec(&input).unwrap()),
                timeout: WORKER_TIMEOUT,
                cancellation: None,
                result,
            },
            receiver,
        )
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.root).unwrap();
    }
}

fn pid(output: &Output) -> u32 {
    serde_json::from_slice::<serde_json::Value>(&output.stdout).unwrap()["pid"]
        .as_u64()
        .unwrap() as u32
}

fn assert_reaped(pid: u32) {
    let pid = sysinfo::Pid::from_u32(pid);
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[pid]),
        true,
        sysinfo::ProcessRefreshKind::nothing(),
    );
    assert!(
        system.process(pid).is_none(),
        "worker {pid} survived cleanup"
    );
}

#[test]
fn reuses_worker_for_images_videos_and_probes_without_extending_retention_for_probes() {
    let fixture = Fixture::new();
    let stopping = AtomicBool::new(false);
    let mut resident = None;
    let (first, _) = fixture.work("generate", serde_json::json!({"prompt":"first"}));
    let first = execute(&mut resident, &first, &stopping).unwrap();
    let deadline = resident.as_ref().unwrap().expires_at;
    let (probe, _) = fixture.work("probe", serde_json::json!({}));
    let probe = execute(&mut resident, &probe, &stopping).unwrap();
    assert_eq!(pid(&first), pid(&probe));
    assert_eq!(deadline, resident.as_ref().unwrap().expires_at);
    let (second, _) = fixture.work("generate", serde_json::json!({"prompt":"zweite – 画像"}));
    let second = execute(&mut resident, &second, &stopping).unwrap();
    assert_eq!(pid(&first), pid(&second));
    assert!(resident.as_ref().unwrap().expires_at > deadline);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&second.stdout).unwrap()["prompt"],
        "zweite – 画像"
    );
    let (video, _) = fixture.work("generate-video", serde_json::json!({"prompt":"motion"}));
    let deadline = resident.as_ref().unwrap().expires_at;
    let video = execute(&mut resident, &video, &stopping).unwrap();
    assert_eq!(pid(&first), pid(&video));
    assert!(resident.as_ref().unwrap().expires_at > deadline);
    release(&mut resident).unwrap();
    assert_reaped(pid(&first));
}

#[test]
fn changing_model_or_revision_reaps_the_previous_worker() {
    let fixture = Fixture::new();
    let stopping = AtomicBool::new(false);
    let mut resident = None;
    let mut previous = None;
    for model in [
        serde_json::json!({"id":"first","revision":"1"}),
        serde_json::json!({"id":"first","revision":"2"}),
        serde_json::json!({"id":"second","revision":"2"}),
    ] {
        let (work, _) = fixture.work("generate", serde_json::json!({"model":model}));
        let output = execute(&mut resident, &work, &stopping).unwrap();
        if let Some(previous) = previous {
            assert_ne!(previous, pid(&output));
            assert_reaped(previous);
        }
        previous = Some(pid(&output));
    }
    release(&mut resident).unwrap();
    assert_reaped(previous.unwrap());
}

#[test]
fn idle_watchdog_reaps_expired_and_memory_pressured_workers() {
    for pressure in [false, true] {
        let fixture = Fixture::new();
        let stopping = AtomicBool::new(false);
        let mut resident = None;
        let (work, _) = fixture.work("generate", serde_json::json!({}));
        let output = execute(&mut resident, &work, &stopping).unwrap();
        if pressure {
            fs::write(fixture.root.join("pressure"), "1").unwrap();
        } else {
            resident.as_mut().unwrap().expires_at = Instant::now();
        }
        monitor_idle(&mut resident, &stopping).unwrap();
        assert!(resident.is_none());
        assert_reaped(pid(&output));
    }
}

#[test]
fn other_model_operations_release_the_idle_model_worker_first() {
    let fixture = Fixture::new();
    let stopping = AtomicBool::new(false);
    let mut resident = None;
    let (image, _) = fixture.work("generate", serde_json::json!({}));
    let image = execute(&mut resident, &image, &stopping).unwrap();
    let (audio, _) = fixture.work("generate-audio", serde_json::json!({}));
    let audio = execute(&mut resident, &audio, &stopping).unwrap();
    assert_ne!(pid(&image), pid(&audio));
    assert!(resident.is_none());
    assert_reaped(pid(&image));
    assert_reaped(pid(&audio));
}

#[test]
fn cpu_preprocessing_preserves_the_idle_image_model() {
    let fixture = Fixture::new();
    let preprocessing = Fixture::new();
    let stopping = AtomicBool::new(false);
    let mut resident = None;
    let (image, _) = fixture.work("generate", serde_json::json!({}));
    let image = execute(&mut resident, &image, &stopping).unwrap();
    let expires_at = resident.as_ref().unwrap().expires_at;
    for operation in ["prepare-mask", "image-mask", "mask-composite", "canny"] {
        let (work, _) = preprocessing.work(operation, serde_json::json!({}));
        let result = execute(&mut resident, &work, &stopping).unwrap();
        assert_ne!(pid(&image), pid(&result));
        assert_eq!(expires_at, resident.as_ref().unwrap().expires_at);
    }
    let (again, _) = fixture.work("generate", serde_json::json!({}));
    let again = execute(&mut resident, &again, &stopping).unwrap();
    assert_eq!(pid(&image), pid(&again));
    release(&mut resident).unwrap();
}

#[test]
fn idle_model_expires_while_cpu_preprocessing_is_still_running() {
    let fixture = Fixture::new();
    let stopping = AtomicBool::new(false);
    let mut resident = None;
    let (image, _) = fixture.work("generate", serde_json::json!({}));
    let image = execute(&mut resident, &image, &stopping).unwrap();
    resident.as_mut().unwrap().expires_at = Instant::now() + Duration::from_millis(100);
    let (work, _) = fixture.work("canny", serde_json::json!({"delay":6}));
    let result = execute(&mut resident, &work, &stopping).unwrap();
    assert!(result.status.success());
    assert!(resident.is_none());
    assert_reaped(pid(&image));
}

#[test]
fn failure_crash_and_deadline_release_worker_resources() {
    for request in [
        serde_json::json!({"fail":true}),
        serde_json::json!({"crash":true}),
        serde_json::json!({"delay":30}),
    ] {
        let fixture = Fixture::new();
        let stopping = AtomicBool::new(false);
        let mut resident = None;
        let (initial, _) = fixture.work("generate", serde_json::json!({}));
        let initial = execute(&mut resident, &initial, &stopping).unwrap();
        let (mut work, _) = fixture.work("generate", request.clone());
        if request.get("delay").is_some() {
            work.timeout = Duration::from_millis(200);
        }
        let failure = execute(&mut resident, &work, &stopping).unwrap_err();
        if request.get("fail").is_some() {
            assert!(failure.contains("out of memory"));
        }
        if request.get("delay").is_some() {
            assert!(failure.contains("deadline"));
        }
        assert_reaped(pid(&initial));
        release(&mut resident).unwrap();
    }
}

#[test]
fn unexpected_worker_output_is_diagnostics_instead_of_a_result() {
    let fixture = Fixture::new();
    let stopping = AtomicBool::new(false);
    let mut resident = None;
    let output = "*** native stack trace ***";
    let (noisy, _) = fixture.work("generate", serde_json::json!({"output":output}));
    let noisy = execute(&mut resident, &noisy, &stopping).unwrap();
    assert!(String::from_utf8_lossy(&noisy.stderr).contains(output));
    let (crash, _) = fixture.work(
        "generate",
        serde_json::json!({"output":output,"crash":true}),
    );
    let failure = execute(&mut resident, &crash, &stopping).unwrap_err();
    assert!(!failure.contains("invalid JSON"));
    assert!(failure.contains(output));
    assert_reaped(pid(&noisy));
    release(&mut resident).unwrap();
}

#[test]
fn resident_and_isolated_generation_survive_with_advancing_progress() {
    for command in ["generate", "generate-video"] {
        let fixture = Fixture::new();
        let stopping = AtomicBool::new(false);
        let mut resident = None;
        if command == "generate" {
            let (probe, _) = fixture.work("probe", serde_json::json!({}));
            execute(&mut resident, &probe, &stopping).unwrap();
        }
        let timeout = tested_deadline();
        let (mut work, _) = fixture.work(
            command,
            serde_json::json!({"progressSteps":6,"progressDelay":timeout.as_secs_f64() / 5.0}),
        );
        work.timeout = timeout;
        let started = Instant::now();
        let output = execute(&mut resident, &work, &stopping).unwrap();
        assert!(started.elapsed() > work.timeout);
        assert!(output.status.success());
        release(&mut resident).unwrap();
        assert_reaped(pid(&output));
    }
}

#[test]
fn resident_and_isolated_generation_time_out_after_progress_stops() {
    for command in ["generate", "generate-video"] {
        let fixture = Fixture::new();
        let (mut work, _) = fixture.work(
            command,
            serde_json::json!({"progressSteps":3,"progressDelay":0.2,"delay":600}),
        );
        let mut steps = 0;
        let mut last_progress = None;
        let timeout = tested_deadline();
        let mut monitor = |event: Option<worker_output::WorkerProgress>| {
            if event.is_some() {
                steps += 1;
                last_progress = Some(Instant::now());
            }
            Ok(())
        };
        let error = if command == "generate" {
            let mut worker = ResidentWorker::spawn(
                work.process,
                "test".into(),
                serde_json::json!({"id":"fixture","revision":"1"}),
            )
            .unwrap();
            worker
                .request("probe", None, work.timeout, |_| Ok(()))
                .unwrap();
            let result = worker.request(command, work.input.as_deref(), timeout, &mut monitor);
            assert!(!worker.alive().unwrap());
            result.unwrap_err()
        } else {
            work.timeout = timeout;
            run_isolated(&work, &mut monitor).unwrap_err()
        };
        assert_eq!(steps, 3);
        assert!(last_progress.unwrap().elapsed() >= timeout);
        assert!(error.contains("deadline"), "{error}");
        assert!(error.contains("Sampling"), "{error}");
        let worker_pid = fs::read_to_string(fixture.root.join("active"))
            .unwrap()
            .parse()
            .unwrap();
        assert_reaped(worker_pid);
    }
}

#[test]
fn early_response_does_not_bypass_a_blocked_input_deadline() {
    for command in ["generate", "generate-video"] {
        let fixture = Fixture::new();
        fs::write(
            fixture.root.join("worker.py"),
            r#"import json, os, pathlib, sys, time
sys.stdin.buffer.read(1)
(pathlib.Path(__file__).parent / 'active').write_text(str(os.getpid()))
print(json.dumps({'result': {}, 'retentionSeconds': 120}), flush=True)
for index in range(3000):
    print('MACHDOCH_PROGRESS ' + json.dumps({'stage': 'Sampling', 'progress': (index + 1) / 3000}), file=sys.stderr, flush=True)
    time.sleep(0.1)
"#,
        )
        .unwrap();
        let (work, _) = fixture.work(command, serde_json::json!({}));
        let input =
            serde_json::to_vec(&serde_json::json!({"prompt": "x".repeat(1024 * 1024)})).unwrap();
        let error = if command == "generate" {
            let mut worker = ResidentWorker::spawn(
                work.process,
                "test".into(),
                serde_json::json!({"id":"fixture","revision":"1"}),
            )
            .unwrap();
            let result = worker.request(command, Some(&input), tested_deadline(), |_| Ok(()));
            assert!(!worker.alive().unwrap());
            result.unwrap_err()
        } else {
            let work = Work {
                input: Some(input),
                timeout: tested_deadline(),
                ..work
            };
            run_isolated(&work, |_| Ok(())).unwrap_err()
        };
        assert!(error.contains("deadline"), "{error}");
        let worker_pid = fs::read_to_string(fixture.root.join("active"))
            .unwrap()
            .parse()
            .unwrap();
        assert_reaped(worker_pid);
    }
}

#[test]
fn cancellation_and_monitor_failures_reap_in_flight_workers() {
    for reason in ["generation was canceled", "database unavailable"] {
        let fixture = Fixture::new();
        let (work, _) = fixture.work("generate", serde_json::json!({}));
        let mut worker = ResidentWorker::spawn(
            work.process,
            "test".into(),
            serde_json::json!({"id":"fixture","revision":"1"}),
        )
        .unwrap();
        let output = worker
            .request("generate", Some(b"{}"), WORKER_TIMEOUT, |_| Ok(()))
            .unwrap();
        let started = Instant::now();
        let error = worker
            .request(
                "generate",
                Some(b"{\"delay\":30}"),
                Duration::from_secs(10),
                |_| {
                    if started.elapsed() > Duration::from_millis(100) {
                        Err(reason.into())
                    } else {
                        Ok(())
                    }
                },
            )
            .unwrap_err();
        assert!(error.contains(reason));
        assert!(!worker.alive().unwrap());
        assert_reaped(pid(&output));
    }
}

#[test]
fn refmod_cancellation_stops_queued_and_active_workers() {
    let fixture = Fixture::new();
    let interruption = Arc::new(AtomicBool::new(true));
    let (mut queued, _) = fixture.work("refmod", serde_json::json!({"delay":30}));
    queued.cancellation = Some(WorkerCancellation::Operation(interruption.clone()));
    let error = execute(&mut None, &queued, &AtomicBool::new(false)).unwrap_err();
    assert!(error.contains("canceled"));
    assert!(!fixture.root.join("active").exists());

    interruption.store(false, Ordering::Release);
    let root = fixture.root.clone();
    let cancel = interruption.clone();
    let cancellation = thread::spawn(move || {
        let deadline = Instant::now() + WORKER_TIMEOUT;
        while !root.join("active").exists() {
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(20));
        }
        cancel.store(true, Ordering::Release);
    });
    queued.timeout = WORKER_TIMEOUT;
    let error = execute(&mut None, &queued, &AtomicBool::new(false)).unwrap_err();
    cancellation.join().unwrap();
    assert!(error.contains("canceled"));
    let worker_pid = fs::read_to_string(fixture.root.join("active"))
        .unwrap()
        .parse()
        .unwrap();
    assert_reaped(worker_pid);
}

#[test]
fn queued_release_waits_for_active_generation_and_shutdown_reaps_idle_worker() {
    let fixture = Fixture::new();
    let (sender, receiver) = mpsc::channel();
    let stopping = Arc::new(AtomicBool::new(false));
    let worker_stopping = stopping.clone();
    let thread = thread::spawn(move || manage(receiver, &worker_stopping));
    let (work, output) = fixture.work("generate", serde_json::json!({"delay":1}));
    sender.send(Request::Run(work)).unwrap();
    let deadline = Instant::now() + WORKER_TIMEOUT;
    while !fixture.root.join("active").exists() {
        assert!(Instant::now() < deadline);
        thread::sleep(Duration::from_millis(20));
    }
    let (released, release_result) = mpsc::sync_channel(1);
    sender.send(Request::Release(released)).unwrap();
    assert!(matches!(
        release_result.recv_timeout(Duration::from_millis(100)),
        Err(mpsc::RecvTimeoutError::Timeout)
    ));
    let output = output.recv_timeout(WORKER_TIMEOUT).unwrap().unwrap();
    release_result
        .recv_timeout(WORKER_TIMEOUT)
        .unwrap()
        .unwrap();
    assert_reaped(pid(&output));
    let (work, output) = fixture.work("generate", serde_json::json!({}));
    sender.send(Request::Run(work)).unwrap();
    let output = output.recv_timeout(WORKER_TIMEOUT).unwrap().unwrap();
    stopping.store(true, Ordering::Release);
    sender.send(Request::Shutdown).unwrap();
    thread.join().unwrap();
    assert_reaped(pid(&output));
}

#[test]
fn shutdown_interrupts_active_generation_and_reaps_worker() {
    let fixture = Fixture::new();
    let (sender, receiver) = mpsc::channel();
    let stopping = Arc::new(AtomicBool::new(false));
    let worker_stopping = stopping.clone();
    let thread = thread::spawn(move || manage(receiver, &worker_stopping));
    let (work, output) = fixture.work("generate", serde_json::json!({"delay":30}));
    sender.send(Request::Run(work)).unwrap();
    let deadline = Instant::now() + WORKER_TIMEOUT;
    while !fixture.root.join("active").exists() {
        assert!(Instant::now() < deadline);
        thread::sleep(Duration::from_millis(20));
    }
    let worker_pid: u32 = fs::read_to_string(fixture.root.join("active"))
        .unwrap()
        .parse()
        .unwrap();
    stopping.store(true, Ordering::Release);
    sender.send(Request::Shutdown).unwrap();
    assert!(output
        .recv_timeout(WORKER_TIMEOUT)
        .unwrap()
        .unwrap_err()
        .contains("shutting down"));
    thread.join().unwrap();
    assert_reaped(worker_pid);
}
