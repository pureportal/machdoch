use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde::{Deserialize, Serialize};

use crate::atomic_file::{write_file_atomic, AtomicWriteOptions};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum FileState {
    Missing,
    Queued,
    Downloading,
    Paused,
    Partial,
    Verifying,
    Preparing,
    Complete,
    Failed,
    Corrupt,
    Outdated,
}

impl FileState {
    pub(crate) fn in_progress(self) -> bool {
        matches!(
            self,
            Self::Queued | Self::Downloading | Self::Verifying | Self::Preparing | Self::Paused
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileRecord {
    pub(crate) state: FileState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) modified: Option<String>,
}

impl FileRecord {
    pub(crate) fn new(state: FileState) -> Self {
        Self {
            state,
            reason: None,
            sha256: None,
            size: None,
            modified: None,
        }
    }

    pub(crate) fn failed(state: FileState, reason: String) -> Self {
        Self {
            reason: Some(reason),
            ..Self::new(state)
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StateFile {
    pub(crate) files: HashMap<String, FileRecord>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum BackendChoice {
    #[default]
    Auto,
    Directml,
    Cuda,
    Cpu,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Settings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) location: Option<PathBuf>,
    #[serde(default)]
    pub(crate) setup_done: bool,
    #[serde(default)]
    pub(crate) backend: BackendChoice,
}

pub(crate) fn state_path(location: &Path) -> PathBuf {
    location.join(".machdoch").join("install-state.json")
}

pub(crate) fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> Result<T, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("{} is damaged: {error}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(error) => Err(format!("Could not read {}: {error}", path.display())),
    }
}

pub(crate) fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
    }
    let bytes = serde_json::to_vec_pretty(value).map_err(|error| error.to_string())?;
    write_file_atomic(path, &bytes, AtomicWriteOptions::default())
        .map_err(|error| format!("Could not save {}: {error}", path.display()))
}

pub(crate) fn fingerprint(path: &Path) -> Option<(u64, String)> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    let modified = metadata
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_nanos()
        .to_string();
    Some((metadata.len(), modified))
}
