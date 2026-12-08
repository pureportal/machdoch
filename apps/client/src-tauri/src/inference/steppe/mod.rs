mod config;
mod graph;
#[cfg(test)]
mod tests;
pub(crate) mod wan;
mod wan_graph;

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

use tokio_util::sync::CancellationToken;

use super::{
    flux2_vae::{Vae, LATENT_CHANNELS},
    network::{half_tensor, Network},
    random::Random,
    runtime::{self, Runtime},
    tiles::{starts, Blend, Planar},
    weights::{convert_weights, Cache, Dtype, SafeTensors},
};
pub(crate) use config::Config;
use graph::{FREQUENCY_DIM, SOURCE_TILE, TARGET_TILE};

pub(crate) const COMPONENT: &str = "model-steppe-flux2";
pub(crate) const FOLDER: &str = "models/steppe-flux2";
pub(crate) const STEPPE_WEIGHTS: &str = "steppe.mdw";
pub(crate) const VAE_WEIGHTS: &str = "vae.mdw";
const SOURCE_OVERLAP: usize = 16;
const SIGMA_SCALE: f32 = 1000.0;
const HFF_SCALE: f32 = 1000.0;
const GUIDANCE_SCALE: f32 = 500.0;
const STUDENT_SIGMA: f32 = 1.0;
pub(crate) const DEFAULT_HFF: f32 = 0.9;
pub(crate) const DEFAULT_GUIDANCE: f32 = 1.0;

pub(crate) fn sinusoidal(value: f32, scale: f32) -> Vec<f32> {
    let half = FREQUENCY_DIM / 2;
    let angles: Vec<f32> = (0..half)
        .map(|index| value * scale * (-(10000f32.ln()) * index as f32 / half as f32).exp())
        .collect();
    angles
        .iter()
        .map(|angle| angle.sin())
        .chain(angles.iter().map(|angle| angle.cos()))
        .collect()
}

pub(crate) fn prepare_steppe(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let weights = SafeTensors::open(&[source.to_path_buf()])?;
    let config = Config::from_weights(&weights, "flux_2")?;
    let meta = serde_json::json!({ "precision": "f16", "config": config });
    convert_weights(&weights, output, Dtype::F16, meta, stop)
}

pub(crate) fn prepare_steppe_wan(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let weights = SafeTensors::open(&[source.to_path_buf()])?;
    let config = Config::from_weights(&weights, "wan_2_1")?;
    let meta = serde_json::json!({ "precision": "f16", "config": config });
    convert_weights(&weights, output, Dtype::F16, meta, stop)
}

pub(crate) fn prepare_vae(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let weights = SafeTensors::open_dir(source)?;
    convert_weights(
        &weights,
        output,
        Dtype::F32,
        serde_json::json!({ "precision": "f32" }),
        stop,
    )
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Settings {
    pub(crate) factor: u32,
    pub(crate) seed: u64,
    pub(crate) hff: f32,
    pub(crate) guidance: f32,
}

pub(crate) struct Upscaler {
    network: Network,
    vae: Vae,
    folder: PathBuf,
}

impl Upscaler {
    pub(crate) fn load(folder: &Path, runtime: &Runtime) -> Result<Self, String> {
        let mut cache = Cache::open(&folder.join(STEPPE_WEIGHTS))?;
        let config: Config = serde_json::from_value(cache.meta["config"].clone())
            .map_err(|error| format!("The Steppe weight cache is invalid: {error}"))?;
        let (model, names) = graph::build(&config)?;
        let network = Network::load(runtime, model, &names, &mut cache)?;
        let vae = Vae::load(runtime, &folder.join(VAE_WEIGHTS))?;
        Ok(Self {
            network,
            vae,
            folder: folder.to_path_buf(),
        })
    }

    #[cfg(test)]
    pub(crate) fn vae(&mut self) -> &mut Vae {
        &mut self.vae
    }

    pub(crate) fn upscale_tile(
        &mut self,
        source: &Planar,
        noise: &Planar,
        settings: &Settings,
    ) -> Result<Planar, String> {
        let inputs = [
            (
                "noise",
                half_tensor(&[1, LATENT_CHANNELS, TARGET_TILE, TARGET_TILE], &noise.data)?,
            ),
            (
                "source",
                half_tensor(
                    &[1, LATENT_CHANNELS, SOURCE_TILE, SOURCE_TILE],
                    &source.data,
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
        ];
        let data = self.network.run(&inputs, &["latents"])?.remove(0);
        Ok(Planar {
            channels: LATENT_CHANNELS,
            height: TARGET_TILE,
            width: TARGET_TILE,
            data,
        })
    }

    pub(crate) fn upscale_latents(
        &mut self,
        source: &Planar,
        settings: &Settings,
        random: &mut Random,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Planar, String> {
        let (height, width) = (2 * source.height, 2 * source.width);
        let mut noise = Planar::new(
            LATENT_CHANNELS,
            height.max(TARGET_TILE),
            width.max(TARGET_TILE),
        );
        noise
            .data
            .iter_mut()
            .for_each(|value| *value = random.gaussian());
        let mut blend = Blend::new(LATENT_CHANNELS, height, width, 2 * SOURCE_OVERLAP);
        for top in starts(source.height, SOURCE_TILE, SOURCE_OVERLAP) {
            for left in starts(source.width, SOURCE_TILE, SOURCE_OVERLAP) {
                if stop.is_cancelled() {
                    return Err("Upscaling was cancelled.".to_string());
                }
                let tile = source.window(top, left, SOURCE_TILE, SOURCE_TILE);
                let noise_tile = noise.window(2 * top, 2 * left, TARGET_TILE, TARGET_TILE);
                let upscaled = self.upscale_tile(&tile, &noise_tile, settings)?;
                blend.add(&upscaled, 2 * top, 2 * left);
                progress();
            }
        }
        Ok(blend.finish())
    }

    pub(crate) fn upscale_image(
        &mut self,
        image: &Planar,
        settings: &Settings,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Planar, String> {
        if !matches!(settings.factor, 2 | 4) {
            return Err("Choose a 2× or 4× upscale.".to_string());
        }
        let mut latents = self.vae.encode(image, progress)?;
        self.vae.normalize(&mut latents);
        let mut random = Random(settings.seed);
        for _ in 0..settings.factor.trailing_zeros() {
            latents = self.upscale_latents(&latents, settings, &mut random, stop, progress)?;
        }
        self.vae.denormalize(&mut latents);
        let decoded = self.vae.decode(&latents, progress)?;
        let factor = settings.factor as usize;
        Ok(decoded.crop(image.height * factor, image.width * factor))
    }
}

static LOADED: Mutex<Option<Upscaler>> = Mutex::new(None);

pub(crate) fn upscale(
    image: &Planar,
    settings: &Settings,
    stop: &CancellationToken,
    progress: &mut dyn FnMut(),
) -> Result<Planar, String> {
    let folder = crate::install::require(COMPONENT)?.join(FOLDER);
    let runtime = runtime::current()?;
    crate::inference::keep_only(crate::inference::Resident::Steppe);
    let mut loaded = LOADED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if loaded
        .as_ref()
        .is_none_or(|upscaler| upscaler.folder != folder)
    {
        *loaded = None;
        *loaded = Some(Upscaler::load(&folder, runtime)?);
    }
    loaded
        .as_mut()
        .ok_or("The upscaler is unavailable")?
        .upscale_image(image, settings, stop, progress)
}

pub(crate) fn release() {
    *LOADED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
}
