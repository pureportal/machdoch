#[cfg(test)]
mod bridge_tests;
pub(crate) mod manager;
pub(crate) mod manifest;
pub(crate) mod prepare;
pub(crate) mod store;
#[cfg(test)]
mod tests;
pub(crate) mod transfer;

use std::{
    path::{Path, PathBuf},
    sync::{Arc, OnceLock},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager as _};

use crate::{
    inference::device::{Backend, Device},
    storage_space::available_storage_bytes,
};
use manager::{ComponentStatus, Config, DerivedHandler, Manager};
use manifest::{ComponentSpec, Group};
use store::{BackendChoice, FileState, Settings};

static MANAGER: OnceLock<Arc<Manager>> = OnceLock::new();
static SETTINGS_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static BACKEND_CHOICE: std::sync::Mutex<BackendChoice> = std::sync::Mutex::new(BackendChoice::Auto);

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|root| root.join("install-settings.json"))
        .map_err(|error| format!("Could not locate the app data folder: {error}"))
}

pub(crate) fn default_location(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|root| root.join("components"))
        .map_err(|error| format!("Could not locate the app data folder: {error}"))
}

fn read_settings(app: &AppHandle) -> Result<Settings, String> {
    let path = settings_path(app)?;
    Ok(store::read_json(&path).unwrap_or_else(|error| {
        eprintln!("Using default install settings: {error}");
        Settings::default()
    }))
}

fn update_settings(
    app: &AppHandle,
    change: impl FnOnce(&mut Settings),
) -> Result<Settings, String> {
    let _guard = SETTINGS_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut settings = read_settings(app)?;
    change(&mut settings);
    store::write_json(&settings_path(app)?, &settings)?;
    Ok(settings)
}

fn handlers(app: &AppHandle) -> Vec<(&'static str, DerivedHandler)> {
    let mut handlers = prepare::handlers();
    handlers.extend(crate::voice::speech_components::handlers());
    handlers.extend(crate::media::runtime_setup::handlers(app));
    handlers.extend(crate::inference::handlers());
    handlers
}

pub(crate) fn initialize(app: &AppHandle) -> Result<(), String> {
    let settings = read_settings(app)?;
    *BACKEND_CHOICE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = settings.backend;
    let location = match settings.location {
        Some(location) => location,
        None => default_location(app)?,
    };
    let runtime = match tauri::async_runtime::handle() {
        tauri::async_runtime::RuntimeHandle::Tokio(handle) => handle,
    };
    let manifest = manifest::canonical().for_platform(&manifest::current_platform());
    let manager = Manager::new(location, manifest, Config::default(), runtime)?;
    for (kind, handler) in handlers(app) {
        manager.register(kind, handler);
    }
    MANAGER
        .set(manager)
        .map_err(|_| "The component manager is already running".to_string())
}

#[cfg(test)]
pub(crate) fn install_test_parts() {
    use sha2::Digest as _;
    static LOCATION: OnceLock<PathBuf> = OnceLock::new();
    extern "C" {
        fn atexit(callback: extern "C" fn()) -> std::ffi::c_int;
    }
    extern "C" fn remove_test_parts() {
        if let Some(location) = LOCATION.get() {
            let _ = std::fs::remove_dir_all(location);
        }
    }
    LOCATION.get_or_init(|| {
        let location =
            std::env::temp_dir().join(format!("machdoch-test-components-{}", std::process::id()));
        let content = b"{}";
        let sha256 = format!("{:x}", sha2::Sha256::digest(content));
        let components = [
            ("model-parts-sd15", "models/parts/sd15"),
            ("model-parts-sdxl", "models/parts/sdxl"),
            ("model-parts-sd-turbo", "models/parts/sd-turbo"),
            ("model-parts-wan2.2-ti2v", "models/parts/wan2.2-ti2v"),
            ("model-parts-krea", "models/parts/krea"),
            ("model-parts-qwen-image-2.1", "models/parts/qwen-image-2.1"),
        ]
        .into_iter()
        .map(|(id, folder)| {
            let path = format!("{folder}/model_index.json");
            std::fs::create_dir_all(location.join(folder)).unwrap();
            std::fs::write(location.join(&path), content).unwrap();
            ComponentSpec {
                id: id.to_string(),
                group: Group::Parts,
                name: id.to_string(),
                purpose: id.to_string(),
                license: manifest::License {
                    name: "MIT".to_string(),
                    file: path.clone(),
                    requires_acceptance: false,
                },
                platforms: Vec::new(),
                requires: Vec::new(),
                hardware: None,
                recommended: false,
                media_model: None,
                files: vec![manifest::FileSpec {
                    path,
                    repo: "fixture".to_string(),
                    revision: "fixture".to_string(),
                    source: "model_index.json".to_string(),
                    url: "https://example.invalid/model_index.json".to_string(),
                    size: content.len() as u64,
                    sha256: sha256.clone(),
                    entry: None,
                    executable: false,
                    platforms: Vec::new(),
                }],
                derived: Vec::new(),
            }
        })
        .collect();
        let runtime = Box::leak(Box::new(tokio::runtime::Runtime::new().unwrap()));
        let manager = Manager::new(
            location.clone(),
            manifest::Manifest {
                version: 1,
                components,
            },
            Config::default(),
            runtime.handle().clone(),
        )
        .unwrap();
        let ids: Vec<String> = manager
            .manifest()
            .components
            .iter()
            .map(|component| component.id.clone())
            .collect();
        let started = std::time::Instant::now();
        while !ids.iter().all(|id| manager.is_complete(id)) {
            assert!(started.elapsed() < std::time::Duration::from_secs(30));
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if MANAGER.set(manager).is_err() {
            panic!("the component manager is already running");
        }
        unsafe { atexit(remove_test_parts) };
        location
    });
}

#[cfg(test)]
pub(crate) fn use_installed_components(components: &[&str]) {
    let location = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let runtime = Box::leak(Box::new(tokio::runtime::Runtime::new().unwrap()));
    let manager = Manager::new(
        location,
        manifest::canonical().for_platform(&manifest::current_platform()),
        Config::default(),
        runtime.handle().clone(),
    )
    .unwrap();
    let started = std::time::Instant::now();
    while !components.iter().all(|id| manager.is_complete(id)) {
        assert!(started.elapsed() < std::time::Duration::from_secs(300));
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    if MANAGER.set(manager).is_err() {
        panic!("the component manager is already running");
    }
}

pub(crate) fn manager() -> Result<&'static Arc<Manager>, String> {
    MANAGER
        .get()
        .ok_or_else(|| "The component manager is not ready".to_string())
}

pub(crate) fn active_backend() -> Backend {
    resolve_backend(
        *BACKEND_CHOICE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()),
    )
}

fn resolve_backend(choice: BackendChoice) -> Backend {
    let device = Device::detect();
    match choice {
        BackendChoice::Directml if device.supports(Backend::Directml) => Backend::Directml,
        BackendChoice::Cuda if device.supports(Backend::Cuda) => Backend::Cuda,
        BackendChoice::Cpu => Backend::Cpu,
        _ => device.automatic_backend(),
    }
}

pub(crate) fn require(component: &str) -> Result<PathBuf, String> {
    let manager = manager()?;
    let manifest = manager.manifest();
    let spec = manifest
        .component(component)
        .ok_or_else(|| format!("{component} is not available on this device."))?;
    if !manager.is_complete(component) {
        return Err(format!(
            "{} is not installed. Install it under Settings > Components.",
            spec.name
        ));
    }
    Ok(manager.location())
}

fn selection(
    manifest: &manifest::Manifest,
    components: &[String],
    backend: Backend,
) -> Vec<String> {
    let mut ids = manifest.with_requirements(components);
    let runs_models = ids.iter().any(|id| {
        manifest
            .component(id)
            .filter(|spec| spec.group != Group::Runtimes)
            .and_then(|spec| spec.hardware.as_ref())
            .is_some_and(|hardware| !hardware.backends.is_empty())
    });
    let runtime = crate::inference::runtime::component(backend).to_string();
    if runs_models && !ids.contains(&runtime) && manifest.component(&runtime).is_some() {
        ids.insert(0, runtime);
    }
    ids
}

fn ensure_licenses_accepted(
    manager: &Manager,
    ids: &[String],
    accepted: &[String],
) -> Result<(), String> {
    let manifest = manager.manifest();
    let unaccepted = ids
        .iter()
        .filter(|id| !accepted.contains(id))
        .filter_map(|id| manifest.component(id))
        .filter(|component| component.license.requires_acceptance)
        .find(|component| {
            let state = manager.status_of(component).state;
            state != FileState::Complete && !state.in_progress()
        });
    match unaccepted {
        Some(component) => Err(format!(
            "{} requires accepting the {}. Install it under Settings > Components.",
            component.name, component.license.name
        )),
        None => Ok(()),
    }
}

pub(crate) fn ensure_license_accepted(component: &str) -> Result<(), String> {
    ensure_licenses_accepted(manager()?, &[component.to_string()], &[])
}

pub(crate) fn start(component: &str, license_accepted: bool) -> Result<(), String> {
    let manager = manager()?;
    let requested = [component.to_string()];
    let ids = selection(&manager.manifest(), &requested, active_backend());
    if ids.is_empty() {
        return Err(format!("{component} is not available on this device."));
    }
    let accepted: &[String] = if license_accepted { &requested } else { &[] };
    ensure_licenses_accepted(manager, &ids, accepted)?;
    ensure_space(manager, &ids)?;
    manager.start(&ids);
    Ok(())
}

fn format_bytes(bytes: u64) -> String {
    const MB: f64 = 1024.0 * 1024.0;
    const GB: f64 = MB * 1024.0;
    let value = bytes as f64;
    if value >= GB {
        format!("{:.1} GB", value / GB)
    } else {
        format!("{} MB", (value / MB).ceil() as u64)
    }
}

fn ensure_space(manager: &Manager, ids: &[String]) -> Result<(), String> {
    let manifest = manager.manifest();
    let needed = manager.remaining_bytes(ids.iter().filter_map(|id| manifest.component(id)));
    let location = manager.location();
    match available_storage_bytes(existing_ancestor(&location)) {
        Some(free) if needed > free => Err(format!(
            "Not enough free space in {}: {} needed, {} free.",
            location.display(),
            format_bytes(needed),
            format_bytes(free)
        )),
        _ => Ok(()),
    }
}

fn same_volume(first: &Path, second: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt as _;
        match (std::fs::metadata(first), std::fs::metadata(second)) {
            (Ok(first), Ok(second)) => first.dev() == second.dev(),
            _ => false,
        }
    }
    #[cfg(windows)]
    {
        let root = |path: &Path| {
            std::fs::canonicalize(path).ok().and_then(|path| {
                path.components()
                    .next()
                    .map(|component| component.as_os_str().to_ascii_lowercase())
            })
        };
        let first = root(first);
        first.is_some() && first == root(second)
    }
}

pub(crate) fn free_bytes() -> Option<u64> {
    let location = manager().ok()?.location();
    available_storage_bytes(existing_ancestor(&location))
}

pub(crate) async fn install_and_wait(component: &str) -> Result<PathBuf, String> {
    let manager = manager()?;
    let manifest = manager.manifest();
    let ids = selection(&manifest, &[component.to_string()], active_backend());
    if ids.is_empty() {
        return Err(format!("{component} is not available on this device."));
    }
    ensure_licenses_accepted(manager, &ids, &[])?;
    ensure_space(manager, &ids)?;
    manager.start(&ids);
    manager.wait_installed(&ids).await?;
    Ok(manager.location())
}

pub(crate) fn installed(component: &str) -> bool {
    MANAGER
        .get()
        .is_some_and(|manager| manager.is_complete(component))
}

pub(crate) fn path(relative: &str) -> Result<PathBuf, String> {
    Ok(manager()?.path_of(relative))
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Fit {
    Fits,
    NeedsOffloading,
    Unsupported,
}

pub(crate) fn fit(component: &ComponentSpec, device: &Device, backend: Backend) -> Fit {
    let Some(hardware) = &component.hardware else {
        return Fit::Fits;
    };
    if !hardware.backends.is_empty()
        && !hardware.backends.iter().any(|value| {
            device.supports(backend_named(value))
                && (value == backend.as_str() || component.group == Group::Runtimes)
        })
    {
        return Fit::Unsupported;
    }
    if device.ram_bytes < hardware.ram_bytes {
        return Fit::Unsupported;
    }
    let vram = device.vram_bytes(backend);
    if backend == Backend::Cpu || vram >= hardware.resident_vram_bytes {
        Fit::Fits
    } else if vram >= hardware.streamed_vram_bytes {
        Fit::NeedsOffloading
    } else {
        Fit::Unsupported
    }
}

fn backend_named(value: &str) -> Backend {
    match value {
        "directml" => Backend::Directml,
        "cuda" => Backend::Cuda,
        _ => Backend::Cpu,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ComponentView {
    id: String,
    group: Group,
    name: String,
    purpose: String,
    license_name: String,
    license_requires_acceptance: bool,
    download_bytes: u64,
    disk_bytes: u64,
    remaining_bytes: u64,
    recommended: bool,
    requires: Vec<String>,
    fit: Fit,
    #[serde(flatten)]
    status: ComponentStatus,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Overview {
    location: PathBuf,
    default_location: PathBuf,
    free_bytes: Option<u64>,
    setup_done: bool,
    backend_choice: BackendChoice,
    backend: Backend,
    device: Device,
    busy: bool,
    moving: bool,
    components: Vec<ComponentView>,
}

fn existing_ancestor(path: &Path) -> &Path {
    let mut current = path;
    while !current.exists() {
        match current.parent() {
            Some(parent) => current = parent,
            None => break,
        }
    }
    current
}

fn overview(app: &AppHandle) -> Result<Overview, String> {
    Ok(build_overview(
        manager()?,
        &read_settings(app)?,
        default_location(app)?,
    ))
}

fn build_overview(manager: &Manager, settings: &Settings, default_location: PathBuf) -> Overview {
    let device = Device::detect().clone();
    let backend = resolve_backend(settings.backend);
    let location = manager.location();
    let manifest = manager.manifest();
    let components = manifest
        .components
        .iter()
        .map(|component| ComponentView {
            id: component.id.clone(),
            group: component.group,
            name: component.name.clone(),
            purpose: component.purpose.clone(),
            license_name: component.license.name.clone(),
            license_requires_acceptance: component.license.requires_acceptance,
            download_bytes: component.download_bytes(),
            disk_bytes: component.disk_bytes(),
            remaining_bytes: manager.remaining_bytes([component]),
            recommended: component.recommended,
            requires: selection(&manifest, std::slice::from_ref(&component.id), backend)
                .into_iter()
                .filter(|id| id != &component.id)
                .collect(),
            fit: fit(component, &device, backend),
            status: manager.status_of(component),
        })
        .collect();
    Overview {
        free_bytes: available_storage_bytes(existing_ancestor(&location)),
        default_location,
        location,
        setup_done: settings.setup_done,
        backend_choice: settings.backend,
        backend,
        device,
        busy: manager.busy(),
        moving: manager.relocating(),
        components,
    }
}

fn start_selection(
    manager: &Arc<Manager>,
    components: &[String],
    accepted_licenses: &[String],
) -> Result<(), String> {
    let ids = selection(&manager.manifest(), components, active_backend());
    ensure_licenses_accepted(manager, &ids, accepted_licenses)?;
    ensure_space(manager, &ids)?;
    manager.start(&ids);
    Ok(())
}

fn relocate_checked(manager: &Arc<Manager>, destination: PathBuf) -> Result<(), String> {
    let source = manager.location();
    if !same_volume(existing_ancestor(&source), existing_ancestor(&destination)) {
        let needed = manager.stored_bytes();
        if let Some(free) = available_storage_bytes(existing_ancestor(&destination)) {
            if needed > free {
                return Err(format!(
                    "Not enough free space in {}: {} needed, {} free.",
                    destination.display(),
                    format_bytes(needed),
                    format_bytes(free)
                ));
            }
        }
    }
    manager.relocate(destination)
}

async fn license_text(manager: Arc<Manager>, component: &str) -> Result<String, String> {
    let manifest = manager.manifest();
    let spec = manifest
        .component(component)
        .ok_or("Unknown component")?
        .clone();
    let file = spec
        .files
        .iter()
        .find(|file| file.path == spec.license.file)
        .ok_or("The license file is missing from the manifest")?
        .clone();
    let path = manager.path_of(&file.path);
    let state = |manager: &Manager| {
        manager
            .status_of(&spec)
            .files
            .iter()
            .find(|view| view.path == file.path)
            .map(|view| (view.state, view.reason.clone()))
    };
    if !matches!(state(&manager), Some((FileState::Complete, _))) {
        manager.start_paths(&[file.path.clone()]);
    }
    for _ in 0..600 {
        match state(&manager) {
            Some((FileState::Complete, _)) => {
                return std::fs::read_to_string(&path)
                    .map_err(|error| format!("Could not read the license: {error}"));
            }
            Some((FileState::Failed | FileState::Corrupt, reason)) => {
                return Err(reason.unwrap_or_else(|| "Could not download the license".to_string()));
            }
            _ => tokio::time::sleep(std::time::Duration::from_millis(100)).await,
        }
    }
    Err("The license download timed out".to_string())
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Target {
    #[serde(default)]
    components: Vec<String>,
    #[serde(default)]
    paths: Vec<String>,
}

#[tauri::command]
pub(crate) async fn install_overview(app: AppHandle) -> Result<Overview, String> {
    overview(&app)
}

#[tauri::command]
pub(crate) fn install_start(
    app: AppHandle,
    components: Vec<String>,
    accepted_licenses: Vec<String>,
) -> Result<Overview, String> {
    start_selection(manager()?, &components, &accepted_licenses)?;
    overview(&app)
}

#[tauri::command]
pub(crate) fn install_pause(app: AppHandle, target: Target) -> Result<Overview, String> {
    manager()?.pause(&target.components, &target.paths);
    overview(&app)
}

#[tauri::command]
pub(crate) fn install_resume(app: AppHandle, target: Target) -> Result<Overview, String> {
    manager()?.resume(&target.components, &target.paths);
    overview(&app)
}

#[tauri::command]
pub(crate) fn install_cancel(app: AppHandle, target: Target) -> Result<Overview, String> {
    manager()?.cancel(&target.components, &target.paths);
    overview(&app)
}

#[tauri::command]
pub(crate) fn install_verify(app: AppHandle) -> Result<Overview, String> {
    manager()?.verify_all();
    overview(&app)
}

#[tauri::command]
pub(crate) fn install_repair(app: AppHandle, components: Vec<String>) -> Result<Overview, String> {
    manager()?.repair(&components);
    overview(&app)
}

#[tauri::command]
pub(crate) async fn install_delete(app: AppHandle, component: String) -> Result<Overview, String> {
    let manager = Arc::clone(manager()?);
    tauri::async_runtime::spawn_blocking(move || manager.delete(&component))
        .await
        .map_err(|error| error.to_string())??;
    overview(&app)
}

#[tauri::command]
pub(crate) async fn install_set_location(
    app: AppHandle,
    location: Option<PathBuf>,
) -> Result<Overview, String> {
    let destination = match &location {
        Some(path) if path.is_absolute() => path.clone(),
        Some(_) => return Err("Choose an absolute folder.".to_string()),
        None => default_location(&app)?,
    };
    let manager = Arc::clone(manager()?);
    tauri::async_runtime::spawn_blocking(move || relocate_checked(&manager, destination))
        .await
        .map_err(|error| error.to_string())??;
    update_settings(&app, |settings| settings.location = location)?;
    overview(&app)
}

#[tauri::command]
pub(crate) fn install_set_backend(
    app: AppHandle,
    backend: BackendChoice,
) -> Result<Overview, String> {
    update_settings(&app, |settings| settings.backend = backend)?;
    *BACKEND_CHOICE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = backend;
    overview(&app)
}

#[tauri::command]
pub(crate) fn install_finish_setup(app: AppHandle) -> Result<Overview, String> {
    update_settings(&app, |settings| settings.setup_done = true)?;
    overview(&app)
}

#[tauri::command]
pub(crate) async fn install_license(component: String) -> Result<String, String> {
    license_text(Arc::clone(manager()?), &component).await
}
