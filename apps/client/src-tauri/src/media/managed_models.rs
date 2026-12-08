use std::{
    fs,
    path::{Component, Path, PathBuf},
};

use rusqlite::params;
use sha2::{Digest as _, Sha256};

use super::{database, model_import, MediaResult, MediaRuntimePaths};
use crate::install::manifest::{self, ComponentSpec};

pub(crate) fn component(model_id: &str) -> Option<&'static ComponentSpec> {
    manifest::canonical().media_model(model_id)
}

pub(super) fn has_manifest(model_id: &str) -> bool {
    component(model_id).is_some()
}

pub(super) fn download_size_gb(model_id: &str) -> Option<f64> {
    component(model_id).map(|spec| spec.download_bytes() as f64 / 1_024_f64.powi(3))
}

pub(super) fn folder(spec: &ComponentSpec) -> String {
    format!("models/{}", spec.id.trim_start_matches("model-"))
}

pub(super) fn revision(spec: &ComponentSpec) -> String {
    let mut hasher = Sha256::new();
    for file in &spec.files {
        hasher.update(&file.path);
        hasher.update(&file.sha256);
    }
    format!("{:x}", hasher.finalize())
}

pub(crate) fn installed_root(model_id: &str) -> MediaResult<PathBuf> {
    let spec = component(model_id).ok_or("This model has no managed download")?;
    Ok(crate::install::require(&spec.id)?.join(folder(spec)))
}

pub(crate) fn installed_file(model_id: &str, relative_file: &str) -> MediaResult<PathBuf> {
    safe_relative_path(&installed_root(model_id)?, relative_file)
}

pub(crate) fn parts_root(component_id: &str, folder: &str) -> MediaResult<PathBuf> {
    Ok(crate::install::require(component_id)?.join(folder))
}

pub(crate) async fn install_parts(component_id: &str, folder: &str) -> MediaResult<PathBuf> {
    Ok(crate::install::install_and_wait(component_id)
        .await?
        .join(folder))
}

pub(crate) fn install_parts_blocking(component_id: &str, folder: &str) -> MediaResult<PathBuf> {
    tauri::async_runtime::block_on(install_parts(component_id, folder))
}

fn user_import_path(paths: &MediaRuntimePaths, model_id: &str) -> MediaResult<PathBuf> {
    let digest = model_id
        .strip_prefix(model_import::USER_MODEL_ID_PREFIX)
        .filter(|digest| digest.len() == 64 && digest.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or("This model is not managed by the local model store")?;
    let relative: Option<String> = database::open(paths)?
        .query_row(
            "SELECT relative_path FROM media_model_installations WHERE model_id = ?1",
            [model_id],
            |row| row.get(0),
        )
        .map_err(|_| "The model is not currently installed".to_string())?;
    let relative =
        relative.unwrap_or_else(|| format!("packages/user-{}/revisions/{digest}", &digest[..32]));
    safe_relative_path(&paths.models_root()?, &relative)
}

pub(super) fn library_path(paths: &MediaRuntimePaths, model_id: &str) -> MediaResult<PathBuf> {
    match component(model_id) {
        Some(spec) => Ok(crate::install::path(&folder(spec))?),
        None => user_import_path(paths, model_id),
    }
}

pub(super) fn library_files_present(
    paths: &MediaRuntimePaths,
    model_id: &str,
) -> MediaResult<bool> {
    match component(model_id) {
        Some(spec) => Ok(crate::install::installed(&spec.id)),
        None => Ok(user_import_path(paths, model_id)?.is_dir()),
    }
}

pub(super) fn safe_relative_path(root: &Path, value: &str) -> MediaResult<PathBuf> {
    let relative = Path::new(value);
    if value.is_empty()
        || value.contains('\\')
        || relative.is_absolute()
        || relative
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err("model manifest contains an unsafe file path".to_string());
    }
    let mut path = root.to_path_buf();
    for component in relative.components() {
        path.push(component);
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err("model storage contains a symbolic link".to_string());
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("failed to inspect model storage: {error}")),
        }
    }
    Ok(path)
}

pub(super) fn reconcile_library(connection: &rusqlite::Connection) -> MediaResult<()> {
    let timestamp = database::now();
    for spec in manifest::canonical().components.iter() {
        let Some(model_id) = spec.media_model.as_deref() else {
            continue;
        };
        if crate::install::installed(&spec.id) {
            connection
                .execute(
                    "INSERT INTO media_model_installations(model_id, revision, status, manifest_digest, bytes_on_disk,
                     installed_at, verified_at, updated_at, relative_path)
                     SELECT ?1, ?2, 'installed', ?2, ?3, ?4, ?4, ?4, NULL WHERE EXISTS(SELECT 1 FROM media_models WHERE id = ?1)
                     ON CONFLICT(model_id) DO UPDATE SET revision = excluded.revision, status = 'installed',
                     manifest_digest = excluded.manifest_digest, bytes_on_disk = excluded.bytes_on_disk,
                     error = NULL, updated_at = excluded.updated_at, relative_path = NULL
                     WHERE media_model_installations.revision != excluded.revision
                        OR media_model_installations.status != 'installed'",
                    params![model_id, revision(spec), spec.disk_bytes() as i64, timestamp],
                )
                .map_err(|error| format!("Could not recognize installed model: {error}"))?;
        } else {
            connection
                .execute(
                    "DELETE FROM media_model_installations WHERE model_id = ?1",
                    [model_id],
                )
                .map_err(|error| format!("Could not refresh installed models: {error}"))?;
        }
    }
    Ok(())
}
