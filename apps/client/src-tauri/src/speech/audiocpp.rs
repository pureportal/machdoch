use serde_json::{json, Value};
use std::path::Path;
use tokio_util::sync::CancellationToken;

pub fn executable_name() -> &'static str {
    if cfg!(windows) { "audiocpp_cli.exe" } else { "audiocpp_cli" }
}

pub fn command(executable: &Path) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(executable);
    command.kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    #[cfg(target_os = "linux")]
    command.env("LD_LIBRARY_PATH", executable.parent().unwrap_or(Path::new(".")));
    command
}

fn gpu_index(devices: &str) -> Result<String, String> {
    devices.lines().filter(|line| line.ends_with("[GPU]")).find_map(|line| {
        let (backend, rest) = line.split_once(':')?;
        if backend != "Vulkan" { return None }
        let index = rest.split_whitespace().next()?;
        index.bytes().all(|byte| byte.is_ascii_digit()).then(|| index.to_string())
    }).ok_or_else(|| "No dedicated Vulkan GPU was found. Install the current graphics driver and restart Machdoch.".into())
}

pub async fn vulkan_engine(executable: &Path, engine_name: &str) -> Result<Value, String> {
    let devices = tokio::time::timeout(std::time::Duration::from_secs(30), command(executable).arg("--list-devices").output()).await
        .map_err(|_| "The Vulkan device check timed out. Restart the graphics driver.")?
        .map_err(|error| format!("The {engine_name} engine could not start: {error}"))?;
    if !devices.status.success() { return Err(format!("The {engine_name} engine could not enumerate Vulkan GPUs. Check the graphics driver.")) }
    let index = gpu_index(&String::from_utf8_lossy(&devices.stdout))?;
    Ok(json!({"device":index,"executable":executable}))
}

pub async fn run(command: tokio::process::Command, log_path: &Path, cancel: &CancellationToken, engine_name: &str) -> Result<(), String> {
    let mut command = command.into_std();
    let cancellation = cancel.clone();
    let name = engine_name.to_string();
    let worker = tauri::async_runtime::spawn_blocking(move || -> Result<std::process::ExitStatus, String> {
        let mut child = machdoch_process::SupervisedChild::spawn_with_required_isolation(&mut command).map_err(|error| format!("The {name} engine could not start: {error}"))?.with_forced_termination_timeout(crate::inference::MODEL_PROCESS_STOP_TIMEOUT);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1800);
        loop {
            if cancellation.is_cancelled() {
                child.terminate_and_reap().map_err(|error| format!("The speech engine could not stop: {error}"))?;
                return Err("Speech cancelled.".into());
            }
            if std::time::Instant::now() >= deadline {
                child.terminate_and_reap().map_err(|error| format!("The speech engine could not stop: {error}"))?;
                return Err(format!("{name} exceeded the generation time limit. Try a shorter script."));
            }
            if let Some(status) = child.try_wait().map_err(|error| format!("The speech engine could not finish: {error}"))? { return Ok(status) }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    });
    let status = worker.await.map_err(|_| "The speech engine worker could not finish.")??;
    if status.success() { return Ok(()) }
    use std::io::{Read, Seek, SeekFrom};
    let mut log = std::fs::File::open(log_path).map_err(|error| error.to_string())?;
    let size = log.metadata().map_err(|error| error.to_string())?.len();
    log.seek(SeekFrom::Start(size.saturating_sub(2048))).map_err(|error| error.to_string())?;
    let mut tail = Vec::new();
    log.take(2048).read_to_end(&mut tail).map_err(|error| error.to_string())?;
    Err(format!("{engine_name} generation failed ({status}): {}", String::from_utf8_lossy(&tail)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selects_dedicated_vulkan_gpu_and_requires_a_driver() {
        assert_eq!(gpu_index("Vulkan:0 \"AMD integrated\" [IGPU]\nVulkan:1 \"AMD RX 9070\" [GPU]\nCPU:0 [CPU]").unwrap(), "1");
        assert!(gpu_index("CPU:0 [CPU]").is_err());
        assert!(gpu_index("Vulkan:0 [IGPU]").is_err());
    }
}
