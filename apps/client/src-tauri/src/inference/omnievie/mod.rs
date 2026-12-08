mod config;
mod convert;
mod gate;
mod image_input;
pub(crate) mod index;
mod ops;
pub(crate) mod pooling;
#[cfg(test)]
mod tests;
mod text_graph;
mod vision_graph;

use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, MutexGuard, RwLockReadGuard,
    },
    time::{Duration, Instant},
};

use image::RgbImage;
use ort::value::Tensor;
use tokenizers::Tokenizer;
use tokio_util::sync::CancellationToken;

pub(crate) use config::Config;
use gate::QueryGate;
use image_input::ImageInput;
use pooling::Vectors;

use super::{
    network::{float_tensor, half_tensor, Network},
    runtime::{self, Runtime},
    weights::Cache,
};

pub(crate) const COMPONENT: &str = "model-omnievie-4b";
pub(crate) const FOLDER: &str = "models/omnievie-4b";
pub(crate) const WEIGHTS_FILE: &str = "weights.mdw";
pub(crate) const VECTOR_WIDTH: usize = 64;
pub(crate) const MAX_IMAGE_TOKENS: usize = 1280;
const SEQUENCE_LENGTHS: [usize; 3] = [256, MAX_IMAGE_TOKENS + text_graph::CHUNK, text_graph::MAX_TOKENS];
const AUGMENTATION_TOKEN: &str = "<|endoftext|>";
const AUGMENTATION_COUNT: usize = 10;
const DOCUMENT_IMAGE_PROMPT: &str =
    "<|im_start|>user\n<|vision_start|><|image_pad|><|vision_end|><|im_end|><|endoftext|>";
const IMAGE_TOKEN: &str = "<|image_pad|>";
const MAX_QUERY_CHARACTERS: usize = 512;
const CHUNK_TOKENS: usize = 128;
const DOCUMENT_TOKENS: usize = 32_768;
const WINDOW_CHUNKS: usize = 8;
const SENTENCE_ENDINGS: [char; 9] = ['。', '！', '？', '!', '?', '；', ';', '…', '\n'];

pub(crate) fn prepare(source: &Path, output: &Path, stop: &CancellationToken) -> Result<(), String> {
    convert::convert(source, output, stop)
}

pub(crate) struct Query {
    pub(crate) vectors: Vectors,
    pub(crate) weights: Vec<f32>,
}

pub(crate) struct Encoder {
    embedding: Vec<u8>,
    text: Network,
    vision: Option<Network>,
    folder: PathBuf,
    runtime: &'static Runtime,
    tokenizer: Tokenizer,
    gate: QueryGate,
    config: Config,
    augmentation_token: u32,
    image_token: u32,
}

fn token_id(tokenizer: &Tokenizer, token: &str) -> Result<u32, String> {
    tokenizer
        .token_to_id(token)
        .ok_or_else(|| format!("The tokenizer has no {token}"))
}

fn rows(values: &[f32], width: usize) -> Vectors {
    values.chunks_exact(width).map(<[f32]>::to_vec).collect()
}

fn split_sentences(text: &str) -> Vec<String> {
    let mut sentences = Vec::new();
    let mut current = String::new();
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        if character != '\n' {
            current.push(character);
        }
        if SENTENCE_ENDINGS.contains(&character) {
            let newline = character == '\n';
            while characters
                .peek()
                .is_some_and(|next| if newline { *next == '\n' } else { next.is_whitespace() })
            {
                characters.next();
            }
            sentences.push(std::mem::take(&mut current));
        }
    }
    sentences.push(current);
    sentences.into_iter().filter(|sentence| !sentence.trim().is_empty()).collect()
}

impl Encoder {
    pub(crate) fn load(folder: &Path, runtime: &'static Runtime) -> Result<Self, String> {
        let config = Config::read(folder)?;
        let mut cache = Cache::open(&folder.join(WEIGHTS_FILE))?;
        let text_built = text_graph::build(&config)?;
        let text = Network::load_unfused(runtime, text_built.model, &text_built.weights, &mut cache)?;
        let embedding = cache.bytes("embed")?;
        let tokenizer = Tokenizer::from_file(folder.join("tokenizer.json"))
            .map_err(|error| format!("Could not load the tokenizer: {error}"))?;
        Ok(Self {
            augmentation_token: token_id(&tokenizer, AUGMENTATION_TOKEN)?,
            image_token: token_id(&tokenizer, IMAGE_TOKEN)?,
            gate: QueryGate::load(&folder.join("query_gate.safetensors"))?,
            embedding,
            text,
            vision: None,
            folder: folder.to_path_buf(),
            runtime,
            tokenizer,
            config,
        })
    }

    fn tokens(&self, text: &str) -> Result<Vec<u32>, String> {
        self.tokenizer
            .encode(text, false)
            .map(|encoding| encoding.get_ids().to_vec())
            .map_err(|error| error.to_string())
    }

    fn decode(&self, tokens: &[u32]) -> Result<String, String> {
        self.tokenizer
            .decode(tokens, false)
            .map_err(|error| error.to_string())
    }

    fn rotary(&self, positions: &[[usize; 3]], length: usize) -> (Vec<f32>, Vec<f32>) {
        let width = self.config.rotary_width();
        let rope = &self.config.text_config.rope_parameters;
        let half = width / 2;
        let frequencies: Vec<f32> = (0..half)
            .map(|index| 1.0 / rope.rope_theta.powf((2 * index) as f64 / width as f64) as f32)
            .collect();
        let axis = |index: usize| match index % 3 {
            1 if index < 3 * rope.mrope_section[1] => 1,
            2 if index < 3 * rope.mrope_section[2] => 2,
            _ => 0,
        };
        let mut cos = Vec::with_capacity(length * width);
        let mut sin = Vec::with_capacity(length * width);
        for position in 0..length {
            let triple = positions.get(position).copied().unwrap_or([position; 3]);
            let angles: Vec<f32> = (0..half)
                .map(|index| triple[axis(index)] as f32 * frequencies[index])
                .collect();
            for _ in 0..2 {
                cos.extend(angles.iter().map(|angle| angle.cos()));
                sin.extend(angles.iter().map(|angle| angle.sin()));
            }
        }
        (cos, sin)
    }

    fn run_text(&mut self, ids: &[u32], positions: &[[usize; 3]], vision: Option<(&[f32], usize)>) -> Result<Vectors, String> {
        let length = ids.len();
        let padded = SEQUENCE_LENGTHS
            .into_iter()
            .find(|limit| length <= *limit)
            .filter(|_| length > 0)
            .ok_or_else(|| "This text is too long to encode at once.".to_string())?;
        let hidden = self.config.text_config.hidden_size;
        let mut embeddings = Vec::with_capacity(padded * hidden);
        for id in ids.iter().chain(std::iter::repeat_n(&self.augmentation_token, padded - length)) {
            let start = *id as usize * hidden * 2;
            let row = self
                .embedding
                .get(start..start + hidden * 2)
                .ok_or_else(|| format!("Token {id} is outside the vocabulary"))?;
            embeddings.extend(
                row.chunks_exact(2)
                    .map(|pair| half::f16::from_le_bytes([pair[0], pair[1]]).to_f32()),
            );
        }
        if let Some((features, start)) = vision {
            embeddings[start * hidden..start * hidden + features.len()].copy_from_slice(features);
        }
        let key_bias: Vec<f32> = (0..padded)
            .map(|index| if index < length { 0.0 } else { -1e9 })
            .collect();
        let (cos, sin) = self.rotary(positions, padded);
        let width = self.config.rotary_width();
        let outputs = self.text.run(
            &[
                ("embeddings", float_tensor(&[1, padded, hidden], &embeddings)?),
                ("cos", float_tensor(&[1, padded, width], &cos)?),
                ("sin", float_tensor(&[1, padded, width], &sin)?),
                ("key_bias", float_tensor(&[1, 1, 1, padded], &key_bias)?),
            ],
            &["vectors"],
        )?;
        let mut vectors = rows(&outputs[0], VECTOR_WIDTH);
        vectors.truncate(length);
        Ok(vectors)
    }

    pub(crate) fn text_tokens(&mut self, text: &str) -> Result<(Vec<u32>, Vectors), String> {
        let text = if text.trim().is_empty() { " " } else { text };
        let ids = self.tokens(&format!("{text}{}", AUGMENTATION_TOKEN.repeat(AUGMENTATION_COUNT)))?;
        let positions: Vec<[usize; 3]> = (0..ids.len()).map(|index| [index; 3]).collect();
        let vectors = self.run_text(&ids, &positions, None)?;
        Ok((ids, vectors))
    }

    fn chunks(&self, text: &str) -> Result<Vec<String>, String> {
        let tokens = self.tokens(if text.is_empty() { " " } else { text })?;
        let text = match tokens.len() > DOCUMENT_TOKENS {
            true => self.decode(&tokens[..DOCUMENT_TOKENS])?,
            false => text.to_string(),
        };
        let mut chunks = Vec::new();
        let mut current = String::new();
        for sentence in split_sentences(&text) {
            let sentence_tokens = self.tokens(&sentence)?;
            if sentence_tokens.len() > CHUNK_TOKENS {
                if !current.trim().is_empty() {
                    chunks.push(current.trim().to_string());
                }
                current.clear();
                for window in sentence_tokens.chunks(CHUNK_TOKENS) {
                    chunks.push(self.decode(window)?.trim().to_string());
                }
                continue;
            }
            let candidate = match current.is_empty() {
                true => sentence.clone(),
                false => format!("{current} {sentence}"),
            };
            if !current.is_empty() && self.tokens(&candidate)?.len() > CHUNK_TOKENS {
                if !current.trim().is_empty() {
                    chunks.push(current.trim().to_string());
                }
                current = sentence;
            } else {
                current = candidate;
            }
        }
        if !current.trim().is_empty() {
            chunks.push(current.trim().to_string());
        }
        chunks.retain(|chunk| !chunk.is_empty());
        if chunks.is_empty() {
            chunks.push(" ".to_string());
        }
        Ok(chunks)
    }

    pub(crate) fn encode_text(&mut self, text: &str, stop: &CancellationToken) -> Result<Vectors, String> {
        let chunks = self.chunks(text)?;
        let mut parts = Vec::new();
        for window in chunks.chunks(WINDOW_CHUNKS) {
            if stop.is_cancelled() {
                return Err("Indexing was stopped.".to_string());
            }
            let (_, vectors) = self.text_tokens(&window.join(" "))?;
            parts.push(pooling::text_window(&vectors));
        }
        Ok(pooling::merge(parts))
    }

    fn vision_features(&mut self, input: &ImageInput) -> Result<Vec<f32>, String> {
        let patches = input.patches();
        let width = self.config.patch_width();
        let head_dim = self.config.vision_config.hidden_size / self.config.vision_config.num_heads;
        let corners = Tensor::from_array((vec![4, patches as i64], input.corners.clone()))
            .map(|tensor| tensor.into_dyn())
            .map_err(|error| error.to_string())?;
        let vision = match &mut self.vision {
            Some(vision) => vision,
            None => {
                let built = vision_graph::build(&self.config)?;
                let mut cache = Cache::open(&self.folder.join(WEIGHTS_FILE))?;
                self.vision
                    .insert(Network::load_unfused(self.runtime, built.model, &built.weights, &mut cache)?)
            }
        };
        Ok(vision
            .run(
                &[
                    ("pixels", float_tensor(&[patches, width], &input.pixels)?),
                    ("corners", corners),
                    ("corner_weights", half_tensor(&[4, patches, 1], &input.corner_weights)?),
                    ("cos", float_tensor(&[patches, head_dim], &input.cos)?),
                    ("sin", float_tensor(&[patches, head_dim], &input.sin)?),
                ],
                &["features"],
            )?
            .remove(0))
    }

    fn image_vectors(&mut self, features: &[f32], (rows_count, columns): (usize, usize)) -> Result<Vectors, String> {
        let mut ids = Vec::new();
        let mut positions = Vec::new();
        let mut start = None;
        for id in self.tokens(DOCUMENT_IMAGE_PROMPT)? {
            let next = positions.last().map_or(0, |last: &[usize; 3]| last[0].max(last[1]).max(last[2]) + 1);
            if id != self.image_token {
                ids.push(id);
                positions.push([next; 3]);
                continue;
            }
            start = Some(ids.len());
            for row in 0..rows_count {
                for column in 0..columns {
                    ids.push(id);
                    positions.push([next, next + row, next + column]);
                }
            }
        }
        let start = start.ok_or("The image prompt has no image token")?;
        let vectors = self.run_text(&ids, &positions, Some((features, start)))?;
        Ok(vectors[start..start + rows_count * columns].to_vec())
    }

    pub(crate) fn encode_image(&mut self, image: &RgbImage) -> Result<Vectors, String> {
        let input = image_input::prepare(image, &self.config, MAX_IMAGE_TOKENS)?;
        let grid = input.merged_grid(self.config.vision_config.spatial_merge_size);
        let features = self.vision_features(&input)?;
        let tokens = self.image_vectors(&features, grid)?;
        Ok(pooling::image(&tokens, grid.0, grid.1))
    }

    pub(crate) fn encode_query(&mut self, text: &str) -> Result<Query, String> {
        let body: String = text.chars().take(MAX_QUERY_CHARACTERS).collect();
        let body = body.trim();
        if body.is_empty() {
            return Err("Enter a search query.".to_string());
        }
        let (ids, vectors) = self.text_tokens(body)?;
        let augmentation: Vec<bool> = ids.iter().map(|id| *id == self.augmentation_token).collect();
        let weights = self.gate.weights(&vectors, &augmentation);
        Ok(Query { vectors, weights })
    }
}

static LOADED: Mutex<Option<Encoder>> = Mutex::new(None);
static RELEASES: AtomicU64 = AtomicU64::new(0);
static LAST_USE: Mutex<Option<Instant>> = Mutex::new(None);
const IDLE_RELEASE: Duration = Duration::from_secs(180);

pub(crate) struct Loaded {
    model: MutexGuard<'static, Option<Encoder>>,
    _gpu: RwLockReadGuard<'static, ()>,
}

impl Loaded {
    pub(crate) fn encoder(&mut self) -> &mut Encoder {
        self.model.as_mut().unwrap_or_else(|| unreachable!())
    }
}

impl Drop for Loaded {
    fn drop(&mut self) {
        *LAST_USE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(Instant::now());
    }
}

pub(crate) fn folder() -> Result<PathBuf, String> {
    Ok(super::require_model(COMPONENT)?.join(FOLDER))
}

pub(crate) fn installed() -> bool {
    crate::install::installed(COMPONENT)
}

pub(crate) fn releases() -> u64 {
    RELEASES.load(Ordering::Acquire)
}

fn watch_idle() {
    loop {
        std::thread::sleep(IDLE_RELEASE / 6);
        let mut last_use = LAST_USE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if last_use.is_some_and(|used| used.elapsed() >= IDLE_RELEASE) {
            *last_use = None;
            drop(last_use);
            release();
        }
    }
}

pub(crate) fn encoder() -> Result<Option<Loaded>, String> {
    static WATCHER: std::sync::Once = std::sync::Once::new();
    let Some(gpu) = super::share_gpu() else {
        return Ok(None);
    };
    let folder = folder()?;
    let runtime = runtime::current()?;
    super::keep_only(super::Resident::Retrieval);
    let mut loaded = LOADED.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if loaded.is_none() {
        *loaded = Some(Encoder::load(&folder, runtime)?);
        WATCHER.call_once(|| {
            std::thread::spawn(watch_idle);
        });
    }
    Ok(Some(Loaded {
        model: loaded,
        _gpu: gpu,
    }))
}

pub(crate) fn release() {
    let mut loaded = LOADED.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if loaded.take().is_some() {
        RELEASES.fetch_add(1, Ordering::AcqRel);
    }
}
