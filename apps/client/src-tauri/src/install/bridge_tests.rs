use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use serde_json::{json, Value};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

use super::{
    build_overview, license_text, manager::Config, manager::Manager, relocate_checked,
    start_selection, store::Settings, Target,
};

struct Bridge {
    manager: Arc<Manager>,
    settings: Mutex<Settings>,
    default_location: PathBuf,
}

impl Bridge {
    async fn handle(&self, command: &str, args: Value) -> Result<Value, String> {
        let field = |name: &str| args.get(name).cloned().unwrap_or(Value::Null);
        let target = || -> Result<Target, String> {
            serde_json::from_value(field("target")).map_err(|error| error.to_string())
        };
        let strings =
            |name: &str| -> Vec<String> { serde_json::from_value(field(name)).unwrap_or_default() };
        match command {
            "install_overview" => {}
            "install_start" => start_selection(
                &self.manager,
                &strings("components"),
                &strings("acceptedLicenses"),
            )?,
            "install_pause" => {
                let target = target()?;
                self.manager.pause(&target.components, &target.paths);
            }
            "install_resume" => {
                let target = target()?;
                self.manager.resume(&target.components, &target.paths);
            }
            "install_cancel" => {
                let target = target()?;
                self.manager.cancel(&target.components, &target.paths);
            }
            "install_verify" => self.manager.verify_all(),
            "install_repair" => self.manager.repair(&strings("components")),
            "install_delete" => {
                let manager = Arc::clone(&self.manager);
                let component = field("component").as_str().unwrap_or_default().to_string();
                tokio::task::spawn_blocking(move || manager.delete(&component))
                    .await
                    .map_err(|error| error.to_string())??;
            }
            "install_set_location" => {
                let location = field("location").as_str().map(PathBuf::from);
                let destination = location
                    .clone()
                    .unwrap_or_else(|| self.default_location.clone());
                let manager = Arc::clone(&self.manager);
                tokio::task::spawn_blocking(move || relocate_checked(&manager, destination))
                    .await
                    .map_err(|error| error.to_string())??;
                self.settings.lock().unwrap().location = location;
            }
            "install_set_backend" => {
                self.settings.lock().unwrap().backend =
                    serde_json::from_value(field("backend")).map_err(|error| error.to_string())?;
            }
            "install_finish_setup" => self.settings.lock().unwrap().setup_done = true,
            "install_license" => {
                let component = field("component").as_str().unwrap_or_default().to_string();
                return license_text(Arc::clone(&self.manager), &component)
                    .await
                    .map(Value::String);
            }
            other => return Err(format!("Unexpected command {other}")),
        }
        let settings = self.settings.lock().unwrap().clone();
        serde_json::to_value(build_overview(
            &self.manager,
            &settings,
            self.default_location.clone(),
        ))
        .map_err(|error| error.to_string())
    }
}

async fn read_request(stream: &mut tokio::net::TcpStream) -> Option<(String, Vec<u8>)> {
    let mut buffer = Vec::new();
    let header_end = loop {
        if let Some(index) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
            break index + 4;
        }
        let mut chunk = [0; 4096];
        match stream.read(&mut chunk).await {
            Ok(0) | Err(_) => return None,
            Ok(count) => buffer.extend_from_slice(&chunk[..count]),
        }
    };
    let head = String::from_utf8_lossy(&buffer[..header_end]).to_string();
    let length = head
        .lines()
        .find_map(|line| {
            line.to_ascii_lowercase()
                .strip_prefix("content-length:")
                .map(|value| value.trim().parse::<usize>().unwrap_or(0))
        })
        .unwrap_or(0);
    let mut body = buffer[header_end..].to_vec();
    while body.len() < length {
        let mut chunk = [0; 4096];
        match stream.read(&mut chunk).await {
            Ok(0) | Err(_) => return None,
            Ok(count) => body.extend_from_slice(&chunk[..count]),
        }
    }
    Some((head, body))
}

async fn respond(stream: &mut tokio::net::TcpStream, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 200 OK\r\naccess-control-allow-origin: *\r\naccess-control-allow-headers: content-type\r\naccess-control-allow-methods: POST, OPTIONS\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes()).await;
    let _ = stream.write_all(body).await;
    let _ = stream.flush().await;
}

#[test]
#[ignore = "serves the real component manager to the browser harness; set MACHDOCH_COMPONENTS_DIR"]
fn serves_the_real_manager_to_the_install_ui() {
    let location = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let port: u16 = std::env::var("MACHDOCH_BRIDGE_PORT")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(43219);
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .unwrap();
    let manifest = super::manifest::canonical().for_platform(&super::manifest::current_platform());
    let manager = Manager::new(
        location.clone(),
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
    let bridge = Arc::new(Bridge {
        manager,
        settings: Mutex::new(Settings::default()),
        default_location: location,
    });
    let deadline = Instant::now() + Duration::from_secs(900);
    runtime.block_on(async move {
        let listener = TcpListener::bind(("127.0.0.1", port)).await.unwrap();
        println!("bridge listening on http://127.0.0.1:{port}");
        loop {
            let accepted = tokio::time::timeout(
                deadline.saturating_duration_since(Instant::now()),
                listener.accept(),
            )
            .await;
            let Ok(Ok((mut stream, _))) = accepted else {
                return;
            };
            let Some((head, body)) = read_request(&mut stream).await else {
                continue;
            };
            if head.starts_with("OPTIONS") {
                respond(&mut stream, b"{}").await;
                continue;
            }
            let request: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
            let command = request["command"].as_str().unwrap_or_default().to_string();
            if command == "bridge_stop" {
                respond(&mut stream, b"{\"ok\":true}").await;
                return;
            }
            let bridge = Arc::clone(&bridge);
            tokio::spawn(async move {
                let reply = match bridge.handle(&command, request["args"].clone()).await {
                    Ok(value) => json!({ "ok": true, "value": value }),
                    Err(error) => json!({ "ok": false, "error": error }),
                };
                respond(&mut stream, reply.to_string().as_bytes()).await;
            });
        }
    });
}
