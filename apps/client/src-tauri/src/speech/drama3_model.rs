use serde_json::{json, Value};
use std::path::PathBuf;

use crate::install::{self, store::FileState};

pub const VERSION: &str = "0.9.2-drama3-base-small";
pub const COMPONENT: &str = "speech-drama3";
const MODEL_FILE: &str = "speech/drama3/drama-3-backbone-8bit-experts-Q2_K.gguf";
pub const UNSUPPORTED_PLATFORM: &str = "Local Drama 3 requires Windows x64 or Linux x64. Choose another speech profile on this device.";

pub(super) static GENERATION: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

pub fn supported() -> bool {
    cfg!(all(
        target_arch = "x86_64",
        any(target_os = "windows", target_os = "linux")
    ))
}

pub fn installed() -> bool {
    install::installed(COMPONENT)
}

pub fn path() -> Result<PathBuf, String> {
    install::path(MODEL_FILE)
}

pub fn engine_directory() -> Result<PathBuf, String> {
    let root = install::require(COMPONENT)?.join("speech/drama3");
    Ok(if cfg!(windows) {
        root
    } else {
        root.join("linux-runtime")
    })
}

fn model_sha256() -> String {
    install::manager()
        .ok()
        .and_then(|manager| {
            manager
                .manifest()
                .files()
                .get(MODEL_FILE)
                .map(|file| file.sha256.clone())
        })
        .unwrap_or_default()
}

pub fn connection() -> Value {
    let ready = supported() && installed();
    json!({"backend":"drama3","configured":ready,"healthy":if ready { Some(true) } else { None },"error":if supported() { None } else { Some(UNSUPPORTED_PLATFORM) },"runtimeVersion":format!("audio.cpp/{VERSION}:{}",model_sha256()),"model":"drama-3","nativeRevision":false,"maxTextBytes":null,"maxSpeakers":16})
}

pub fn status() -> Result<Value, String> {
    if !supported() {
        return Err(UNSUPPORTED_PLATFORM.into());
    }
    let manager = install::manager()?;
    let manifest = manager.manifest();
    let component = manifest.component(COMPONENT).ok_or(UNSUPPORTED_PLATFORM)?;
    let current = manager.status_of(component);
    let state = match current.state {
        FileState::Complete => "installed",
        FileState::Downloading | FileState::Queued => "downloading",
        FileState::Verifying | FileState::Preparing => "verifying",
        FileState::Paused | FileState::Partial => "paused",
        FileState::Failed | FileState::Corrupt | FileState::Outdated => "failed",
        FileState::Missing => "idle",
    };
    let error = current.files.iter().find_map(|file| file.reason.clone());
    let license = manifest
        .files()
        .get(component.license.file.as_str())
        .map(|file| file.url.clone())
        .unwrap_or_default();
    Ok(
        json!({"state":state,"bytes":current.received,"totalBytes":component.download_bytes(),"error":error,"path":manager.path_of(MODEL_FILE),"licenseUrl":license}),
    )
}

pub fn execute(operation: &str, input: &Value) -> Result<Value, String> {
    if !supported() {
        return Err(UNSUPPORTED_PLATFORM.into());
    }
    let manager = install::manager()?;
    let ids = [COMPONENT.to_string()];
    match operation {
        "runtimeModelStatus" => {}
        "runtimeInstallModel" => {
            if input["acceptLicense"] != true {
                return Err(
                    "Accept the Fish Audio Community License before downloading the model.".into(),
                );
            }
            manager.start(&ids);
        }
        "runtimeCancelDownload" => manager.pause(&ids, &[]),
        "runtimeRemoveModel" => {
            let _slot = GENERATION
                .try_acquire()
                .map_err(|_| "Stop local speech generation before removing its model.")?;
            manager.delete(COMPONENT)?;
        }
        _ => return Err("Choose a supported local model operation.".into()),
    }
    status()
}
