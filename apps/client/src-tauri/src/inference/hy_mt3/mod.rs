mod config;
pub(crate) mod convert;
mod graph;
#[cfg(test)]
mod tests;

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

use half::f16;
use ort::{
    memory::{AllocationDevice, AllocatorType, MemoryInfo, MemoryType},
    session::{IoBinding, Session},
    value::{DynValue, Tensor},
};
use tokenizers::Tokenizer;
use tokio_util::sync::CancellationToken;

use super::{
    device::Device,
    network::{Storage, Uploader},
    planner::{self, Plan, Precision, Requirements},
    random::Random,
    runtime::{self, Runtime},
    weights::Cache,
};
pub(crate) use config::Config;
use graph::CONTEXT;

pub(crate) struct Variant {
    pub(crate) component: &'static str,
    pub(crate) folder: &'static str,
}

pub(crate) const SMALL: Variant = Variant {
    component: "model-hy-mt3-1.8b",
    folder: "models/hy-mt3-1.8b",
};
pub(crate) const LARGE: Variant = Variant {
    component: "model-hy-mt3-7b",
    folder: "models/hy-mt3-7b",
};
pub(crate) const WEIGHTS_FILE: &str = "weights.mdw";

pub(crate) fn variant(name: Option<&str>) -> Result<&'static Variant, String> {
    match name.unwrap_or("1.8b") {
        "1.8b" => Ok(&SMALL),
        "7b" => Ok(&LARGE),
        other => Err(format!("Unknown Hy-MT3 variant {other}")),
    }
}

pub(crate) fn plan(
    config: &Config,
    device: &Device,
    backend: super::device::Backend,
) -> Result<Plan, String> {
    let cache = (2 * config.num_hidden_layers * config.key_width() * CONTEXT * 2) as u64;
    let layer = (config.hidden_size
        * (config.query_width() + 2 * config.key_width() + 3 * config.intermediate_size)
        + config.query_width() * config.hidden_size) as u64;
    planner::plan(
        &Requirements {
            parameters: config.parameters(),
            largest_block_parameters: layer,
            working_bytes: cache + (1 << 30),
            precisions: &[Precision::F16, Precision::Int8, Precision::Int4],
        },
        device,
        backend,
    )
}

#[derive(Clone, Copy)]
pub(crate) struct Sampling {
    pub(crate) temperature: f32,
    pub(crate) top_k: usize,
    pub(crate) top_p: f32,
    pub(crate) repetition_penalty: f32,
    pub(crate) seed: u64,
}

impl Sampling {
    pub(crate) const PUBLISHED: Self = Self {
        temperature: 0.7,
        top_k: 20,
        top_p: 0.8,
        repetition_penalty: 1.05,
        seed: 0,
    };
    #[cfg(test)]
    pub(crate) const GREEDY: Self = Self {
        temperature: 0.0,
        top_k: 1,
        top_p: 1.0,
        repetition_penalty: 1.0,
        seed: 0,
    };
}

fn choose(logits: &mut [f32], history: &[u32], sampling: Sampling, random: &mut Random) -> u32 {
    if sampling.repetition_penalty != 1.0 {
        for token in history {
            let value = &mut logits[*token as usize];
            *value = if *value > 0.0 {
                *value / sampling.repetition_penalty
            } else {
                *value * sampling.repetition_penalty
            };
        }
    }
    if sampling.temperature <= 0.0 || sampling.top_k == 1 {
        return logits
            .iter()
            .enumerate()
            .fold((0usize, f32::NEG_INFINITY), |best, (index, value)| {
                if *value > best.1 {
                    (index, *value)
                } else {
                    best
                }
            })
            .0 as u32;
    }
    let mut candidates: Vec<(usize, f32)> = logits
        .iter()
        .copied()
        .enumerate()
        .map(|(index, value)| (index, value / sampling.temperature))
        .collect();
    let top_k = sampling.top_k.min(candidates.len());
    candidates.select_nth_unstable_by(top_k - 1, |a, b| b.1.total_cmp(&a.1));
    candidates.truncate(top_k);
    candidates.sort_by(|a, b| b.1.total_cmp(&a.1));
    let maximum = candidates[0].1;
    let mut weights: Vec<f32> = candidates
        .iter()
        .map(|(_, value)| (value - maximum).exp())
        .collect();
    let sum: f32 = weights.iter().sum();
    let mut cumulative = 0.0;
    let mut keep = weights.len();
    for (index, weight) in weights.iter_mut().enumerate() {
        *weight /= sum;
        cumulative += *weight;
        if cumulative >= sampling.top_p {
            keep = index + 1;
            break;
        }
    }
    let total: f32 = weights[..keep].iter().sum();
    let mut target = random.next() * total;
    for (index, weight) in weights[..keep].iter().enumerate() {
        target -= weight;
        if target <= 0.0 {
            return candidates[index].0 as u32;
        }
    }
    candidates[keep - 1].0 as u32
}

pub(crate) struct Translator {
    binding: IoBinding,
    _storage: Option<Storage>,
    session: Session,
    tokenizer: Tokenizer,
    config: Config,
    folder: PathBuf,
}

fn host_f16(shape: Vec<i64>, values: &[f32]) -> Result<DynValue, String> {
    Tensor::from_array((
        shape,
        values
            .iter()
            .map(|value| f16::from_f32(*value))
            .collect::<Vec<_>>(),
    ))
    .map(|tensor| tensor.into_dyn())
    .map_err(|error| error.to_string())
}

fn host_tensor<T: ort::value::PrimitiveTensorElementType + std::fmt::Debug + Clone + 'static>(
    shape: Vec<i64>,
    values: Vec<T>,
) -> Result<DynValue, String> {
    Tensor::from_array((shape, values))
        .map(|tensor| tensor.into_dyn())
        .map_err(|error| error.to_string())
}

impl Translator {
    pub(crate) fn load(folder: &Path, runtime: &Runtime) -> Result<Self, String> {
        let config = Config::read(folder)?;
        let mut cache = Cache::open(&folder.join(WEIGHTS_FILE))?;
        let precision: Precision = serde_json::from_value(cache.meta["precision"].clone())
            .map_err(|error| format!("The weight cache is invalid: {error}"))?;
        let built = graph::build(&config, precision)?;
        let session = runtime.session(built.model)?;
        let mut binding = session
            .create_binding()
            .map_err(|error| error.to_string())?;
        let mut uploader = Uploader::new(runtime)?;
        for name in &built.weights {
            let value = uploader.upload(cache.host(name)?)?;
            binding
                .bind_input(name, &value)
                .map_err(|error| format!("{name}: {error}"))?;
        }
        let (cos, sin) = config.rotary_tables(CONTEXT);
        let half = (config.head_dim / 2) as i64;
        for (name, values) in [("cos_cache", cos), ("sin_cache", sin)] {
            let value = uploader.upload(host_f16(vec![CONTEXT as i64, half], &values)?)?;
            binding
                .bind_input(name, &value)
                .map_err(|error| error.to_string())?;
        }
        let cache_shape = vec![
            1,
            config.num_key_value_heads as i64,
            CONTEXT as i64,
            config.head_dim as i64,
        ];
        let zeros = vec![0f32; config.key_width() * CONTEXT];
        for layer in 0..config.num_hidden_layers {
            for kind in ["key", "value"] {
                let value = uploader.upload(host_f16(cache_shape.clone(), &zeros)?)?;
                binding
                    .bind_input(&format!("past_{kind}_{layer}"), &value)
                    .map_err(|error| error.to_string())?;
                binding
                    .bind_output(&format!("present_{kind}_{layer}"), value)
                    .map_err(|error| error.to_string())?;
            }
        }
        let tokenizer = Tokenizer::from_file(folder.join("tokenizer.json"))
            .map_err(|error| format!("Could not load the tokenizer: {error}"))?;
        Ok(Self {
            binding,
            _storage: uploader.finish(),
            session,
            tokenizer,
            config,
            folder: folder.to_path_buf(),
        })
    }

    pub(crate) fn folder(&self) -> &Path {
        &self.folder
    }

    pub(crate) fn encode(&self, prompt: &str) -> Result<Vec<u32>, String> {
        let text = format!("<｜hy_begin▁of▁sentence｜><｜hy_User｜>{prompt}<｜hy_Assistant｜>");
        let encoding = self
            .tokenizer
            .encode(text, false)
            .map_err(|error| error.to_string())?;
        Ok(encoding.get_ids().to_vec())
    }

    pub(crate) fn decode(&self, tokens: &[u32]) -> Result<String, String> {
        self.tokenizer
            .decode(tokens, true)
            .map_err(|error| error.to_string())
    }

    pub(crate) fn step(&mut self, tokens: &[u32], past: usize) -> Result<Vec<f32>, String> {
        let length = tokens.len();
        let ids = host_tensor(
            vec![1, length as i64],
            tokens.iter().map(|token| *token as i64).collect(),
        )?;
        let positions = host_tensor(
            vec![1, length as i64],
            (past..past + length)
                .map(|position| position as i64)
                .collect(),
        )?;
        let seqlens = host_tensor(vec![1], vec![(past + length - 1) as i32])?;
        let total = host_tensor(Vec::<i64>::new(), vec![(past + length) as i32])?;
        let last = host_tensor(Vec::<i64>::new(), vec![(length - 1) as i64])?;
        for (name, value) in [
            ("input_ids", &ids),
            ("position_ids", &positions),
            ("seqlens_k", &seqlens),
            ("total_sequence_length", &total),
            ("last_index", &last),
        ] {
            self.binding
                .bind_input(name, value)
                .map_err(|error| error.to_string())?;
        }
        let host = MemoryInfo::new(
            AllocationDevice::CPU,
            0,
            AllocatorType::Device,
            MemoryType::CPUOutput,
        )
        .map_err(|error| error.to_string())?;
        self.binding
            .bind_output_to_device("logits", &host)
            .map_err(|error| error.to_string())?;
        let outputs = self
            .session
            .run_binding(&self.binding)
            .map_err(|error| format!("Translation failed: {error}"))?;
        let logits = outputs["logits"]
            .try_extract_tensor::<f32>()
            .map_err(|error| error.to_string())?
            .1
            .to_vec();
        Ok(logits)
    }

    pub(crate) fn generate(
        &mut self,
        prompt: &[u32],
        limit: usize,
        sampling: Sampling,
        stop: &CancellationToken,
        mut observe: impl FnMut(&[f32]),
    ) -> Result<Vec<u32>, String> {
        if prompt.is_empty() || prompt.len() >= CONTEXT {
            return Err(
                "The text is too long to translate at once. Translate a shorter passage."
                    .to_string(),
            );
        }
        let limit = limit.min(CONTEXT - prompt.len());
        let mut random = Random(sampling.seed);
        let mut history = prompt.to_vec();
        let mut generated = Vec::new();
        let mut logits = self.step(prompt, 0)?;
        while generated.len() < limit {
            if stop.is_cancelled() {
                return Err("Translation was cancelled.".to_string());
            }
            observe(&logits);
            let token = choose(&mut logits, &history, sampling, &mut random);
            if token == self.config.eos_token_id {
                break;
            }
            generated.push(token);
            history.push(token);
            if generated.len() == limit {
                break;
            }
            logits = self.step(&[token], history.len() - 1)?;
        }
        Ok(generated)
    }
}

pub(crate) fn prompt(text: &str, target_language: &str) -> String {
    format!("Translate the following text into {target_language}. Note that you should only output the translated result without any additional explanation:\n\n{text}")
}

static LOADED: Mutex<Option<Translator>> = Mutex::new(None);

pub(crate) fn translate(
    variant: &Variant,
    text: &str,
    target_language: &str,
    stop: &CancellationToken,
) -> Result<String, String> {
    let location = crate::install::require(variant.component)?;
    let folder = location.join(variant.folder);
    let runtime = runtime::current()?;
    super::keep_only(super::Resident::Translator);
    let mut loaded = LOADED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if loaded
        .as_ref()
        .is_none_or(|translator| translator.folder() != folder)
    {
        *loaded = None;
        *loaded = Some(Translator::load(&folder, runtime)?);
    }
    let translator = loaded
        .as_mut()
        .ok_or("The translation model is unavailable")?;
    let tokens = translator.encode(&prompt(text, target_language))?;
    let limit = 64 + tokens.len() * 3;
    let output = translator.generate(&tokens, limit, Sampling::PUBLISHED, stop, |_| {})?;
    Ok(translator.decode(&output)?.trim().to_string())
}

pub(crate) fn release() {
    *LOADED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
}
