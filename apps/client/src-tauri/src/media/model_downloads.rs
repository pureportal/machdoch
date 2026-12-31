use serde::Serialize;

use super::{
    error::{command_result, MediaCommandResult},
    managed_models, required_text, MediaResult,
};
use crate::install::{manifest::ComponentSpec, store::FileState};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MediaModelDownload {
    model_id: String,
    display_name: String,
    state: FileState,
    bytes_total: u64,
    bytes_received: u64,
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MediaModelInstallPlan {
    model_id: String,
    display_name: String,
    component_id: String,
    download_bytes: u64,
    disk_bytes: u64,
    available_bytes: Option<u64>,
    already_installed: bool,
    license_name: String,
    license_requires_acceptance: bool,
}

fn spec(model_id: &str) -> MediaResult<&'static ComponentSpec> {
    let model_id = required_text("modelId", model_id, 128)?;
    managed_models::component(&model_id)
        .ok_or_else(|| "This model has no managed download".to_string())
}

fn download(spec: &ComponentSpec) -> MediaResult<MediaModelDownload> {
    let status = crate::install::manager()?.status_of(spec);
    Ok(MediaModelDownload {
        model_id: spec.media_model.clone().unwrap_or_default(),
        display_name: spec.name.clone(),
        state: status.state,
        bytes_total: spec.download_bytes(),
        bytes_received: status.received,
        error: status.files.into_iter().find_map(|file| file.reason),
    })
}

#[tauri::command]
pub(crate) fn media_plan_model_install(model_id: String) -> MediaCommandResult<MediaModelInstallPlan> {
    let result = spec(&model_id).map(|spec| MediaModelInstallPlan {
        model_id: spec.media_model.clone().unwrap_or_default(),
        display_name: spec.name.clone(),
        component_id: spec.id.clone(),
        download_bytes: spec.download_bytes(),
        disk_bytes: spec.disk_bytes(),
        available_bytes: crate::install::free_bytes(),
        already_installed: crate::install::installed(&spec.id),
        license_name: spec.license.name.clone(),
        license_requires_acceptance: spec.license.requires_acceptance,
    });
    command_result("media_plan_model_install", result)
}

#[tauri::command]
pub(crate) fn media_start_model_install(model_id: String) -> MediaCommandResult<MediaModelDownload> {
    let result = spec(&model_id).and_then(|spec| {
        crate::install::start(&spec.id, true)?;
        download(spec)
    });
    command_result("media_start_model_install", result)
}

#[tauri::command]
pub(crate) fn media_cancel_model_install(model_id: String) -> MediaCommandResult<MediaModelDownload> {
    let result = spec(&model_id).and_then(|spec| {
        crate::install::manager()?.cancel(std::slice::from_ref(&spec.id), &[]);
        download(spec)
    });
    command_result("media_cancel_model_install", result)
}

#[tauri::command]
pub(crate) fn media_list_model_installs() -> MediaCommandResult<Vec<MediaModelDownload>> {
    let result = (|| {
        let mut downloads = Vec::new();
        for spec in crate::install::manifest::canonical().components.iter() {
            if spec.media_model.is_none() {
                continue;
            }
            let download = download(spec)?;
            if !matches!(download.state, FileState::Missing | FileState::Complete) {
                downloads.push(download);
            }
        }
        Ok(downloads)
    })();
    command_result("media_list_model_installs", result)
}
