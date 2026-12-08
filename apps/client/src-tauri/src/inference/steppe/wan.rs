use std::path::{Path, PathBuf};

use tokio_util::sync::CancellationToken;

use super::{
    config::Config,
    graph::FREQUENCY_DIM,
    sinusoidal,
    wan_graph::{self, Layout},
    Settings, GUIDANCE_SCALE, HFF_SCALE, SIGMA_SCALE, STUDENT_SIGMA,
};
use crate::inference::{
    network::{half_tensor, Network},
    random::Random,
    runtime::Runtime,
    tiles::{starts, Blend, Planar, Video},
    wan_vae::{self, WanVae, LATENT_CHANNELS},
    weights::Cache,
};

pub(crate) const COMPONENT: &str = "model-steppe-wan";
pub(crate) const FOLDER: &str = "models/steppe-wan";
pub(crate) const STEPPE_WEIGHTS: &str = "steppe.mdw";
pub(crate) const VAE_WEIGHTS: &str = "vae.mdw";
const SOURCE_TILE: usize = 64;
const COMBINED_SOURCE_TILE: usize = 48;
const SOURCE_OVERLAP: usize = 16;
const WINDOW: usize = 4;
const CONTEXT: usize = 2;
const NOISE_SPATIAL: f32 = 1.0;
const NOISE_TEMPORAL: f32 = 0.8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Mode {
    pub(crate) spatial: bool,
    pub(crate) temporal: bool,
}

fn target_index(mode: Mode, source: usize) -> usize {
    match mode.temporal {
        true => 2 * source,
        false => source,
    }
}

fn stack(frames: &[Planar], count: usize) -> Vec<f32> {
    let mut data: Vec<f32> = frames.iter().flat_map(|frame| frame.data.clone()).collect();
    let last = frames
        .last()
        .map(|frame| frame.data.clone())
        .unwrap_or_default();
    for _ in frames.len()..count {
        data.extend_from_slice(&last);
    }
    data
}

pub(crate) struct WanUpscaler {
    runtime: &'static Runtime,
    weights: PathBuf,
    config: Config,
    network: Option<(Layout, Network)>,
    vae: WanVae,
    folder: PathBuf,
}

impl WanUpscaler {
    pub(crate) fn load(folder: &Path, runtime: &'static Runtime) -> Result<Self, String> {
        let weights = folder.join(STEPPE_WEIGHTS);
        let cache = Cache::open(&weights)?;
        let config: Config = serde_json::from_value(cache.meta["config"].clone())
            .map_err(|error| format!("The Steppe weight cache is invalid: {error}"))?;
        Ok(Self {
            runtime,
            weights,
            config,
            network: None,
            vae: WanVae::new(runtime, &folder.join(VAE_WEIGHTS)),
            folder: folder.to_path_buf(),
        })
    }

    pub(crate) fn folder(&self) -> &Path {
        &self.folder
    }

    fn network(&mut self, layout: Layout) -> Result<&mut Network, String> {
        if self
            .network
            .as_ref()
            .is_none_or(|(loaded, _)| *loaded != layout)
        {
            self.network = None;
            let (model, names) = wan_graph::build(&self.config, &layout)?;
            let mut cache = Cache::open(&self.weights)?;
            let network = Network::load(self.runtime, model, &names, &mut cache)?;
            self.network = Some((layout, network));
        }
        Ok(&mut self
            .network
            .as_mut()
            .ok_or("The upscaler is unavailable")?
            .1)
    }

    pub(crate) fn upscale_tile(
        &mut self,
        layout: Layout,
        source: &[Planar],
        noise: &[Planar],
        settings: &Settings,
    ) -> Result<Vec<Planar>, String> {
        let frames = layout.target_frames();
        let side = layout.target_side();
        let frame_embedding: Vec<f32> = (0..frames)
            .flat_map(|index| sinusoidal(index as f32, 1.0))
            .collect();
        let inputs = [
            (
                "noise",
                half_tensor(
                    &[frames, LATENT_CHANNELS, side, side],
                    &stack(noise, frames),
                )?,
            ),
            (
                "source",
                half_tensor(
                    &[
                        layout.source_frames,
                        LATENT_CHANNELS,
                        layout.source_side,
                        layout.source_side,
                    ],
                    &stack(source, layout.source_frames),
                )?,
            ),
            (
                "sigma_embedding",
                half_tensor(&[1, FREQUENCY_DIM], &sinusoidal(STUDENT_SIGMA, SIGMA_SCALE))?,
            ),
            (
                "hff_embedding",
                half_tensor(&[1, FREQUENCY_DIM], &sinusoidal(settings.hff, HFF_SCALE))?,
            ),
            (
                "guidance_embedding",
                half_tensor(
                    &[1, FREQUENCY_DIM],
                    &sinusoidal(settings.guidance - 1.0, GUIDANCE_SCALE),
                )?,
            ),
            (
                "frame_embedding",
                half_tensor(&[frames, FREQUENCY_DIM], &frame_embedding)?,
            ),
        ];
        let data = self.network(layout)?.run(&inputs, &["latents"])?.remove(0);
        Ok(data
            .chunks_exact(LATENT_CHANNELS * side * side)
            .map(|frame| Planar {
                channels: LATENT_CHANNELS,
                height: side,
                width: side,
                data: frame.to_vec(),
            })
            .collect())
    }

    pub(crate) fn upscale_latents(
        &mut self,
        source: &Video,
        mode: Mode,
        settings: &Settings,
        random: &mut Random,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Video, String> {
        let source_frames = source.frames.len();
        let mode = Mode {
            temporal: mode.temporal && source_frames > 1,
            ..mode
        };
        if !mode.spatial && !mode.temporal {
            return Ok(source.clone());
        }
        let factor = if mode.spatial { 2 } else { 1 };
        let (height, width) = (factor * source.height(), factor * source.width());
        let target_frames = target_index(mode, source_frames - 1) + 1;
        let scale = if mode.spatial {
            NOISE_SPATIAL
        } else {
            NOISE_TEMPORAL
        };
        let tile = match mode.spatial && mode.temporal {
            true => COMBINED_SOURCE_TILE,
            false => SOURCE_TILE,
        };
        let noise_height = height.max(factor * tile);
        let noise_width = width.max(factor * tile);
        let noise: Vec<Planar> = (0..target_frames)
            .map(|_| {
                let mut frame = Planar::new(LATENT_CHANNELS, noise_height, noise_width);
                frame
                    .data
                    .iter_mut()
                    .for_each(|value| *value = scale * random.gaussian());
                frame
            })
            .collect();
        let window_frames = match source_frames {
            1 => 1,
            _ => WINDOW + CONTEXT,
        };
        let layout = Layout {
            spatial: mode.spatial,
            temporal: mode.temporal,
            source_frames: window_frames,
            source_side: tile,
        };
        let mut blends: Vec<Blend> = (0..target_frames)
            .map(|_| Blend::new(LATENT_CHANNELS, height, width, factor * SOURCE_OVERLAP))
            .collect();
        let window = if source_frames == 1 { 1 } else { WINDOW };
        for start in (0..source_frames).step_by(window) {
            let end = (start + window).min(source_frames);
            let first = start.saturating_sub(CONTEXT);
            let (target_first, target_last) =
                (target_index(mode, first), target_index(mode, end - 1));
            let keep_from = match start {
                0 => 0,
                _ => target_index(mode, start - 1) + 1 - target_first,
            };
            for top in starts(source.height(), tile, SOURCE_OVERLAP) {
                for left in starts(source.width(), tile, SOURCE_OVERLAP) {
                    if stop.is_cancelled() {
                        return Err("Upscaling was cancelled.".to_string());
                    }
                    let tiles: Vec<Planar> = source.frames[first..end]
                        .iter()
                        .map(|frame| frame.window(top, left, tile, tile))
                        .collect();
                    let side = layout.target_side();
                    let noise_tiles: Vec<Planar> = noise[target_first..=target_last]
                        .iter()
                        .map(|frame| frame.window(factor * top, factor * left, side, side))
                        .collect();
                    let upscaled = self.upscale_tile(layout, &tiles, &noise_tiles, settings)?;
                    let count = target_last - target_first + 1;
                    for (offset, tile) in upscaled.iter().enumerate().take(count).skip(keep_from) {
                        let mut tile = tile.clone();
                        if !mode.spatial && target_first + offset == 0 {
                            tile = tiles[0].clone();
                        }
                        blends[target_first + offset].add(&tile, factor * top, factor * left);
                    }
                    progress();
                }
            }
        }
        Ok(Video {
            frames: blends.into_iter().map(Blend::finish).collect(),
        })
    }

    pub(crate) fn upscale_video(
        &mut self,
        video: &Video,
        mode: Mode,
        settings: &Settings,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Video, String> {
        let (height, width) = (video.height(), video.width());
        self.network = None;
        let mut latents = self.vae.encode(video, stop, progress)?;
        self.vae.release();
        wan_vae::normalize(&mut latents);
        let mut random = Random(settings.seed);
        let passes = match (mode.spatial, settings.factor) {
            (true, 4) => 2,
            _ => 1,
        };
        for pass in 0..passes {
            let mode = Mode {
                temporal: mode.temporal && pass == 0,
                ..mode
            };
            latents =
                self.upscale_latents(&latents, mode, settings, &mut random, stop, progress)?;
        }
        self.network = None;
        wan_vae::denormalize(&mut latents);
        let decoded = self.vae.decode(&latents, stop, progress);
        self.vae.release();
        let decoded = decoded?;
        let factor = if mode.spatial {
            settings.factor as usize
        } else {
            1
        };
        Ok(Video {
            frames: decoded
                .frames
                .iter()
                .map(|frame| frame.crop(height * factor, width * factor))
                .collect(),
        })
    }
}

static LOADED: std::sync::Mutex<Option<WanUpscaler>> = std::sync::Mutex::new(None);

pub(crate) fn with_upscaler<T>(
    run: impl FnOnce(&mut WanUpscaler) -> Result<T, String>,
) -> Result<T, String> {
    let folder = crate::install::require(COMPONENT)?.join(FOLDER);
    let runtime = crate::inference::runtime::current()?;
    crate::inference::keep_only(crate::inference::Resident::SteppeWan);
    let mut loaded = LOADED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if loaded
        .as_ref()
        .is_none_or(|upscaler| upscaler.folder() != folder)
    {
        *loaded = None;
        *loaded = Some(WanUpscaler::load(&folder, runtime)?);
    }
    run(loaded.as_mut().ok_or("The upscaler is unavailable")?)
}

pub(crate) fn release() {
    *LOADED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
}
