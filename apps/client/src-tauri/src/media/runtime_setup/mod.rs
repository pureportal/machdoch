pub(super) mod installer;
mod process;
#[cfg(test)]
mod tests;

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::{
    error::{command_result, MediaCommandResult},
    provider_local_diffusers, MediaResult, MediaRuntimeState,
};
use crate::install::{
    self,
    manager::{DerivedHandler, DerivedJob},
    prepare,
    store::FileState,
};

pub(crate) const COMPONENT: &str = "runtime-media-python";
const ROOT: &str = "runtimes/media-python";

pub(crate) use installer::python_path;
pub(crate) static RUNTIME_USE: RwLock<()> = RwLock::new(());

const MAX_DIAGNOSTIC_CHARS: usize = 8000;
const OUTPUT_OMITTED: &str = "\n... output omitted ...\n";

fn retain_diagnostic_context(diagnostic: &str, limit: usize) -> String {
    let count = diagnostic.chars().count();
    if count <= limit {
        return diagnostic.to_string();
    }
    let retained = limit.saturating_sub(OUTPUT_OMITTED.chars().count());
    let start = retained.div_ceil(2);
    let end = retained / 2;
    diagnostic
        .chars()
        .take(start)
        .chain(OUTPUT_OMITTED.chars().take(limit))
        .chain(diagnostic.chars().skip(count - end))
        .collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    python_version: String,
    accelerators: HashMap<String, AcceleratorBundle>,
}

#[derive(Deserialize)]
struct AcceleratorBundle {
    torch: String,
    torchvision: String,
    index: String,
}

#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum SetupPhase {
    #[default]
    Idle,
    Checking,
    Downloading,
    Python,
    Dependencies,
    Verifying,
    Ready,
    Failed,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SetupStatus {
    pub(crate) phase: SetupPhase,
    pub(crate) download_percent: Option<u8>,
    pub(crate) message: String,
    pub(crate) diagnostic: Option<String>,
}

impl SetupStatus {
    fn running(phase: SetupPhase) -> Self {
        Self {
            phase,
            ..Self::default()
        }
    }

    pub(crate) fn active(&self) -> bool {
        !matches!(
            self.phase,
            SetupPhase::Idle | SetupPhase::Ready | SetupPhase::Failed
        )
    }

    fn failed(diagnostic: String) -> Self {
        let lower = diagnostic.to_ascii_lowercase();
        let message = if lower.contains("no space")
            || lower.contains("disk full")
            || lower.contains("os error 112")
        {
            "Setup ran out of space. Free up disk space, then retry setup."
        } else if lower.contains("another media studio setup") {
            "Setup is running in another window. Wait for it to finish, then retry."
        } else if lower.contains("bundled") && lower.contains("missing") {
            "Media Studio files are missing. Reinstall Machdoch, then retry setup."
        } else if lower.contains("not supported on") {
            "Setup is not available for this computer. Use a supported desktop to run local models."
        } else if lower.contains("permission denied") || lower.contains("access is denied") {
            "Setup could not save its files. Check access to the app data folder, then retry setup."
        } else if lower.contains("download")
            || lower.contains("network")
            || lower.contains("connect")
        {
            "Setup could not finish downloading. Check your connection, then retry setup."
        } else if lower.contains("timed out") {
            "Setup took too long. Retry setup."
        } else if lower.contains("graphics")
            || lower.contains("cuda")
            || lower.contains("hip error")
        {
            "Setup could not use your graphics card. Update its driver, then retry setup."
        } else {
            "Setup could not finish. Retry setup. If it fails again, open the details."
        };
        Self {
            phase: SetupPhase::Failed,
            message: message.to_string(),
            diagnostic: Some(retain_diagnostic_context(&diagnostic, MAX_DIAGNOSTIC_CHARS)),
            download_percent: None,
        }
    }
}

pub(crate) fn root(_app: &AppHandle) -> MediaResult<PathBuf> {
    install::path(ROOT)
}

fn update(app: &AppHandle, status: SetupStatus) {
    let state = app.state::<MediaRuntimeState>();
    *state
        .runtime_setup
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = status;
}

fn uv(job: &DerivedJob, root: &Path) -> MediaResult<PathBuf> {
    if cfg!(windows) {
        return Ok(root.join("uv.exe"));
    }
    let tools = root.join("tools");
    if tools.exists() {
        std::fs::remove_dir_all(&tools).map_err(|error| error.to_string())?;
    }
    prepare::extract_tar_gz(&root.join("uv.tar.gz"), &tools, &job.stop)?;
    std::fs::read_dir(&tools)
        .map_err(|error| error.to_string())?
        .filter_map(Result::ok)
        .map(|entry| entry.path().join("uv"))
        .find(|path| path.is_file())
        .ok_or_else(|| "The uv archive does not contain uv".to_string())
}

fn prepare_environment(app: &AppHandle, job: &DerivedJob) -> MediaResult<()> {
    let state = app.state::<MediaRuntimeState>();
    if state.active_count() > 0 {
        return Err("Wait for Media Studio jobs to finish, then retry setup.".to_string());
    }
    let root = job.location.join(ROOT);
    let result = (|| {
        let uv = uv(job, &root)?;
        installer::install(
            &root,
            &uv,
            &provider_local_diffusers::worker_script(app)?,
            |status| update(app, status),
        )
    })();
    match result {
        Ok(runtime) => {
            *state
                .local_diffusers_status
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(runtime);
            update(app, SetupStatus::running(SetupPhase::Ready));
            Ok(())
        }
        Err(error) => {
            *state
                .local_diffusers_status
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
            update(app, SetupStatus::failed(error.clone()));
            Err(error)
        }
    }
}

pub(crate) fn handlers(app: &AppHandle) -> Vec<(&'static str, DerivedHandler)> {
    let app = app.clone();
    let handler: DerivedHandler = Arc::new(move |job: &DerivedJob| prepare_environment(&app, job));
    vec![("media-python", handler)]
}

fn current_status(app: &AppHandle) -> MediaResult<SetupStatus> {
    let manager = install::manager()?;
    let manifest = manager.manifest();
    let component = manifest.component(COMPONENT).ok_or(
        "Setup is not available for this computer. Use a supported desktop to run local models.",
    )?;
    let status = manager.status_of(component);
    let stored = app
        .state::<MediaRuntimeState>()
        .runtime_setup
        .lock()
        .map_err(|_| "Media setup status is unavailable")?
        .clone();
    let total = component.download_bytes().max(1);
    Ok(match status.state {
        FileState::Complete => SetupStatus::running(SetupPhase::Ready),
        FileState::Downloading | FileState::Queued | FileState::Preparing if stored.active() => {
            stored
        }
        FileState::Downloading | FileState::Queued => SetupStatus {
            phase: SetupPhase::Downloading,
            download_percent: Some((status.received.saturating_mul(100) / total).min(100) as u8),
            ..SetupStatus::default()
        },
        FileState::Verifying => SetupStatus::running(SetupPhase::Verifying),
        FileState::Preparing => SetupStatus::running(SetupPhase::Dependencies),
        FileState::Failed | FileState::Corrupt => {
            let reason = status
                .files
                .iter()
                .find_map(|file| file.reason.clone())
                .unwrap_or_default();
            if stored.phase == SetupPhase::Failed {
                stored
            } else {
                SetupStatus::failed(reason)
            }
        }
        _ => SetupStatus::default(),
    })
}

#[tauri::command]
pub(crate) fn media_get_runtime_setup(app: AppHandle) -> MediaCommandResult<SetupStatus> {
    command_result("media_get_runtime_setup", current_status(&app))
}

#[tauri::command]
pub(crate) fn media_start_runtime_setup(app: AppHandle) -> MediaCommandResult<SetupStatus> {
    let result = (|| {
        if app.state::<MediaRuntimeState>().active_count() > 0 {
            return Ok(SetupStatus {
                phase: SetupPhase::Failed,
                message: "Wait for Media Studio jobs to finish, then retry setup.".to_string(),
                ..SetupStatus::default()
            });
        }
        let manager = install::manager()?;
        let ids = [COMPONENT.to_string()];
        manager.repair(&ids);
        manager.start(&ids);
        current_status(&app)
    })();
    command_result("media_start_runtime_setup", result)
}
