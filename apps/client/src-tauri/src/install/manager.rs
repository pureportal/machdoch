use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::Duration,
};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio_util::sync::CancellationToken;

use super::{
    manifest::{ComponentSpec, DerivedSpec, FileSpec, Manifest},
    store::{self, fingerprint, FileRecord, FileState, StateFile},
    transfer::{self, part_path, Phase, TransferError},
};

const DERIVED_VERSION: &str = "1";

pub(crate) struct DerivedJob<'a> {
    pub(crate) location: &'a Path,
    pub(crate) component: &'a ComponentSpec,
    pub(crate) spec: &'a DerivedSpec,
    pub(crate) output: PathBuf,
    pub(crate) stop: CancellationToken,
}

pub(crate) type DerivedHandler = Arc<dyn Fn(&DerivedJob) -> Result<(), String> + Send + Sync>;

#[derive(Clone)]
pub(crate) struct Config {
    pub(crate) concurrency: usize,
    pub(crate) verifiers: usize,
    pub(crate) retry_delays: Vec<Duration>,
}

fn hashing_threads() -> usize {
    std::thread::available_parallelism().map_or(1, |threads| (threads.get() / 2).clamp(1, 4))
}

impl Default for Config {
    fn default() -> Self {
        Self {
            concurrency: 3,
            verifiers: hashing_threads(),
            retry_delays: [2, 5, 15, 30, 60]
                .into_iter()
                .map(Duration::from_secs)
                .collect(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Intent {
    Run,
    Pause,
    Cancel,
    Requeue,
}

struct Active {
    stop: CancellationToken,
    intent: Intent,
}

struct Inner {
    location: PathBuf,
    manifest: Arc<Manifest>,
    records: HashMap<String, FileRecord>,
    progress: HashMap<String, u64>,
    active: HashMap<String, Active>,
    queue: VecDeque<String>,
    verify_queue: VecDeque<String>,
    verifying: HashMap<String, CancellationToken>,
    derived_running: Option<(String, Active)>,
    relocating: bool,
}

struct Reconciled {
    records: HashMap<String, FileRecord>,
    progress: HashMap<String, u64>,
    queue: VecDeque<String>,
    verify_queue: VecDeque<String>,
}

pub(crate) struct Manager {
    inner: Mutex<Inner>,
    client: reqwest::Client,
    config: Config,
    handlers: Mutex<HashMap<String, DerivedHandler>>,
    runtime: tokio::runtime::Handle,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileView {
    pub(crate) path: String,
    pub(crate) size: u64,
    pub(crate) state: FileState,
    pub(crate) received: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) reason: Option<String>,
    pub(crate) derived: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ComponentStatus {
    pub(crate) id: String,
    pub(crate) state: FileState,
    pub(crate) received: u64,
    pub(crate) files: Vec<FileView>,
}

fn lock(mutex: &Mutex<Inner>) -> MutexGuard<'_, Inner> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn receipt(
    spec: &DerivedSpec,
    records: &HashMap<String, FileRecord>,
    manifest: &Manifest,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(DERIVED_VERSION);
    hasher.update(&spec.kind);
    hasher.update(serde_json::to_vec(&spec.options).unwrap_or_default());
    if let Some(component) = owner(manifest, &spec.path) {
        let mut pins: Vec<&str> = component
            .files
            .iter()
            .map(|file| file.sha256.as_str())
            .collect();
        pins.sort_unstable();
        for pin in pins {
            hasher.update(pin);
        }
    }
    for input in &spec.inputs {
        hasher.update(input);
        hasher.update(
            records
                .get(input)
                .and_then(|record| record.sha256.clone())
                .unwrap_or_default(),
        );
    }
    format!("{:x}", hasher.finalize())
}

fn owner<'a>(manifest: &'a Manifest, derived: &str) -> Option<&'a ComponentSpec> {
    manifest
        .components
        .iter()
        .find(|component| component.derived.iter().any(|spec| spec.path == derived))
}

pub(crate) fn content_digest(path: &Path) -> Result<(u64, String), String> {
    let metadata =
        fs::symlink_metadata(path).map_err(|error| format!("{}: {error}", path.display()))?;
    if metadata.is_file() {
        return transfer::hash_file(path, None).map_err(|error| error.to_string());
    }
    let mut entries = Vec::new();
    fn walk(
        root: &Path,
        directory: &Path,
        entries: &mut Vec<(String, PathBuf)>,
    ) -> Result<(), String> {
        for entry in fs::read_dir(directory).map_err(|error| error.to_string())? {
            let entry = entry.map_err(|error| error.to_string())?;
            let kind = entry.file_type().map_err(|error| error.to_string())?;
            if kind.is_dir() && entry.file_name() != "__pycache__" {
                walk(root, &entry.path(), entries)?;
            } else if kind.is_file() {
                let relative = entry
                    .path()
                    .strip_prefix(root)
                    .map_err(|error| error.to_string())?
                    .to_string_lossy()
                    .replace('\\', "/");
                entries.push((relative, entry.path()));
            }
        }
        Ok(())
    }
    walk(path, path, &mut entries)?;
    entries.sort();
    let next = AtomicUsize::new(0);
    let mut digests: Vec<(usize, (u64, String))> = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..hashing_threads())
            .map(|_| {
                scope.spawn(|| {
                    let mut hashed = Vec::new();
                    loop {
                        let index = next.fetch_add(1, Ordering::Relaxed);
                        let Some((_, file)) = entries.get(index) else {
                            return Ok(hashed);
                        };
                        hashed.push((index, transfer::hash_file(file, None).map_err(|error| error.to_string())?));
                    }
                })
            })
            .collect();
        workers
            .into_iter()
            .map(|worker| worker.join().unwrap_or_else(|_| Err("Hashing stopped unexpectedly".to_string())))
            .collect::<Result<Vec<_>, String>>()
    })?
    .into_iter()
    .flatten()
    .collect();
    digests.sort_unstable_by_key(|(index, _)| *index);
    let mut hasher = Sha256::new();
    let mut total = 0;
    for ((relative, _), (_, (size, digest))) in entries.iter().zip(digests) {
        total += size;
        hasher.update(relative);
        hasher.update(digest);
    }
    Ok((total, format!("{:x}", hasher.finalize())))
}

fn remove_path(path: &Path) -> std::io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

fn move_path(source: &Path, destination: &Path) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
    }
    if fs::rename(source, destination).is_ok() {
        return Ok(());
    }
    fn copy(source: &Path, destination: &Path) -> std::io::Result<()> {
        if fs::symlink_metadata(source)?.is_dir() {
            fs::create_dir_all(destination)?;
            for entry in fs::read_dir(source)? {
                let entry = entry?;
                copy(&entry.path(), &destination.join(entry.file_name()))?;
            }
            return Ok(());
        }
        fs::copy(source, destination)?;
        fs::File::open(destination)?.sync_all()
    }
    copy(source, destination)
        .map_err(|error| format!("Could not move {}: {error}", source.display()))?;
    remove_path(source).map_err(|error| format!("Could not remove {}: {error}", source.display()))
}

impl Manager {
    pub(crate) fn new(
        location: PathBuf,
        manifest: Manifest,
        config: Config,
        runtime: tokio::runtime::Handle,
    ) -> Result<Arc<Self>, String> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(30))
            .read_timeout(Duration::from_secs(120))
            .user_agent(concat!("machdoch/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|error| error.to_string())?;
        let manager = Arc::new(Self {
            inner: Mutex::new(Inner {
                location,
                manifest: Arc::new(manifest),
                records: HashMap::new(),
                progress: HashMap::new(),
                active: HashMap::new(),
                queue: VecDeque::new(),
                verify_queue: VecDeque::new(),
                verifying: HashMap::new(),
                derived_running: None,
                relocating: false,
            }),
            client,
            config,
            handlers: Mutex::new(HashMap::new()),
            runtime,
        });
        manager.load()?;
        Ok(manager)
    }

    pub(crate) fn register(&self, kind: &str, handler: DerivedHandler) {
        self.handlers
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .insert(kind.to_string(), handler);
    }

    pub(crate) fn location(&self) -> PathBuf {
        lock(&self.inner).location.clone()
    }

    pub(crate) fn manifest(&self) -> Arc<Manifest> {
        Arc::clone(&lock(&self.inner).manifest)
    }

    pub(crate) fn relocating(&self) -> bool {
        lock(&self.inner).relocating
    }

    pub(crate) fn path_of(&self, relative: &str) -> PathBuf {
        lock(&self.inner).location.join(relative)
    }

    fn load(self: &Arc<Self>) -> Result<(), String> {
        let mut inner = lock(&self.inner);
        let state_path = store::state_path(&inner.location);
        let saved: StateFile = store::read_json(&state_path).unwrap_or_else(|error| {
            eprintln!("Rebuilding the install state from the files on disk: {error}");
            StateFile::default()
        });
        let reconciled = reconcile(&inner.location, &inner.manifest, &saved.files);
        inner.records = reconciled.records;
        inner.progress = reconciled.progress;
        inner.queue = reconciled.queue;
        inner.verify_queue = reconciled.verify_queue;
        drop(inner);
        self.persist();
        self.pump();
        Ok(())
    }

    fn persist(&self) {
        let inner = lock(&self.inner);
        let state = StateFile {
            files: inner.records.clone(),
        };
        let path = store::state_path(&inner.location);
        drop(inner);
        if let Err(error) = store::write_json(&path, &state) {
            eprintln!("Could not save the install state: {error}");
        }
    }

    fn set(&self, path: &str, record: FileRecord) {
        lock(&self.inner).records.insert(path.to_string(), record);
    }

    fn component_paths(manifest: &Manifest, ids: &[String]) -> (Vec<String>, Vec<String>) {
        let mut files = Vec::new();
        let mut derived = Vec::new();
        for id in manifest.with_requirements(ids) {
            if let Some(component) = manifest.component(&id) {
                files.extend(component.files.iter().map(|file| file.path.clone()));
                derived.extend(component.derived.iter().map(|spec| spec.path.clone()));
            }
        }
        (files, derived)
    }

    fn target_paths(manifest: &Manifest, components: &[String], paths: &[String]) -> Vec<String> {
        let mut selected: Vec<String> = paths.to_vec();
        for id in components {
            if let Some(component) = manifest.component(id) {
                selected.extend(component.files.iter().map(|file| file.path.clone()));
                selected.extend(component.derived.iter().map(|spec| spec.path.clone()));
            }
        }
        let mut seen = HashSet::new();
        selected.retain(|path| seen.insert(path.clone()));
        selected
    }

    fn exclusive_targets(&self, manifest: &Manifest, components: &[String], paths: &[String]) -> Vec<String> {
        let needed_elsewhere: HashSet<String> = manifest
            .components
            .iter()
            .filter(|other| !components.contains(&other.id) && self.status_of(other).state.in_progress())
            .flat_map(|other| Self::target_paths(manifest, &[other.id.clone()], &[]))
            .collect();
        let mut targets = Self::target_paths(manifest, components, paths);
        targets.retain(|path| paths.contains(path) || !needed_elsewhere.contains(path));
        targets
    }

    pub(crate) fn start(self: &Arc<Self>, components: &[String]) {
        self.enqueue(components, &[], |state| {
            !matches!(state, FileState::Complete | FileState::Verifying)
        });
    }

    pub(crate) fn start_paths(self: &Arc<Self>, paths: &[String]) {
        self.enqueue(&[], paths, |state| {
            !matches!(state, FileState::Complete | FileState::Verifying)
        });
    }

    pub(crate) fn resume(self: &Arc<Self>, components: &[String], paths: &[String]) {
        let manifest = self.manifest();
        let mut targets = Self::target_paths(&manifest, components, paths);
        if !components.is_empty() {
            targets.extend(Self::component_paths(&manifest, components).0);
        }
        self.enqueue(&[], &targets, |state| {
            matches!(
                state,
                FileState::Paused
                    | FileState::Partial
                    | FileState::Failed
                    | FileState::Missing
                    | FileState::Outdated
            )
        });
    }

    pub(crate) fn repair(self: &Arc<Self>, components: &[String]) {
        let ids = if components.is_empty() {
            self.manifest()
                .components
                .iter()
                .map(|component| component.id.clone())
                .collect()
        } else {
            components.to_vec()
        };
        let manifest = self.manifest();
        let (files, derived) = Self::component_paths(&manifest, &ids);
        let targets: Vec<String> = files.into_iter().chain(derived).collect();
        self.enqueue(&[], &targets, |state| {
            matches!(state, FileState::Failed | FileState::Corrupt)
        });
    }

    fn enqueue(
        self: &Arc<Self>,
        components: &[String],
        paths: &[String],
        eligible: impl Fn(FileState) -> bool,
    ) {
        let manifest = self.manifest();
        let (mut files, derived) = Self::component_paths(&manifest, components);
        let derived_paths: HashSet<String> = manifest
            .components
            .iter()
            .flat_map(|component| component.derived.iter().map(|spec| spec.path.clone()))
            .collect();
        files.extend(
            paths
                .iter()
                .filter(|path| !derived_paths.contains(*path))
                .cloned(),
        );
        let mut wanted_derived: Vec<String> = derived;
        wanted_derived.extend(
            paths
                .iter()
                .filter(|path| derived_paths.contains(*path))
                .cloned(),
        );
        {
            let mut inner = lock(&self.inner);
            for path in files {
                let state = inner
                    .records
                    .get(&path)
                    .map_or(FileState::Missing, |record| record.state);
                if inner.active.contains_key(&path)
                    || inner.queue.contains(&path)
                    || !eligible(state)
                {
                    continue;
                }
                if state == FileState::Outdated {
                    let _ = remove_path(&inner.location.join(&path));
                }
                inner
                    .records
                    .insert(path.clone(), FileRecord::new(FileState::Queued));
                inner.queue.push_back(path);
            }
            for path in wanted_derived {
                let state = inner
                    .records
                    .get(&path)
                    .map_or(FileState::Missing, |record| record.state);
                if eligible(state) && state != FileState::Complete {
                    inner
                        .records
                        .insert(path, FileRecord::new(FileState::Queued));
                }
            }
        }
        self.persist();
        self.pump();
    }

    pub(crate) fn pause(self: &Arc<Self>, components: &[String], paths: &[String]) {
        let manifest = self.manifest();
        let targets = self.exclusive_targets(&manifest, components, paths);
        {
            let mut inner = lock(&self.inner);
            for path in &targets {
                if let Some(active) = inner.active.get_mut(path) {
                    active.intent = Intent::Pause;
                    active.stop.cancel();
                } else if let Some((_, active)) = inner
                    .derived_running
                    .as_mut()
                    .filter(|(running, _)| running == path)
                {
                    active.intent = Intent::Pause;
                    active.stop.cancel();
                } else if inner.queue.contains(path) {
                    inner.queue.retain(|queued| queued != path);
                    inner
                        .records
                        .insert(path.clone(), FileRecord::new(FileState::Paused));
                } else if inner.records.get(path).is_some_and(|record| {
                    matches!(record.state, FileState::Partial | FileState::Queued)
                }) {
                    inner
                        .records
                        .insert(path.clone(), FileRecord::new(FileState::Paused));
                }
            }
        }
        self.persist();
    }

    pub(crate) fn cancel(self: &Arc<Self>, components: &[String], paths: &[String]) {
        let manifest = self.manifest();
        let targets = self.exclusive_targets(&manifest, components, paths);
        {
            let mut inner = lock(&self.inner);
            for path in &targets {
                if let Some(active) = inner.active.get_mut(path) {
                    active.intent = Intent::Cancel;
                    active.stop.cancel();
                    continue;
                }
                if let Some((_, active)) = inner
                    .derived_running
                    .as_mut()
                    .filter(|(running, _)| running == path)
                {
                    active.intent = Intent::Cancel;
                    active.stop.cancel();
                    continue;
                }
                inner.queue.retain(|queued| queued != path);
                let state = inner
                    .records
                    .get(path)
                    .map_or(FileState::Missing, |record| record.state);
                if matches!(
                    state,
                    FileState::Queued | FileState::Paused | FileState::Partial | FileState::Failed
                ) {
                    let _ = fs::remove_file(part_path(&inner.location.join(path)));
                    inner.progress.remove(path);
                    inner
                        .records
                        .insert(path.clone(), FileRecord::new(FileState::Missing));
                }
            }
        }
        self.persist();
    }

    pub(crate) fn delete(self: &Arc<Self>, component_id: &str) -> Result<(), String> {
        let manifest = self.manifest();
        let component = manifest
            .component(component_id)
            .ok_or("Unknown component")?
            .clone();
        let keep: HashSet<String> = manifest
            .components
            .iter()
            .filter(|other| {
                other.id != component_id && self.status_of(other).state != FileState::Missing
            })
            .flat_map(|other| {
                other
                    .files
                    .iter()
                    .map(|file| file.path.clone())
                    .chain(other.derived.iter().map(|spec| spec.path.clone()))
            })
            .collect();
        let targets: Vec<String> = component
            .files
            .iter()
            .map(|file| file.path.clone())
            .chain(component.derived.iter().map(|spec| spec.path.clone()))
            .filter(|path| !keep.contains(path))
            .collect();
        self.cancel(&[], &targets);
        if !self.wait_idle(&targets) {
            return Err(format!(
                "{} is still stopping. Try again in a moment.",
                component.name
            ));
        }
        let location = self.location();
        for path in &targets {
            let absolute = location.join(path);
            remove_path(&absolute).map_err(|error| format!("Could not delete {path}: {error}"))?;
            let _ = fs::remove_file(part_path(&absolute));
            self.set(path, FileRecord::new(FileState::Missing));
        }
        self.persist();
        Ok(())
    }

    fn wait_idle(&self, paths: &[String]) -> bool {
        for _ in 0..600 {
            let inner = lock(&self.inner);
            let busy = paths
                .iter()
                .any(|path| inner.active.contains_key(path) || inner.verifying.contains_key(path))
                || inner
                    .derived_running
                    .as_ref()
                    .is_some_and(|(path, _)| paths.contains(path));
            drop(inner);
            if !busy {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        false
    }

    pub(crate) fn verify_all(self: &Arc<Self>) {
        {
            let mut inner = lock(&self.inner);
            let location = inner.location.clone();
            let paths: Vec<String> = inner.records.keys().cloned().collect();
            for path in paths {
                let state = inner.records[&path].state;
                if inner.active.contains_key(&path)
                    || inner.verifying.contains_key(&path)
                    || inner.verify_queue.contains(&path)
                {
                    continue;
                }
                if location.join(&path).exists()
                    && matches!(
                        state,
                        FileState::Complete
                            | FileState::Corrupt
                            | FileState::Outdated
                            | FileState::Failed
                            | FileState::Missing
                    )
                {
                    let previous = inner.records[&path].clone();
                    inner.records.insert(
                        path.clone(),
                        FileRecord {
                            state: FileState::Verifying,
                            ..previous
                        },
                    );
                    inner.verify_queue.push_back(path);
                }
            }
        }
        self.persist();
        self.pump();
    }

    pub(crate) fn relocate(self: &Arc<Self>, destination: PathBuf) -> Result<(), String> {
        let (source, paths) = {
            let mut inner = lock(&self.inner);
            if inner.location == destination {
                return Ok(());
            }
            if destination.starts_with(&inner.location) {
                return Err("Choose a folder outside the current component folder.".to_string());
            }
            if inner.relocating {
                return Err("Components are already being moved.".to_string());
            }
            inner.relocating = true;
            for active in inner.active.values_mut() {
                active.intent = Intent::Requeue;
                active.stop.cancel();
            }
            for stop in inner.verifying.values() {
                stop.cancel();
            }
            if let Some((_, active)) = inner.derived_running.as_mut() {
                active.intent = Intent::Requeue;
                active.stop.cancel();
            }
            (
                inner.location.clone(),
                inner.records.keys().cloned().collect::<Vec<_>>(),
            )
        };
        let result = if self.wait_idle(&paths) {
            move_components(&source, &destination, &paths)
        } else {
            Err("Downloads are still stopping. Try again in a moment.".to_string())
        };
        {
            let mut inner = lock(&self.inner);
            inner.relocating = false;
            if result.is_ok() {
                inner.location = destination;
            }
            let records = std::mem::take(&mut inner.records);
            let reconciled = reconcile(&inner.location, &inner.manifest, &records);
            inner.records = reconciled.records;
            inner.progress = reconciled.progress;
            inner.queue = reconciled.queue;
            inner.verify_queue = reconciled.verify_queue;
        }
        self.persist();
        self.pump();
        result
    }

    pub(crate) fn stored_bytes(&self) -> u64 {
        let inner = lock(&self.inner);
        let complete = |path: &str| {
            inner
                .records
                .get(path)
                .is_some_and(|record| record.state == FileState::Complete)
        };
        let mut seen = HashSet::new();
        let mut total = inner.progress.values().sum::<u64>();
        for component in &inner.manifest.components {
            for file in &component.files {
                if seen.insert(file.path.as_str()) && complete(&file.path) {
                    total += file.size;
                }
            }
            for derived in &component.derived {
                if seen.insert(derived.path.as_str()) && complete(&derived.path) {
                    total += derived.size;
                }
            }
        }
        total
    }

    pub(crate) fn remaining_bytes<'a>(
        &self,
        components: impl IntoIterator<Item = &'a ComponentSpec>,
    ) -> u64 {
        let inner = lock(&self.inner);
        let complete = |path: &str| {
            inner
                .records
                .get(path)
                .is_some_and(|record| record.state == FileState::Complete)
        };
        let mut seen = HashSet::new();
        let mut total = 0;
        for component in components {
            for file in &component.files {
                if !seen.insert(file.path.as_str()) || complete(&file.path) {
                    continue;
                }
                let received = inner.progress.get(&file.path).copied().unwrap_or(0);
                total += file.transfer_size().saturating_sub(received);
                if file.entry.is_some() {
                    total += file.size;
                }
            }
            for derived in &component.derived {
                if seen.insert(derived.path.as_str()) && !complete(&derived.path) {
                    total += derived.size;
                }
            }
        }
        total
    }

    pub(crate) fn status_of(&self, component: &ComponentSpec) -> ComponentStatus {
        let inner = lock(&self.inner);
        let mut files = Vec::new();
        for file in &component.files {
            let record = inner.records.get(&file.path);
            let state = record.map_or(FileState::Missing, |record| record.state);
            let received = match state {
                FileState::Complete => file.transfer_size(),
                _ => inner.progress.get(&file.path).copied().unwrap_or(0),
            };
            files.push(FileView {
                path: file.path.clone(),
                size: file.transfer_size(),
                state,
                received: received.min(file.transfer_size()),
                reason: record.and_then(|record| record.reason.clone()),
                derived: false,
            });
        }
        for spec in &component.derived {
            let record = inner.records.get(&spec.path);
            let state = record.map_or(FileState::Missing, |record| record.state);
            files.push(FileView {
                path: spec.path.clone(),
                size: spec.size,
                state,
                received: if state == FileState::Complete {
                    spec.size
                } else {
                    0
                },
                reason: record.and_then(|record| record.reason.clone()),
                derived: true,
            });
        }
        drop(inner);
        let state = aggregate(files.iter().map(|file| file.state));
        let received = files
            .iter()
            .filter(|file| !file.derived)
            .map(|file| file.received)
            .sum();
        ComponentStatus {
            id: component.id.clone(),
            state,
            received,
            files,
        }
    }

    pub(crate) fn is_complete(&self, component_id: &str) -> bool {
        let manifest = self.manifest();
        manifest
            .with_requirements(&[component_id.to_string()])
            .iter()
            .all(|id| {
                manifest
                    .component(id)
                    .is_some_and(|component| self.status_of(component).state == FileState::Complete)
            })
    }

    pub(crate) async fn wait_installed(&self, ids: &[String]) -> Result<(), String> {
        let manifest = self.manifest();
        loop {
            if ids.iter().all(|id| self.is_complete(id)) {
                return Ok(());
            }
            for id in ids {
                let spec = manifest
                    .component(id)
                    .ok_or_else(|| format!("{id} is not available on this device."))?;
                let status = self.status_of(spec);
                match status.state {
                    FileState::Failed | FileState::Corrupt => {
                        let reason = status
                            .files
                            .iter()
                            .find_map(|file| file.reason.clone())
                            .unwrap_or_default();
                        return Err(format!("{} could not be installed. {reason}", spec.name)
                            .trim()
                            .to_string());
                    }
                    FileState::Paused => {
                        return Err(format!(
                            "{} is paused. Resume it in Settings > Components.",
                            spec.name
                        ))
                    }
                    FileState::Missing | FileState::Partial if !self.relocating() => {
                        return Err(format!("The {} download was cancelled.", spec.name))
                    }
                    _ => {}
                }
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }

    pub(crate) fn busy(&self) -> bool {
        let inner = lock(&self.inner);
        !inner.active.is_empty()
            || !inner.queue.is_empty()
            || !inner.verifying.is_empty()
            || !inner.verify_queue.is_empty()
            || inner.derived_running.is_some()
            || inner.relocating
    }

    fn pump(self: &Arc<Self>) {
        let mut inner = lock(&self.inner);
        if inner.relocating {
            return;
        }
        while inner.active.len() < self.config.concurrency {
            let Some(path) = inner.queue.pop_front() else {
                break;
            };
            let Some(file) = inner
                .manifest
                .files()
                .get(path.as_str())
                .map(|file| (*file).clone())
            else {
                continue;
            };
            let stop = CancellationToken::new();
            inner.active.insert(
                path.clone(),
                Active {
                    stop: stop.clone(),
                    intent: Intent::Run,
                },
            );
            inner
                .records
                .insert(path.clone(), FileRecord::new(FileState::Downloading));
            let destination = inner.location.join(&path);
            let manager = Arc::clone(self);
            self.runtime.spawn(async move {
                let outcome = manager.run_transfer(&file, &destination, &stop).await;
                manager.finish_transfer(&file, &destination, outcome);
            });
        }
        while inner.verifying.len() < self.config.verifiers {
            let Some(path) = inner.verify_queue.pop_front() else {
                break;
            };
            let stop = CancellationToken::new();
            inner.verifying.insert(path.clone(), stop.clone());
            let manager = Arc::clone(self);
            self.runtime
                .spawn_blocking(move || manager.run_verification(&path, &stop));
        }
        if inner.derived_running.is_none() {
            if let Some((component, spec)) = next_derived(&inner) {
                let stop = CancellationToken::new();
                inner.derived_running = Some((
                    spec.path.clone(),
                    Active {
                        stop: stop.clone(),
                        intent: Intent::Run,
                    },
                ));
                inner
                    .records
                    .insert(spec.path.clone(), FileRecord::new(FileState::Preparing));
                let manager = Arc::clone(self);
                self.runtime
                    .spawn_blocking(move || manager.run_derived(&component, &spec, &stop));
            }
        }
    }

    async fn run_transfer(
        self: &Arc<Self>,
        file: &FileSpec,
        destination: &Path,
        stop: &CancellationToken,
    ) -> Result<(), TransferError> {
        let manager = Arc::clone(self);
        let path = file.path.clone();
        let progress = move |phase: Phase| {
            let mut inner = lock(&manager.inner);
            match phase {
                Phase::Downloading(bytes) => {
                    inner.progress.insert(path.clone(), bytes);
                    if let Some(record) = inner.records.get_mut(&path) {
                        record.reason = None;
                    }
                }
                Phase::Verifying => {
                    inner
                        .records
                        .insert(path.clone(), FileRecord::new(FileState::Verifying));
                }
            }
        };
        let retry = |reason: &str| {
            self.set(
                &file.path,
                FileRecord::failed(FileState::Downloading, format!("Retrying: {reason}")),
            )
        };
        transfer::transfer_with_retries(
            &self.client,
            file,
            destination,
            stop,
            &self.config.retry_delays,
            &progress,
            &retry,
        )
        .await
    }

    fn finish_transfer(
        self: &Arc<Self>,
        file: &FileSpec,
        destination: &Path,
        outcome: Result<(), TransferError>,
    ) {
        {
            let mut inner = lock(&self.inner);
            let intent = inner
                .active
                .remove(&file.path)
                .map_or(Intent::Run, |active| active.intent);
            let part_exists = part_path(destination).exists();
            let record = match outcome {
                Ok(()) => {
                    let (size, modified) = fingerprint(destination).unwrap_or_default();
                    FileRecord {
                        state: FileState::Complete,
                        reason: None,
                        sha256: Some(file.sha256.clone()),
                        size: Some(size),
                        modified: Some(modified),
                    }
                }
                Err(TransferError::Stopped) => match intent {
                    Intent::Cancel => {
                        let _ = fs::remove_file(part_path(destination));
                        FileRecord::new(FileState::Missing)
                    }
                    Intent::Pause => FileRecord::new(FileState::Paused),
                    Intent::Requeue => FileRecord::new(FileState::Queued),
                    Intent::Run => FileRecord::new(if part_exists {
                        FileState::Partial
                    } else {
                        FileState::Missing
                    }),
                },
                Err(TransferError::Corrupt(reason)) => {
                    FileRecord::failed(FileState::Corrupt, reason)
                }
                Err(TransferError::Retryable(reason) | TransferError::Fatal(reason)) => {
                    FileRecord::failed(FileState::Failed, reason)
                }
            };
            match fs::metadata(part_path(destination)) {
                Ok(metadata) if record.state != FileState::Complete => {
                    inner.progress.insert(file.path.clone(), metadata.len());
                }
                _ => {
                    inner.progress.remove(&file.path);
                }
            }
            inner.records.insert(file.path.clone(), record);
        }
        self.persist();
        self.pump();
    }

    fn run_verification(self: &Arc<Self>, path: &str, stop: &CancellationToken) {
        let (location, manifest, previous) = {
            let inner = lock(&self.inner);
            (
                inner.location.clone(),
                inner.manifest.clone(),
                inner.records.get(path).cloned(),
            )
        };
        let absolute = location.join(path);
        let files = manifest.files();
        let record = if let Some(file) = files.get(path) {
            match transfer::hash_file(&absolute, Some(stop)) {
                Ok((size, digest)) if size == file.size && digest == file.sha256 => {
                    let (size, modified) = fingerprint(&absolute).unwrap_or_default();
                    Some(FileRecord {
                        state: FileState::Complete,
                        reason: None,
                        sha256: Some(digest),
                        size: Some(size),
                        modified: Some(modified),
                    })
                }
                Ok((_, digest)) => {
                    let known_previous = previous
                        .as_ref()
                        .and_then(|record| record.sha256.as_deref())
                        .is_some_and(|previous| previous == digest);
                    Some(if known_previous {
                        FileRecord::failed(
                            FileState::Outdated,
                            "A newer version is available".to_string(),
                        )
                    } else {
                        FileRecord::failed(
                            FileState::Corrupt,
                            "The file does not match its checksum".to_string(),
                        )
                    })
                }
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => None,
                Err(error) => Some(FileRecord::failed(FileState::Failed, error.to_string())),
            }
        } else {
            let spec = manifest
                .components
                .iter()
                .flat_map(|component| component.derived.iter())
                .find(|spec| spec.path == path)
                .cloned();
            spec.map(|spec| {
                let inner = lock(&self.inner);
                let expected = receipt(&spec, &inner.records, &manifest);
                drop(inner);
                match (content_digest(&absolute), previous.clone()) {
                    (Ok((_, digest)), Some(record))
                        if record.modified.as_deref() == Some(digest.as_str()) =>
                    {
                        if record.sha256.as_deref() == Some(expected.as_str()) {
                            FileRecord {
                                state: FileState::Complete,
                                reason: None,
                                ..record
                            }
                        } else {
                            FileRecord::failed(
                                FileState::Outdated,
                                "Its inputs changed".to_string(),
                            )
                        }
                    }
                    (Ok(_), _) => FileRecord::failed(
                        FileState::Corrupt,
                        "The prepared files changed".to_string(),
                    ),
                    (Err(error), _) => FileRecord::failed(FileState::Failed, error),
                }
            })
        };
        {
            let mut inner = lock(&self.inner);
            inner.verifying.remove(path);
            if let Some(record) = record {
                inner.records.insert(path.to_string(), record);
            } else if let Some(previous) = previous {
                inner.records.insert(path.to_string(), previous);
            }
        }
        self.persist();
        self.pump();
    }

    fn run_derived(
        self: &Arc<Self>,
        component: &ComponentSpec,
        spec: &DerivedSpec,
        stop: &CancellationToken,
    ) {
        let handler = self
            .handlers
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(&spec.kind)
            .cloned();
        let location = self.location();
        let output = location.join(&spec.path);
        let result = match handler {
            None => Err(format!(
                "No preparation step is available for {}",
                spec.kind
            )),
            Some(handler) => {
                let _ = remove_path(&output);
                let job = DerivedJob {
                    location: &location,
                    component,
                    spec,
                    output: output.clone(),
                    stop: stop.clone(),
                };
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handler(&job)))
                    .unwrap_or_else(
                        |_| Err("The preparation step stopped unexpectedly".to_string()),
                    )
                    .and_then(|()| content_digest(&output))
            }
        };
        {
            let mut inner = lock(&self.inner);
            let intent = inner
                .derived_running
                .take()
                .map_or(Intent::Run, |(_, active)| active.intent);
            let record = match result {
                Ok((size, digest)) => FileRecord {
                    state: FileState::Complete,
                    reason: None,
                    sha256: Some(receipt(spec, &inner.records, &inner.manifest)),
                    size: Some(size),
                    modified: Some(digest),
                },
                Err(_) if stop.is_cancelled() => {
                    let _ = remove_path(&output);
                    FileRecord::new(match intent {
                        Intent::Cancel => FileState::Missing,
                        Intent::Pause => FileState::Paused,
                        Intent::Run | Intent::Requeue => FileState::Queued,
                    })
                }
                Err(reason) => {
                    let _ = remove_path(&output);
                    FileRecord::failed(FileState::Failed, reason)
                }
            };
            inner.records.insert(spec.path.clone(), record);
        }
        self.persist();
        self.pump();
    }
}

fn next_derived(inner: &Inner) -> Option<(ComponentSpec, DerivedSpec)> {
    for component in &inner.manifest.components {
        for spec in &component.derived {
            let queued = inner
                .records
                .get(&spec.path)
                .is_some_and(|record| record.state == FileState::Queued);
            let complete = |path: &String| {
                inner
                    .records
                    .get(path)
                    .is_some_and(|record| record.state == FileState::Complete)
            };
            let required = inner.manifest.with_requirements(&component.requires);
            let requirements_ready = required
                .iter()
                .filter_map(|id| inner.manifest.component(id))
                .all(|required| {
                    required.files.iter().all(|file| complete(&file.path))
                        && required
                            .derived
                            .iter()
                            .all(|derived| complete(&derived.path))
                });
            let ready = requirements_ready
                && component.files.iter().all(|file| complete(&file.path))
                && spec.inputs.iter().all(complete);
            if queued && ready {
                return Some((component.clone(), spec.clone()));
            }
        }
    }
    None
}

fn partial_length(location: &Path, path: &str) -> Option<u64> {
    fs::metadata(part_path(&location.join(path)))
        .ok()
        .map(|metadata| metadata.len())
}

fn reconcile(
    location: &Path,
    manifest: &Manifest,
    saved: &HashMap<String, FileRecord>,
) -> Reconciled {
    let mut records = HashMap::new();
    let mut progress = HashMap::new();
    let mut queue = VecDeque::new();
    let mut verify_queue = VecDeque::new();
    for component in &manifest.components {
        for file in &component.files {
            if records.contains_key(&file.path) {
                continue;
            }
            let record = reconcile_file(location, file, saved.get(&file.path));
            match record.state {
                FileState::Verifying => verify_queue.push_back(file.path.clone()),
                FileState::Queued => queue.push_back(file.path.clone()),
                _ => {}
            }
            if record.state != FileState::Complete {
                if let Some(length) = partial_length(location, &file.path) {
                    progress.insert(file.path.clone(), length);
                }
            }
            records.insert(file.path.clone(), record);
        }
    }
    for component in &manifest.components {
        for derived in &component.derived {
            let expected = receipt(derived, &records, manifest);
            let output_exists = location.join(&derived.path).exists();
            let record = match saved.get(&derived.path).cloned() {
                Some(record) if output_exists && record.state == FileState::Complete => {
                    if record.sha256.as_deref() == Some(expected.as_str()) {
                        record
                    } else {
                        FileRecord {
                            state: FileState::Outdated,
                            ..record
                        }
                    }
                }
                Some(record) if matches!(record.state, FileState::Failed | FileState::Paused) => {
                    record
                }
                Some(record)
                    if matches!(
                        record.state,
                        FileState::Queued | FileState::Preparing | FileState::Downloading
                    ) =>
                {
                    FileRecord::new(FileState::Queued)
                }
                saved_record if output_exists => {
                    verify_queue.push_back(derived.path.clone());
                    FileRecord {
                        state: FileState::Verifying,
                        ..saved_record.unwrap_or_else(|| FileRecord::new(FileState::Verifying))
                    }
                }
                _ => FileRecord::new(FileState::Missing),
            };
            records.insert(derived.path.clone(), record);
        }
    }
    Reconciled {
        records,
        progress,
        queue,
        verify_queue,
    }
}

fn move_components(source: &Path, destination: &Path, paths: &[String]) -> Result<(), String> {
    let mut moved = Vec::new();
    let result = move_each(source, destination, paths, &mut moved);
    if result.is_ok() {
        let _ = fs::remove_file(store::state_path(source));
    } else {
        for (from, to) in moved.iter().rev() {
            if let Err(error) = move_path(to, from) {
                eprintln!("Could not move {} back: {error}", to.display());
            }
        }
    }
    result
}

fn move_each(
    source: &Path,
    destination: &Path,
    paths: &[String],
    moved: &mut Vec<(PathBuf, PathBuf)>,
) -> Result<(), String> {
    fs::create_dir_all(destination)
        .map_err(|error| format!("Could not create {}: {error}", destination.display()))?;
    for path in paths {
        for (from, to) in [
            (source.join(path), destination.join(path)),
            (
                part_path(&source.join(path)),
                part_path(&destination.join(path)),
            ),
        ] {
            if !from.exists() {
                continue;
            }
            if to.exists() {
                remove_path(&from)
                    .map_err(|error| format!("Could not remove {}: {error}", from.display()))?;
            } else {
                move_path(&from, &to)?;
                moved.push((from, to));
            }
        }
    }
    Ok(())
}

fn reconcile_file(location: &Path, file: &FileSpec, saved: Option<&FileRecord>) -> FileRecord {
    let destination = location.join(&file.path);
    if let Some((size, modified)) = fingerprint(&destination) {
        if let Some(record) = saved {
            let unchanged =
                record.size == Some(size) && record.modified.as_deref() == Some(modified.as_str());
            if unchanged && record.sha256.as_deref() == Some(file.sha256.as_str()) {
                return FileRecord {
                    state: FileState::Complete,
                    reason: None,
                    ..record.clone()
                };
            }
            if unchanged && record.sha256.is_some() {
                return FileRecord {
                    state: FileState::Outdated,
                    reason: Some("A newer version is available".to_string()),
                    ..record.clone()
                };
            }
        }
        return FileRecord {
            state: FileState::Verifying,
            ..saved
                .cloned()
                .unwrap_or_else(|| FileRecord::new(FileState::Verifying))
        };
    }
    let saved_state = saved.map(|record| record.state);
    if part_path(&destination).exists() {
        return FileRecord::new(match saved_state {
            Some(FileState::Paused) => FileState::Paused,
            Some(FileState::Queued | FileState::Downloading | FileState::Verifying) => {
                FileState::Queued
            }
            _ => FileState::Partial,
        });
    }
    match saved_state {
        Some(FileState::Queued | FileState::Downloading) => FileRecord::new(FileState::Queued),
        Some(FileState::Failed | FileState::Corrupt) => saved
            .cloned()
            .unwrap_or_else(|| FileRecord::new(FileState::Missing)),
        _ => FileRecord::new(FileState::Missing),
    }
}

pub(crate) fn aggregate(states: impl Iterator<Item = FileState>) -> FileState {
    let states: Vec<FileState> = states.collect();
    if states.is_empty() || states.iter().all(|state| *state == FileState::Complete) {
        return if states.is_empty() {
            FileState::Missing
        } else {
            FileState::Complete
        };
    }
    let requested = !states.contains(&FileState::Missing);
    for candidate in [
        FileState::Downloading,
        FileState::Verifying,
        FileState::Preparing,
        FileState::Queued,
        FileState::Failed,
        FileState::Corrupt,
        FileState::Outdated,
        FileState::Paused,
    ] {
        if (requested || !candidate.in_progress()) && states.contains(&candidate) {
            return candidate;
        }
    }
    if states.contains(&FileState::Partial) {
        return FileState::Partial;
    }
    FileState::Missing
}
