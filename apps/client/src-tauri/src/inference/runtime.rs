use std::{path::Path, sync::OnceLock};

use ort::{
    editor::Model,
    ep,
    memory::AllocationDevice,
    session::{builder::GraphOptimizationLevel, builder::SessionBuilder, Session},
};

use super::device::{Backend, Device};
use crate::install;

pub(crate) struct Runtime {
    pub(crate) backend: Backend,
    device_id: i32,
}

static RUNTIME: OnceLock<Result<Runtime, String>> = OnceLock::new();
static INIT: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn component(backend: Backend) -> &'static str {
    match backend {
        Backend::Directml => "runtime-onnx-directml",
        Backend::Cuda => "runtime-onnx-cuda",
        Backend::Cpu => "runtime-onnx-cpu",
    }
}

fn library_name() -> &'static str {
    if cfg!(windows) {
        "onnxruntime.dll"
    } else {
        "libonnxruntime.so"
    }
}

fn runtime_folder(backend: Backend) -> &'static str {
    match backend {
        Backend::Directml => "runtimes/onnxruntime-directml",
        Backend::Cuda => "runtimes/onnxruntime-cuda",
        Backend::Cpu => "runtimes/onnxruntime-cpu",
    }
}

fn load(root: &Path, backend: Backend) -> Result<Runtime, String> {
    let folder = root.join(runtime_folder(backend));
    match backend {
        Backend::Directml => {
            ort::util::preload_dylib(folder.join("DirectML.dll"))
                .map_err(|error| format!("Could not load DirectML: {error}"))?;
        }
        Backend::Cuda => {
            let cuda = root.join("runtimes/cuda");
            ep::cuda::preload_dylibs(Some(&cuda), Some(&cuda))
                .map_err(|error| format!("Could not load CUDA: {error}"))?;
        }
        Backend::Cpu => {}
    }
    init(&folder.join(library_name()))?;
    let device_id = match backend {
        Backend::Cpu => 0,
        _ => Device::detect()
            .gpu
            .as_ref()
            .map_or(0, |gpu| gpu.index as i32),
    };
    Ok(Runtime { backend, device_id })
}

fn init(library: &Path) -> Result<(), String> {
    let committed = ort::init_from(library)
        .map_err(|error| format!("Could not load ONNX Runtime: {error}"))?
        .with_name("machdoch")
        .commit();
    if committed {
        Ok(())
    } else {
        Err("ONNX Runtime was already initialized with another library".to_string())
    }
}

pub(crate) fn current() -> Result<&'static Runtime, String> {
    runtime(install::active_backend())
}

pub(crate) fn runtime(backend: Backend) -> Result<&'static Runtime, String> {
    if let Some(Ok(runtime)) = RUNTIME.get() {
        if runtime.backend == backend {
            return Ok(runtime);
        }
    }
    runtime_at(&install::require(component(backend))?, backend)
}

pub(crate) fn runtime_at(root: &Path, backend: Backend) -> Result<&'static Runtime, String> {
    let _guard = INIT.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(result) = RUNTIME.get() {
        return match result {
            Ok(runtime) if runtime.backend == backend => Ok(runtime),
            Ok(runtime) => Err(format!(
                "Restart Machdoch to switch from {} to {}.",
                runtime.backend.as_str(),
                backend.as_str()
            )),
            Err(error) => Err(error.clone()),
        };
    }
    let result = load(root, backend);
    RUNTIME
        .get_or_init(|| result)
        .as_ref()
        .map_err(Clone::clone)
}

impl Runtime {
    fn builder(&self, fused: bool, arena: bool) -> Result<SessionBuilder, String> {
        let threads = std::thread::available_parallelism()
            .map(usize::from)
            .unwrap_or(1)
            .min(8);
        let configure = || -> ort::Result<SessionBuilder> {
            let builder = SessionBuilder::new()?
                .with_optimization_level(GraphOptimizationLevel::Level3)?
                .with_intra_threads(threads)?
                .with_intra_op_spinning(false)?
                .with_inter_op_spinning(false)?;
            Ok(match self.backend {
                Backend::Directml => builder
                    .with_config_entry(
                        "ep.dml.disable_graph_fusion",
                        if fused { "0" } else { "1" },
                    )?
                    .with_config_entry(
                        "ep.dml.disable_memory_arena",
                        if arena { "0" } else { "1" },
                    )?
                    .with_memory_pattern(false)?
                    .with_parallel_execution(false)?
                    .with_execution_providers([ep::DirectML::default()
                        .with_device_id(self.device_id)
                        .build()
                        .error_on_failure()])?,
                Backend::Cuda => builder.with_execution_providers([ep::CUDA::default()
                    .with_device_id(self.device_id)
                    .build()
                    .error_on_failure()])?,
                Backend::Cpu => builder,
            })
        };
        configure().map_err(|error| error.to_string())
    }

    pub(crate) fn session(&self, model: Model) -> Result<Session, String> {
        self.prepare(model, true, true)
    }

    pub(crate) fn unfused_session(&self, model: Model) -> Result<Session, String> {
        self.prepare(model, false, true)
    }

    pub(crate) fn storage_session(&self, model: Model) -> Result<Session, String> {
        self.prepare(model, true, false)
    }

    fn prepare(&self, model: Model, fused: bool, arena: bool) -> Result<Session, String> {
        let builder = self.builder(fused, arena)?;
        model
            .into_session(&builder)
            .map_err(|error| format!("Could not prepare the model graph: {error}"))
    }

    pub(crate) fn session_from_file(&self, path: &Path) -> Result<Session, String> {
        self.builder(true, true)?
            .commit_from_file(path)
            .map_err(|error| format!("Could not load {}: {error}", path.display()))
    }

    pub(crate) fn allocation_device(&self) -> AllocationDevice {
        match self.backend {
            Backend::Directml => AllocationDevice::DIRECTML,
            Backend::Cuda => AllocationDevice::CUDA,
            Backend::Cpu => AllocationDevice::CPU,
        }
    }

    pub(crate) fn device_id(&self) -> i32 {
        self.device_id
    }
}
