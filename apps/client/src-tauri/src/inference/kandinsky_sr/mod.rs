mod config;
mod graph;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};

use ort::value::Tensor;
use tokio_util::sync::CancellationToken;

pub(crate) use config::Config;

use super::{
    flux2_vae::{decoder_graph, encoder_graph, Autoencoder, SCALE},
    network::{float_tensor, Network},
    runtime::{self, Runtime},
    tiles::Planar,
    weights::{convert_weights, Cache, Dtype, SafeTensors},
};

pub(crate) const COMPONENT: &str = "model-kandinsky-image-sr";
pub(crate) const FOLDER: &str = "models/kandinsky-image-sr";
pub(crate) const TRANSFORMER_WEIGHTS: &str = "transformer.mdw";
pub(crate) const VAE_WEIGHTS: &str = "vae.mdw";
pub(crate) const DEFAULT_CREATIVITY: usize = 4;
const OVERLAP: f32 = 0.25;
const LATENT_CHANNELS: usize = 16;
const CUBIC: f32 = -0.75;
const CREATIVITY: [(u32, [f32; 9]); 3] = [
    (
        1,
        [0.005, 0.015, 0.025, 0.035, 0.05, 0.07, 0.086, 0.1, 0.118],
    ),
    (2, [0.07, 0.086, 0.118, 0.134, 0.15, 0.18, 0.21, 0.27, 0.3]),
    (
        4,
        [
            0.17, 0.1885, 0.207, 0.2255, 0.244, 0.278, 0.312, 0.346, 0.38,
        ],
    ),
];

#[derive(Debug, Clone, Copy)]
pub(crate) struct Settings {
    pub(crate) factor: u32,
    pub(crate) creativity: usize,
}

pub(crate) fn strength(settings: Settings) -> Result<f32, String> {
    let levels = CREATIVITY
        .iter()
        .find(|(factor, _)| *factor == settings.factor)
        .map(|(_, levels)| levels)
        .ok_or("Kandinsky ImageSR upscales by 1×, 2× or 4×.")?;
    levels
        .get(settings.creativity)
        .copied()
        .ok_or_else(|| "Choose a creativity from 0 to 8.".to_string())
}

pub(crate) fn prepare_transformer(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let config = Config::read(&source.join("config.json"))?;
    let weights = SafeTensors::open_dir(source)?;
    let meta = serde_json::json!({ "precision": "f16", "config": config });
    convert_weights(&weights, output, Dtype::F16, meta, stop)
}

pub(crate) fn prepare_vae(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let path = source.join("config.json");
    let text = std::fs::read_to_string(&path)
        .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    let config: serde_json::Value = serde_json::from_str(&text)
        .map_err(|error| format!("The VAE configuration is invalid: {error}"))?;
    let scaling = config["scaling_factor"]
        .as_f64()
        .ok_or("The VAE configuration has no scaling factor")?;
    let weights = SafeTensors::open_dir(source)?;
    let meta = serde_json::json!({ "precision": "f32", "scaling_factor": scaling });
    convert_weights(&weights, output, Dtype::F32, meta, stop)
}

fn cubic(distance: f32) -> f32 {
    let distance = distance.abs();
    if distance <= 1.0 {
        ((CUBIC + 2.0) * distance - (CUBIC + 3.0)) * distance * distance + 1.0
    } else if distance < 2.0 {
        ((CUBIC * distance - 5.0 * CUBIC) * distance + 8.0 * CUBIC) * distance - 4.0 * CUBIC
    } else {
        0.0
    }
}

fn taps(input: usize, output: usize) -> Vec<([usize; 4], [f32; 4])> {
    let scale = input as f32 / output as f32;
    (0..output)
        .map(|index| {
            let source = (index as f32 + 0.5) * scale - 0.5;
            let base = source.floor();
            let fraction = source - base;
            let clamp = |offset: i64| (base as i64 + offset).clamp(0, input as i64 - 1) as usize;
            (
                [clamp(-1), clamp(0), clamp(1), clamp(2)],
                [
                    cubic(fraction + 1.0),
                    cubic(fraction),
                    cubic(1.0 - fraction),
                    cubic(2.0 - fraction),
                ],
            )
        })
        .collect()
}

fn resize_bicubic(image: &Planar, side: usize) -> Planar {
    let rows = taps(image.height, side);
    let columns = taps(image.width, side);
    let mut horizontal = Planar::new(image.channels, image.height, side);
    for channel in 0..image.channels {
        for y in 0..image.height {
            for (x, (indices, weights)) in columns.iter().enumerate() {
                let value = indices
                    .iter()
                    .zip(weights)
                    .map(|(index, weight)| weight * image.at(channel, y, *index))
                    .sum::<f32>();
                horizontal.data[(channel * image.height + y) * side + x] = value;
            }
        }
    }
    let mut resized = Planar::new(image.channels, side, side);
    for channel in 0..image.channels {
        for (y, (indices, weights)) in rows.iter().enumerate() {
            for x in 0..side {
                let value = indices
                    .iter()
                    .zip(weights)
                    .map(|(index, weight)| weight * horizontal.at(channel, *index, x))
                    .sum::<f32>();
                resized.data[(channel * side + y) * side + x] = value.clamp(-1.0, 1.0);
            }
        }
    }
    resized
}

fn positions(length: usize, tile: usize, stride: usize) -> Vec<usize> {
    if length <= tile {
        return vec![0];
    }
    let mut positions: Vec<usize> = (0..length - tile).step_by(stride).collect();
    if positions.last().is_some_and(|last| last + tile < length) {
        positions.push(length - tile);
    }
    positions
}

fn hanning(length: usize, open_start: bool, open_end: bool) -> Vec<f32> {
    (0..length)
        .map(|index| {
            let closed = (index < length / 2 && open_start) || (index >= length / 2 && open_end);
            match closed {
                true => 1.0,
                false => {
                    0.5 - 0.5 * (2.0 * std::f32::consts::PI * index as f32 / length as f32).cos()
                }
            }
        })
        .collect()
}

pub(crate) struct Upscaler {
    runtime: &'static Runtime,
    config: Config,
    folder: PathBuf,
    scaling: f32,
}

impl Upscaler {
    pub(crate) fn open(folder: &Path, runtime: &'static Runtime) -> Result<Self, String> {
        let config: Config = serde_json::from_value(
            Cache::open(&folder.join(TRANSFORMER_WEIGHTS))?.meta["config"].clone(),
        )
        .map_err(|error| format!("The ImageSR weight cache is invalid: {error}"))?;
        let scaling = Cache::open(&folder.join(VAE_WEIGHTS))?.meta["scaling_factor"]
            .as_f64()
            .ok_or("The VAE weight cache has no scaling factor")? as f32;
        Ok(Self {
            runtime,
            config,
            folder: folder.to_path_buf(),
            scaling,
        })
    }

    fn autoencoder(&self) -> Autoencoder {
        Autoencoder {
            latent_channels: LATENT_CHANNELS,
            quantized: false,
            image_tile: self.tile(),
        }
    }

    fn tile(&self) -> usize {
        self.config.latent_side * SCALE
    }

    fn coder(&self, decoder: bool) -> Result<Network, String> {
        let (model, names) = match decoder {
            true => decoder_graph(self.autoencoder())?,
            false => encoder_graph(self.autoencoder())?,
        };
        Network::load(
            self.runtime,
            model,
            &names,
            &mut Cache::open(&self.folder.join(VAE_WEIGHTS))?,
        )
    }

    pub(crate) fn encode(
        &self,
        tiles: &[Planar],
        stop: &CancellationToken,
    ) -> Result<Vec<Planar>, String> {
        let side = self.tile();
        let latent = self.config.latent_side;
        let mut encoder = self.coder(false)?;
        tiles
            .iter()
            .map(|tile| {
                if stop.is_cancelled() {
                    return Err("Upscaling was cancelled.".to_string());
                }
                let input = float_tensor(&[1, 3, side, side], &tile.data)?;
                let data = encoder.run(&[("image", input)], &["latents"])?.remove(0);
                Ok(Planar {
                    channels: LATENT_CHANNELS,
                    height: latent,
                    width: latent,
                    data: data.into_iter().map(|value| value * self.scaling).collect(),
                })
            })
            .collect()
    }

    pub(crate) fn correct(
        &self,
        latents: &[Planar],
        strength: f32,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Vec<Planar>, String> {
        let side = self.config.latent_side;
        let index = self.config.timestep_index(strength)? as i64;
        let (model, names) = graph::build(&self.config)?;
        let mut transformer = Network::load(
            self.runtime,
            model,
            &names,
            &mut Cache::open(&self.folder.join(TRANSFORMER_WEIGHTS))?.stopped_by(stop),
        )?;
        latents
            .iter()
            .map(|latent| {
                if stop.is_cancelled() {
                    return Err("Upscaling was cancelled.".to_string());
                }
                let inputs = [
                    (
                        "latents",
                        float_tensor(&[1, LATENT_CHANNELS, side, side], &latent.data)?,
                    ),
                    (
                        "timestep",
                        Tensor::from_array((vec![1i64], vec![index]))
                            .map_err(|error| error.to_string())?
                            .into_dyn(),
                    ),
                    ("strength", float_tensor(&[1], &[strength])?),
                ];
                let data = transformer.run(&inputs, &["latents_out"])?.remove(0);
                progress();
                Ok(Planar {
                    data,
                    ..latent.clone()
                })
            })
            .collect()
    }

    pub(crate) fn decode(
        &self,
        latents: &[Planar],
        stop: &CancellationToken,
    ) -> Result<Vec<Planar>, String> {
        let side = self.tile();
        let latent = self.config.latent_side;
        let mut decoder = self.coder(true)?;
        latents
            .iter()
            .map(|tile| {
                if stop.is_cancelled() {
                    return Err("Upscaling was cancelled.".to_string());
                }
                let scaled: Vec<f32> = tile.data.iter().map(|value| value / self.scaling).collect();
                let input = float_tensor(&[1, LATENT_CHANNELS, latent, latent], &scaled)?;
                let data = decoder.run(&[("latents", input)], &["image"])?.remove(0);
                Ok(Planar {
                    channels: 3,
                    height: side,
                    width: side,
                    data: data
                        .into_iter()
                        .map(|value| value.clamp(-1.0, 1.0))
                        .collect(),
                })
            })
            .collect()
    }

    pub(crate) fn upscale(
        &self,
        image: &Planar,
        settings: Settings,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Planar, String> {
        let strength = strength(settings)?;
        let factor = settings.factor as usize;
        let tile = self.tile();
        let source_tile = tile / factor;
        let stride = ((source_tile as f32 * (1.0 - OVERLAP)) as usize).max(1);
        let padded_height = image.height.max(source_tile);
        let padded_width = image.width.max(source_tile);
        let tops = positions(padded_height, source_tile, stride);
        let lefts = positions(padded_width, source_tile, stride);
        let cells: Vec<(usize, usize)> = (0..tops.len())
            .flat_map(|row| (0..lefts.len()).map(move |column| (row, column)))
            .collect();
        let sources: Vec<Planar> = cells
            .iter()
            .map(|(row, column)| {
                let window = image.window(tops[*row], lefts[*column], source_tile, source_tile);
                match factor {
                    1 => window,
                    _ => resize_bicubic(&window, tile),
                }
            })
            .collect();
        let latents = self.encode(&sources, stop)?;
        progress();
        let corrected = self.correct(&latents, strength, stop, progress)?;
        let decoded = self.decode(&corrected, stop)?;
        progress();
        let (height, width) = (padded_height * factor, padded_width * factor);
        let mut sum = Planar::new(3, height, width);
        let mut weights = vec![0f32; height * width];
        for ((row, column), tile_image) in cells.iter().zip(&decoded) {
            let vertical = hanning(tile, *row == 0, *row == tops.len() - 1);
            let horizontal = hanning(tile, *column == 0, *column == lefts.len() - 1);
            let (top, left) = (tops[*row] * factor, lefts[*column] * factor);
            for y in 0..tile {
                for x in 0..tile {
                    let weight = vertical[y] * horizontal[x];
                    let index = (top + y) * width + left + x;
                    weights[index] += weight;
                    for channel in 0..3 {
                        sum.data[channel * height * width + index] +=
                            weight * tile_image.at(channel, y, x);
                    }
                }
            }
        }
        for channel in 0..3 {
            for (index, weight) in weights.iter().enumerate() {
                sum.data[channel * height * width + index] /= weight.max(1e-6);
            }
        }
        Ok(sum.crop(image.height * factor, image.width * factor))
    }
}

pub(crate) fn upscale(
    image: &Planar,
    settings: Settings,
    stop: &CancellationToken,
    progress: &mut dyn FnMut(),
) -> Result<Planar, String> {
    let folder = crate::install::require(COMPONENT)?.join(FOLDER);
    super::release();
    Upscaler::open(&folder, runtime::current()?)?.upscale(image, settings, stop, progress)
}
