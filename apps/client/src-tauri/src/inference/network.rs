use half::f16;
use ort::{
    editor::Model,
    memory::{AllocationDevice, Allocator, AllocatorType, MemoryInfo, MemoryType},
    session::{IoBinding, Session},
    value::{DynTensor, DynTensorValueType, DynValue, Tensor, TensorElementType},
};

use super::{
    device::Backend,
    graph::{Dim, GraphBuilder},
    runtime::Runtime,
    weights::Cache,
};

const AXES: [&str; 6] = ["d0", "d1", "d2", "d3", "d4", "d5"];

pub(crate) struct Storage {
    allocator: Allocator,
    _session: Session,
}

impl Storage {
    fn new(runtime: &Runtime) -> Result<Self, String> {
        let session = runtime.storage_session(identity(TensorElementType::Float32, 1)?)?;
        Ok(Self {
            allocator: device_allocator(runtime, &session)?,
            _session: session,
        })
    }
}

fn device_allocator(runtime: &Runtime, session: &Session) -> Result<Allocator, String> {
    let memory = MemoryInfo::new(
        runtime.allocation_device(),
        runtime.device_id(),
        AllocatorType::Device,
        MemoryType::Default,
    )
    .map_err(|error| error.to_string())?;
    Allocator::new(session, memory).map_err(|error| error.to_string())
}

fn identity(dtype: TensorElementType, rank: usize) -> Result<Model, String> {
    let dims: Vec<Dim> = AXES
        .get(..rank)
        .ok_or_else(|| format!("Cannot upload tensors of rank {rank}"))?
        .iter()
        .map(|axis| Dim::Named(axis))
        .collect();
    let mut graph = GraphBuilder::new();
    let input = graph.input("input", dtype, &dims);
    graph.output(&input, "output", dtype, &dims);
    graph.build()
}

pub(crate) struct Uploader<'a> {
    runtime: &'a Runtime,
    storage: Option<Storage>,
    copies: Vec<((TensorElementType, usize), Session)>,
}

impl<'a> Uploader<'a> {
    pub(crate) fn new(runtime: &'a Runtime) -> Result<Self, String> {
        let storage = match runtime.backend {
            Backend::Cpu => None,
            _ => Some(Storage::new(runtime)?),
        };
        Ok(Self {
            runtime,
            storage,
            copies: Vec::new(),
        })
    }

    pub(crate) fn upload(&mut self, host: DynValue) -> Result<DynValue, String> {
        let Some(storage) = &self.storage else {
            return Ok(host);
        };
        let source = host
            .downcast::<DynTensorValueType>()
            .map_err(|error| error.to_string())?;
        let key = (*source.data_type(), source.shape().len());
        let target = DynTensor::new(&storage.allocator, key.0, source.shape().clone())
            .map_err(|error| format!("Could not allocate weights: {error}"))?;
        let index = match self
            .copies
            .iter()
            .position(|(existing, _)| *existing == key)
        {
            Some(index) => index,
            None => {
                let session = self.runtime.session(identity(key.0, key.1)?)?;
                self.copies.push((key, session));
                self.copies.len() - 1
            }
        };
        let (_, session) = &mut self.copies[index];
        let mut binding = session
            .create_binding()
            .map_err(|error| error.to_string())?;
        binding
            .bind_input("input", &source)
            .map_err(|error| error.to_string())?;
        binding
            .bind_output("output", target)
            .map_err(|error| error.to_string())?;
        let mut outputs = session
            .run_binding(&binding)
            .map_err(|error| format!("Could not upload weights: {error}"))?;
        let uploaded = outputs
            .remove("output")
            .ok_or_else(|| "Could not upload weights".to_string());
        drop(outputs);
        drop(binding);
        uploaded
    }

    pub(crate) fn finish(self) -> Option<Storage> {
        self.storage
    }
}

struct PendingModel(Model);

unsafe impl Send for PendingModel {}

impl PendingModel {
    fn prepare(self, runtime: &Runtime, fused: bool) -> Result<Session, String> {
        match fused {
            true => runtime.session(self.0),
            false => runtime.unfused_session(self.0),
        }
    }
}

fn upload_all<'a>(
    runtime: &'a Runtime,
    weights: &[String],
    cache: &mut Cache,
) -> Result<(Uploader<'a>, Vec<DynValue>), String> {
    let mut uploader = Uploader::new(runtime)?;
    let values = weights
        .iter()
        .map(|name| uploader.upload(cache.host(name)?))
        .collect::<Result<Vec<_>, _>>()?;
    Ok((uploader, values))
}

pub(crate) struct Network {
    binding: IoBinding,
    allocator: Option<Allocator>,
    session: Session,
    _storage: Option<Storage>,
}

fn host_memory() -> Result<MemoryInfo, String> {
    MemoryInfo::new(
        AllocationDevice::CPU,
        0,
        AllocatorType::Device,
        MemoryType::CPUOutput,
    )
    .map_err(|error| error.to_string())
}

pub(crate) fn half_tensor(shape: &[usize], values: &[f32]) -> Result<DynValue, String> {
    let shape: Vec<i64> = shape.iter().map(|value| *value as i64).collect();
    Tensor::from_array((
        shape,
        values
            .iter()
            .copied()
            .map(f16::from_f32)
            .collect::<Vec<_>>(),
    ))
    .map(|tensor| tensor.into_dyn())
    .map_err(|error| error.to_string())
}

pub(crate) fn float_tensor(shape: &[usize], values: &[f32]) -> Result<DynValue, String> {
    let shape: Vec<i64> = shape.iter().map(|value| *value as i64).collect();
    Tensor::from_array((shape, values.to_vec()))
        .map(|tensor| tensor.into_dyn())
        .map_err(|error| error.to_string())
}

impl Network {
    pub(crate) fn load(
        runtime: &Runtime,
        model: Model,
        weights: &[String],
        cache: &mut Cache,
    ) -> Result<Self, String> {
        Self::prepare(runtime, model, true, weights, cache)
    }

    pub(crate) fn load_unfused(
        runtime: &Runtime,
        model: Model,
        weights: &[String],
        cache: &mut Cache,
    ) -> Result<Self, String> {
        Self::prepare(runtime, model, false, weights, cache)
    }

    fn prepare(
        runtime: &Runtime,
        model: Model,
        fused: bool,
        weights: &[String],
        cache: &mut Cache,
    ) -> Result<Self, String> {
        let pending = PendingModel(model);
        let (session, uploader, values) = std::thread::scope(|scope| {
            let preparing = scope.spawn(move || pending.prepare(runtime, fused));
            let uploaded = upload_all(runtime, weights, cache);
            let session = preparing
                .join()
                .map_err(|_| "Preparing the model graph stopped unexpectedly".to_string())??;
            let (uploader, values) = uploaded?;
            Ok::<_, String>((session, uploader, values))
        })?;
        let mut binding = session
            .create_binding()
            .map_err(|error| error.to_string())?;
        for (name, value) in weights.iter().zip(&values) {
            binding
                .bind_input(name, value)
                .map_err(|error| format!("{name}: {error}"))?;
        }
        let storage = uploader.finish();
        let allocator = storage
            .as_ref()
            .map(|_| device_allocator(runtime, &session))
            .transpose()?;
        Ok(Self {
            binding,
            allocator,
            session,
            _storage: storage,
        })
    }

    fn resident_tensor(&self, shape: &[usize]) -> Result<DynValue, String> {
        match &self.allocator {
            Some(allocator) => DynTensor::new(
                allocator,
                TensorElementType::Float32,
                shape.iter().map(|value| *value as i64).collect::<Vec<_>>(),
            )
            .map(|tensor| tensor.into_dyn())
            .map_err(|error| format!("Could not allocate state: {error}")),
            None => float_tensor(shape, &vec![0.0; shape.iter().product()]),
        }
    }

    pub(crate) fn run_resident(
        &mut self,
        inputs: &[(&str, &DynValue)],
        output: &str,
        resident: &[(String, Vec<usize>)],
    ) -> Result<(Vec<f32>, Vec<DynValue>), String> {
        for (name, value) in inputs {
            self.binding
                .bind_input(*name, *value)
                .map_err(|error| format!("{name}: {error}"))?;
        }
        self.binding
            .bind_output_to_device(output, &host_memory()?)
            .map_err(|error| error.to_string())?;
        for (name, shape) in resident {
            let tensor = self.resident_tensor(shape)?;
            self.binding
                .bind_output(name, tensor)
                .map_err(|error| format!("{name}: {error}"))?;
        }
        let mut results = self
            .session
            .run_binding(&self.binding)
            .map_err(|error| error.to_string())?;
        let primary = results[output]
            .try_extract_tensor::<f32>()
            .map(|(_, values)| values.to_vec())
            .map_err(|error| error.to_string())?;
        let kept = resident
            .iter()
            .map(|(name, _)| {
                results
                    .remove(name.as_str())
                    .ok_or_else(|| format!("{name} is missing"))
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok((primary, kept))
    }

    pub(crate) fn run(
        &mut self,
        inputs: &[(&str, DynValue)],
        outputs: &[&str],
    ) -> Result<Vec<Vec<f32>>, String> {
        for (name, value) in inputs {
            self.binding
                .bind_input(*name, value)
                .map_err(|error| format!("{name}: {error}"))?;
        }
        let host = host_memory()?;
        for name in outputs {
            self.binding
                .bind_output_to_device(*name, &host)
                .map_err(|error| error.to_string())?;
        }
        let results = self
            .session
            .run_binding(&self.binding)
            .map_err(|error| error.to_string())?;
        outputs
            .iter()
            .map(|name| {
                results[*name]
                    .try_extract_tensor::<f32>()
                    .map(|(_, values)| values.to_vec())
                    .map_err(|error| error.to_string())
            })
            .collect()
    }
}
