use std::{
    fs::File,
    io::{Read as _, Seek as _, SeekFrom},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, MutexGuard, PoisonError},
    thread,
    time::{Duration, Instant},
};

use machdoch_process::SupervisedChild;
use serde::Serialize;

use super::MODEL_PROCESS_STOP_TIMEOUT;

pub(crate) const MODEL_ID: &str = "qwen4-35b-a3b";
pub(crate) const CONTEXT_TOKENS: u64 = 65_536;
const COMPONENT: &str = "model-qwen4-35b-a3b";
const MODEL: &str = "models/qwen4-35b-a3b/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf";
const VISION: &str = "models/qwen4-35b-a3b/mmproj-Qwen4-35B-A3B-Q8_0.gguf";
const EXECUTABLE: &str = "runtimes/llama-cpp/llama-server.exe";
const START_TIMEOUT: Duration = Duration::from_secs(900);
const POLL_INTERVAL: Duration = Duration::from_millis(250);
const LOG_TAIL_BYTES: u64 = 1024;
const ARGUMENTS: [&str; 21] = [
    "--host",
    "127.0.0.1",
    "--no-ui",
    "--offline",
    "--jinja",
    "--parallel",
    "1",
    "--load-mode",
    "none",
    "--prio",
    "1",
    "--ubatch-size",
    "2048",
    "--cache-ram",
    "2048",
    "--ctx-checkpoints",
    "8",
    "--sleep-idle-seconds",
    "600",
    "--log-verbosity",
    "2",
];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Endpoint {
    origin: String,
    api_key: String,
}

struct ChatServer {
    process: SupervisedChild,
    endpoint: Endpoint,
    log: PathBuf,
}

#[derive(PartialEq)]
enum Readiness {
    Ready,
    Loading,
    Sleeping,
}

enum Startup {
    Ready,
    Released,
}

static SERVER: Mutex<Option<ChatServer>> = Mutex::new(None);
static STARTING: Mutex<()> = Mutex::new(());

pub(crate) fn installed() -> bool {
    crate::install::installed(COMPONENT)
}

fn server() -> MutexGuard<'static, Option<ChatServer>> {
    SERVER.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) fn endpoint(cancelled: &dyn Fn() -> bool) -> Result<Endpoint, String> {
    let _starting = STARTING.lock().unwrap_or_else(PoisonError::into_inner);
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|error| format!("The local model could not be reached: {error}"))?;
    let running = server().as_ref().map(|server| server.endpoint.clone());
    if let Some(endpoint) = running {
        if readiness(&client, &endpoint) == Readiness::Ready {
            return Ok(endpoint);
        }
    }
    launch(&crate::install::require(COMPONENT)?, &client, cancelled)
}

fn launch(
    root: &Path,
    client: &reqwest::blocking::Client,
    cancelled: &dyn Fn() -> bool,
) -> Result<Endpoint, String> {
    loop {
        crate::media::model_memory::release_idle()?;
        release();
        let _gpu = super::wait_for_gpu();
        if cancelled() {
            return Err("Starting the local model was cancelled.".to_string());
        }
        let started = ChatServer::start(root)?;
        let endpoint = started.endpoint.clone();
        *server() = Some(started);
        match wait_until_ready(client, &endpoint, cancelled) {
            Ok(Startup::Ready) => return Ok(endpoint),
            Ok(Startup::Released) => {}
            Err(error) => {
                release();
                return Err(error);
            }
        }
    }
}

pub(crate) fn release() {
    if let Some(mut server) = server().take() {
        if let Err(error) = server.process.terminate_and_reap() {
            eprintln!("The local model could not stop: {error}");
        }
        remove_log(&server.log);
    }
}

fn remove_log(path: &Path) {
    if let Err(error) = std::fs::remove_file(path) {
        eprintln!("The local model log could not be removed: {error}");
    }
}

fn wait_until_ready(
    client: &reqwest::blocking::Client,
    endpoint: &Endpoint,
    cancelled: &dyn Fn() -> bool,
) -> Result<Startup, String> {
    let deadline = Instant::now() + START_TIMEOUT;
    loop {
        if cancelled() {
            return Err("Starting the local model was cancelled.".to_string());
        }
        match server().as_mut() {
            Some(server) => server.check_running()?,
            None => return Ok(Startup::Released),
        }
        if readiness(client, endpoint) == Readiness::Ready {
            return Ok(Startup::Ready);
        }
        if Instant::now() >= deadline {
            return Err("The local model took too long to start. Close other apps that use the graphics card, then try again.".to_string());
        }
        thread::sleep(POLL_INTERVAL);
    }
}

fn readiness(client: &reqwest::blocking::Client, endpoint: &Endpoint) -> Readiness {
    let properties = client
        .get(format!("{}/props", endpoint.origin))
        .bearer_auth(&endpoint.api_key)
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .and_then(reqwest::blocking::Response::json::<serde_json::Value>);
    match properties {
        Ok(properties) if properties["is_sleeping"] == true => Readiness::Sleeping,
        Ok(_) => Readiness::Ready,
        Err(_) => Readiness::Loading,
    }
}

impl ChatServer {
    fn start(root: &Path) -> Result<Self, String> {
        let failure = |error: String| format!("The local model could not start: {error}");
        let port = TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| listener.local_addr())
            .map_err(|error| failure(error.to_string()))?
            .port();
        let mut key = [0_u8; 32];
        getrandom::fill(&mut key).map_err(|error| failure(error.to_string()))?;
        let api_key = key
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        let log = std::env::temp_dir().join(format!("machdoch-chat-{port}.log"));
        let output = File::create(&log).map_err(|error| failure(error.to_string()))?;
        let errors = output
            .try_clone()
            .map_err(|error| failure(error.to_string()))?;
        let mut command = Command::new(root.join(EXECUTABLE));
        command
            .arg("--model")
            .arg(root.join(MODEL))
            .arg("--mmproj")
            .arg(root.join(VISION))
            .args(ARGUMENTS)
            .arg("--ctx-size")
            .arg(CONTEXT_TOKENS.to_string())
            .arg("--port")
            .arg(port.to_string())
            .env("LLAMA_API_KEY", &api_key)
            .stdin(Stdio::null())
            .stdout(output)
            .stderr(errors);
        let spawned = SupervisedChild::spawn_with_required_isolation(&mut command);
        drop(command);
        let process = match spawned {
            Ok(process) => process.with_forced_termination_timeout(MODEL_PROCESS_STOP_TIMEOUT),
            Err(error) => {
                remove_log(&log);
                return Err(failure(error.to_string()));
            }
        };
        Ok(Self {
            process,
            endpoint: Endpoint {
                origin: format!("http://127.0.0.1:{port}"),
                api_key,
            },
            log,
        })
    }

    fn check_running(&mut self) -> Result<(), String> {
        let status = self
            .process
            .try_wait()
            .map_err(|error| format!("The local model could not be monitored: {error}"))?;
        match status {
            None => Ok(()),
            Some(status) => Err(format!(
                "The local model could not start ({status}). {}",
                log_tail(&self.log).unwrap_or_else(|error| error.to_string())
            )),
        }
    }
}

fn log_tail(path: &Path) -> std::io::Result<String> {
    let mut log = File::open(path)?;
    let size = log.metadata()?.len();
    log.seek(SeekFrom::Start(size.saturating_sub(LOG_TAIL_BYTES)))?;
    let mut tail = Vec::new();
    log.read_to_end(&mut tail)?;
    Ok(String::from_utf8_lossy(&tail).trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_engine_is_reported() {
        let missing = std::env::temp_dir().join("machdoch-missing-components");
        let Err(error) = ChatServer::start(&missing) else {
            panic!("a server started without an engine");
        };
        assert!(error.starts_with("The local model could not start: "));
    }

    #[test]
    fn the_log_tail_keeps_only_the_end() {
        let log =
            std::env::temp_dir().join(format!("machdoch-chat-tail-{}.log", std::process::id()));
        std::fs::write(&log, format!("{}\nout of memory\n", "x".repeat(4096))).unwrap();
        let tail = log_tail(&log).unwrap();
        std::fs::remove_file(&log).unwrap();
        assert!(tail.ends_with("out of memory"));
        assert!(tail.len() <= LOG_TAIL_BYTES as usize);
    }

    #[test]
    #[ignore = "requires MACHDOCH_COMPONENTS_DIR with the llama.cpp and Qwen4 35B components"]
    fn answers_and_stops_when_released() {
        let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(300))
            .build()
            .unwrap();
        let started = Instant::now();
        let endpoint = launch(&root, &client, &|| false).unwrap();
        eprintln!("ready after {:?}", started.elapsed());
        let answer = client
            .post(format!("{}/v1/chat/completions", endpoint.origin))
            .bearer_auth(&endpoint.api_key)
            .json(&serde_json::json!({
                "messages": [{"role": "user", "content": "What is 17 + 25? Reply with the number only."}],
                "chat_template_kwargs": {"enable_thinking": false},
                "max_tokens": 32
            }))
            .send()
            .and_then(reqwest::blocking::Response::error_for_status)
            .and_then(reqwest::blocking::Response::json::<serde_json::Value>)
            .unwrap();
        eprintln!("{answer}");
        assert_eq!(
            answer["choices"][0]["message"]["content"]
                .as_str()
                .map(str::trim),
            Some("42")
        );
        let log = server().as_ref().unwrap().log.clone();
        drop(crate::inference::claim_gpu());
        assert!(server().is_none());
        assert!(!log.exists());
        assert!(readiness(&client, &endpoint) == Readiness::Loading);
    }
}
