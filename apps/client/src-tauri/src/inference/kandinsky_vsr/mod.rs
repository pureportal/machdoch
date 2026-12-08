mod config;
mod sampling;
#[cfg(test)]
mod tests;
mod transformer;
mod upscaler;
mod vae;

use std::path::{Path, PathBuf};

use tokio_util::sync::CancellationToken;

use super::{
    causal::{CacheState, Segment, Stage},
    network::{float_tensor, Network},
    random::Random,
    runtime::{self, Runtime},
    tiles::{ramp, split_frames, starts, Blend, Planar, Video},
    weights::{convert_mapped, convert_selected, transpose_linear, Cache, Converted, Dtype, SafeTensors},
};
use config::{Config, Schedule};
use sampling::Grid;
use upscaler::Scale;
use vae::{LATENT_CHANNELS, SPATIAL_SCALE, TEMPORAL_SCALE};

pub(crate) const COMPONENT: &str = "model-kandinsky-vsr";
pub(crate) const FOLDER: &str = "models/kandinsky-vsr";
const TRANSFORMER_WEIGHTS: &str = "transformer.mdw";
const VAE_WEIGHTS: &str = "vae.mdw";
const TILE_SIZES: [(usize, usize); 3] = [(512, 512), (512, 768), (768, 512)];
const MIN_OVERLAP: f32 = 0.2;
const LQ_NOISE: f32 = 0.7;
const ENCODE_TILE: usize = 512;
const ENCODE_OVERLAP: usize = 128;
const DECODE_TILE: usize = 16;
const DECODE_OVERLAP: usize = 6;
const WINDOW_FRAMES: usize = 7;
const WINDOW_OVERLAP: usize = 3;
const UPSCALE_FRAMES: usize = 88;
const UPSCALE_HALO: usize = 24;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Factor {
    Two,
    TwoAndQuarter,
    Four,
}

impl Factor {
    pub(crate) fn parse(value: f64) -> Result<Self, String> {
        match value {
            value if value == 2.0 => Ok(Self::Two),
            value if value == 2.25 => Ok(Self::TwoAndQuarter),
            value if value == 4.0 => Ok(Self::Four),
            _ => Err("Kandinsky VSR upscales videos by 2×, 2.25× or 4×.".to_string()),
        }
    }

    fn scale(self) -> Scale {
        match self {
            Self::Two | Self::TwoAndQuarter => Scale::Two,
            Self::Four => Scale::Four,
        }
    }

    fn pre_upscale(self) -> f64 {
        match self {
            Self::TwoAndQuarter => 1.125,
            Self::Two | Self::Four => 1.0,
        }
    }
}

fn upscaler_weights(scale: Scale) -> &'static str {
    match scale {
        Scale::Two => "upscaler-x2.mdw",
        Scale::Four => "upscaler-x4.mdw",
    }
}

pub(crate) fn prepare_transformer(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let config = Config::read(&source.join("config.json"))?;
    let scheduler = source
        .parent()
        .ok_or("The transformer folder has no parent")?
        .join("scheduler/scheduler_config.json");
    let schedule = Schedule::read(&scheduler)?;
    if schedule.n_grid != config.grid() {
        return Err("The Kandinsky VSR scheduler does not match the transformer".to_string());
    }
    let weights = SafeTensors::open_dir(source)?;
    let meta = serde_json::json!({ "config": config, "schedule": schedule });
    let precision = |name: &str| match transformer::keeps_full_precision(name) {
        true => Some(Dtype::F32),
        false => Some(Dtype::F16),
    };
    convert_selected(&weights, output, precision, meta, stop)
}

pub(crate) fn prepare_vae(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let scaling = config::read_vae_scaling(&source.join("config.json"))?;
    let weights = SafeTensors::open_dir(source)?;
    let meta = serde_json::json!({ "scaling_factor": scaling });
    convert_mapped(&weights, output, |_| Some(Dtype::F16), split_time_taps, meta, stop)
}

pub(crate) fn prepare_upscaler(
    source: &Path,
    output: &Path,
    factor: usize,
    stop: &CancellationToken,
) -> Result<(), String> {
    let scale = match factor {
        2 => Scale::Two,
        4 => Scale::Four,
        _ => return Err(format!("No {factor}× latent upscaler exists")),
    };
    let weights = SafeTensors::open_dir(source)?;
    let meta = serde_json::json!({ "scale": factor });
    let select = |name: &str| upscaler::uses_weight(name, scale).then_some(Dtype::F16);
    convert_mapped(&weights, output, select, split_time_taps, meta, stop)
}

fn split_time_taps(name: &str, shape: Vec<i64>, values: Vec<f32>) -> Converted {
    let [outputs, inputs, taps, height, width] = shape[..] else {
        return transpose_linear(name, shape, values);
    };
    let tap_dims = vec![outputs, inputs, height, width];
    if taps == 1 {
        return vec![(name.to_string(), tap_dims, values)];
    }
    let plane = (height * width) as usize;
    let taps = taps as usize;
    (0..taps)
        .map(|tap| {
            let data = values
                .chunks_exact(taps * plane)
                .flat_map(|filter| filter[tap * plane..(tap + 1) * plane].iter().copied())
                .collect();
            (format!("{name}.tap{tap}"), tap_dims.clone(), data)
        })
        .collect()
}

fn cancelled(stop: &CancellationToken) -> Result<(), String> {
    match stop.is_cancelled() {
        true => Err("Upscaling was cancelled.".to_string()),
        false => Ok(()),
    }
}

fn clamped_window(
    video: &Video,
    frames: std::ops::Range<usize>,
    top: usize,
    left: usize,
    height: usize,
    width: usize,
) -> Vec<f32> {
    let last = video.frames.len() - 1;
    frames
        .flat_map(|index| {
            video.frames[index.min(last)]
                .window(top, left, height, width)
                .data
        })
        .collect()
}

fn bilinear_taps(input: usize, output: usize) -> Vec<(usize, usize, f32)> {
    let scale = input as f64 / output as f64;
    (0..output)
        .map(|index| {
            let source = ((index as f64 + 0.5) * scale - 0.5).max(0.0);
            let lower = (source.floor() as usize).min(input - 1);
            let upper = (lower + 1).min(input - 1);
            (lower, upper, (source - lower as f64) as f32)
        })
        .collect()
}

fn resize_bilinear(frame: &Planar, height: usize, width: usize) -> Planar {
    let rows = bilinear_taps(frame.height, height);
    let columns = bilinear_taps(frame.width, width);
    let mut resized = Planar::new(frame.channels, height, width);
    for channel in 0..frame.channels {
        for (y, (top, bottom, vertical)) in rows.iter().enumerate() {
            for (x, (left, right, horizontal)) in columns.iter().enumerate() {
                let upper = frame.at(channel, *top, *left) * (1.0 - horizontal)
                    + frame.at(channel, *top, *right) * horizontal;
                let lower = frame.at(channel, *bottom, *left) * (1.0 - horizontal)
                    + frame.at(channel, *bottom, *right) * horizontal;
                resized.data[(channel * height + y) * width + x] =
                    upper * (1.0 - vertical) + lower * vertical;
            }
        }
    }
    resized
}

fn tile_size(height: usize, width: usize) -> (usize, usize) {
    let aspect = width as f64 / height as f64;
    TILE_SIZES
        .into_iter()
        .min_by(|left, right| {
            let distance = |(h, w): (usize, usize)| (w as f64 / h as f64 - aspect).abs();
            distance(*left).total_cmp(&distance(*right))
        })
        .unwrap_or(TILE_SIZES[0])
}

fn to_tokens(frames: &[Planar]) -> Vec<f32> {
    let mut tokens = Vec::with_capacity(frames.iter().map(|frame| frame.data.len()).sum());
    for frame in frames {
        let plane = frame.height * frame.width;
        for position in 0..plane {
            tokens.extend((0..frame.channels).map(|channel| frame.data[channel * plane + position]));
        }
    }
    tokens
}

fn from_tokens(tokens: &[f32], channels: usize, height: usize, width: usize) -> Vec<Planar> {
    let plane = height * width;
    tokens
        .chunks_exact(plane * channels)
        .map(|frame| {
            let mut planar = Planar::new(channels, height, width);
            for position in 0..plane {
                for channel in 0..channels {
                    planar.data[channel * plane + position] = frame[position * channels + channel];
                }
            }
            planar
        })
        .collect()
}

struct Encoder {
    first: Stage,
    rest: Stage,
}

impl Encoder {
    fn load(
        runtime: &Runtime,
        weights: &Path,
        (height, width): (usize, usize),
        stop: &CancellationToken,
    ) -> Result<Self, String> {
        let mut cache = Cache::open(weights)?.stopped_by(stop);
        Ok(Self {
            first: Stage::load(runtime, vae::encoder(Segment::First, height, width)?, &mut cache)?,
            rest: Stage::load(runtime, vae::encoder(Segment::Rest, height, width)?, &mut cache)?,
        })
    }

    fn stage(&mut self, segment: Segment) -> &mut Stage {
        match segment {
            Segment::First => &mut self.first,
            Segment::Rest => &mut self.rest,
        }
    }
}

pub(crate) struct Tile {
    pub(crate) top: usize,
    pub(crate) left: usize,
}

pub(crate) struct Upscaler {
    runtime: &'static Runtime,
    folder: PathBuf,
    config: Config,
    schedule: Schedule,
    scaling: f32,
}

impl Upscaler {
    pub(crate) fn open(folder: &Path, runtime: &'static Runtime) -> Result<Self, String> {
        let meta = Cache::open(&folder.join(TRANSFORMER_WEIGHTS))?.meta;
        let invalid = |error: serde_json::Error| format!("The VSR weight cache is invalid: {error}");
        let config: Config = serde_json::from_value(meta["config"].clone()).map_err(invalid)?;
        let schedule: Schedule =
            serde_json::from_value(meta["schedule"].clone()).map_err(invalid)?;
        let scaling = Cache::open(&folder.join(VAE_WEIGHTS))?.meta["scaling_factor"]
            .as_f64()
            .ok_or("The VAE weight cache has no scaling factor")? as f32;
        Ok(Self {
            runtime,
            folder: folder.to_path_buf(),
            config,
            schedule,
            scaling,
        })
    }

    fn encode_tile(
        &self,
        encoder: &mut Encoder,
        video: &Video,
        (top, left): (usize, usize),
        (height, width): (usize, usize),
        stop: &CancellationToken,
    ) -> Result<Vec<Planar>, String> {
        let count = 1 + (video.frames.len() - 1) / TEMPORAL_SCALE;
        let mut state = CacheState::new();
        let mut latents = Vec::with_capacity(count);
        let mut start = 0;
        let mut segment = Segment::First;
        while latents.len() < count {
            cancelled(stop)?;
            let length = vae::segment_frames(segment);
            let chunk = clamped_window(video, start..start + length, top, left, height, width);
            let data = encoder.stage(segment).run(
                &[("video", &[length, 3, height, width], &chunk)],
                "latents",
                &mut state,
            )?;
            latents.extend(split_frames(
                &data,
                LATENT_CHANNELS,
                height / SPATIAL_SCALE,
                width / SPATIAL_SCALE,
            ));
            start += length;
            segment = Segment::Rest;
        }
        latents.truncate(count);
        Ok(latents)
    }

    pub(crate) fn encode(&self, video: &Video, stop: &CancellationToken) -> Result<Vec<Planar>, String> {
        let shifted = Video {
            frames: video
                .frames
                .iter()
                .map(|frame| Planar {
                    data: frame
                        .data
                        .iter()
                        .map(|value| (value + 1.0) * (127.5 / 128.0) - 1.0)
                        .collect(),
                    ..frame.clone()
                })
                .collect(),
        };
        let (height, width) = (video.height(), video.width());
        let side = (height.min(ENCODE_TILE), width.min(ENCODE_TILE));
        cancelled(stop)?;
        let mut encoder = Encoder::load(self.runtime, &self.folder.join(VAE_WEIGHTS), side, stop)?;
        let count = 1 + (video.frames.len() - 1) / TEMPORAL_SCALE;
        let overlap = ENCODE_OVERLAP / SPATIAL_SCALE;
        let (latent_height, latent_width) = (height / SPATIAL_SCALE, width / SPATIAL_SCALE);
        let mut blends: Vec<Blend> = (0..count)
            .map(|_| Blend::new(LATENT_CHANNELS, latent_height, latent_width, overlap))
            .collect();
        for top in starts(height, side.0, ENCODE_OVERLAP) {
            for left in starts(width, side.1, ENCODE_OVERLAP) {
                let latents = self.encode_tile(&mut encoder, &shifted, (top, left), side, stop)?;
                for (blend, latent) in blends.iter_mut().zip(&latents) {
                    blend.add(latent, top / SPATIAL_SCALE, left / SPATIAL_SCALE);
                }
            }
        }
        Ok(blends
            .into_iter()
            .map(|blend| {
                let mut latent = blend.finish();
                latent.data.iter_mut().for_each(|value| *value *= self.scaling);
                latent
            })
            .collect())
    }

    pub(crate) fn upscale_latents(
        &self,
        latents: &[Planar],
        scale: Scale,
        tiles: &[Tile],
        (height, width): (usize, usize),
        stop: &CancellationToken,
    ) -> Result<Vec<Vec<Planar>>, String> {
        let count = latents.len();
        let frames = count.min(UPSCALE_FRAMES);
        let (model, names) = upscaler::build(scale, frames, height, width)?;
        let mut network = Network::load(
            self.runtime,
            model,
            &names,
            &mut Cache::open(&self.folder.join(upscaler_weights(scale)))?.stopped_by(stop),
        )?;
        let factor = scale.factor();
        let core = match count > UPSCALE_FRAMES {
            true => UPSCALE_FRAMES - 2 * UPSCALE_HALO,
            false => count,
        };
        let video = Video {
            frames: latents.to_vec(),
        };
        tiles
            .iter()
            .map(|tile| {
                let mut upscaled = Vec::with_capacity(count);
                for first in (0..count).step_by(core) {
                    cancelled(stop)?;
                    let start = first.saturating_sub(UPSCALE_HALO).min(count - frames);
                    let input = clamped_window(
                        &video,
                        start..start + frames,
                        tile.top / SPATIAL_SCALE,
                        tile.left / SPATIAL_SCALE,
                        height,
                        width,
                    );
                    let output = network
                        .run(
                            &[(
                                "latents",
                                float_tensor(&[frames, LATENT_CHANNELS, height, width], &input)?,
                            )],
                            &["upscaled"],
                        )?
                        .remove(0);
                    let produced =
                        split_frames(&output, LATENT_CHANNELS, height * factor, width * factor);
                    let kept = core.min(count - first);
                    upscaled.extend(produced.into_iter().skip(first - start).take(kept));
                }
                Ok(upscaled)
            })
            .collect()
    }

    fn denoise_window(
        &self,
        network: &mut Network,
        start: &[f32],
        grid: Grid,
    ) -> Result<Vec<f32>, String> {
        let channels = LATENT_CHANNELS;
        let order = grid.order();
        let tokens = order.len();
        let mut state: Vec<f32> = order
            .iter()
            .flat_map(|source| start[source * channels..(source + 1) * channels].iter().copied())
            .collect();
        let pairs = self.config.head_dim() / 2;
        let (cos, sin) = sampling::rope(&self.config, grid, &order);
        let blocks = grid.blocks();
        let sta = sampling::sliding_tiles(&self.config, grid);
        let steps = sampling::steps(&self.schedule);
        let features = self.config.input_features();
        for step in 0..steps.sigmas.len() {
            let timestep = steps.sigmas[step] * self.schedule.num_train_timesteps as f32;
            let mut input = vec![0f32; tokens * features];
            for (token, values) in state.chunks_exact(channels).enumerate() {
                input[token * features..token * features + channels].copy_from_slice(values);
            }
            let time = sampling::time_embedding(&self.config, timestep);
            let inputs = [
                ("tokens", float_tensor(&[tokens, features], &input)?),
                ("time", float_tensor(&[1, self.config.model_dim], &time)?),
                ("cos", float_tensor(&[tokens, 1, pairs, 1], &cos)?),
                ("sin", float_tensor(&[tokens, 1, pairs, 1], &sin)?),
                ("sta", float_tensor(&[blocks, blocks], &sta)?),
            ];
            let prediction = network.run(&inputs, &["prediction"])?.remove(0);
            state = sampling::policy_step(&self.schedule, &steps, step, &prediction, &state, channels);
        }
        let mut result = vec![0f32; state.len()];
        for (position, source) in order.iter().enumerate() {
            result[source * channels..(source + 1) * channels]
                .copy_from_slice(&state[position * channels..(position + 1) * channels]);
        }
        Ok(result)
    }

    pub(crate) fn denoise(
        &self,
        tiles: &[Vec<Planar>],
        noise: &mut dyn FnMut(usize) -> Vec<f32>,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Vec<Vec<Planar>>, String> {
        let (model, names) = transformer::build(&self.config)?;
        let mut network = Network::load(
            self.runtime,
            model,
            &names,
            &mut Cache::open(&self.folder.join(TRANSFORMER_WEIGHTS))?.stopped_by(stop),
        )?;
        let keep = (1.0 - LQ_NOISE * LQ_NOISE).sqrt();
        tiles
            .iter()
            .map(|frames| {
                let (height, width) = (frames[0].height, frames[0].width);
                let plane = height * width * LATENT_CHANNELS;
                let lq = to_tokens(frames);
                let noise = noise(lq.len());
                let start: Vec<f32> = lq
                    .iter()
                    .zip(&noise)
                    .map(|(value, noise)| keep * value + LQ_NOISE * noise)
                    .collect();
                let count = frames.len();
                let mut sum = vec![0f32; start.len()];
                let mut weights = vec![0f32; count];
                let window = count.min(WINDOW_FRAMES);
                for first in starts(count, window, WINDOW_OVERLAP) {
                    cancelled(stop)?;
                    let grid = Grid {
                        frames: window,
                        height,
                        width,
                    };
                    let range = first * plane..(first + window) * plane;
                    let denoised = self.denoise_window(&mut network, &start[range.clone()], grid)?;
                    for (offset, values) in denoised.chunks_exact(plane).enumerate() {
                        let frame = first + offset;
                        let weight = ramp(offset, window, WINDOW_OVERLAP, first > 0, first + window < count);
                        weights[frame] += weight;
                        for (target, value) in sum[frame * plane..(frame + 1) * plane].iter_mut().zip(values) {
                            *target += weight * value;
                        }
                    }
                    progress();
                }
                for (frame, weight) in weights.iter().enumerate() {
                    sum[frame * plane..(frame + 1) * plane]
                        .iter_mut()
                        .for_each(|value| *value /= weight);
                }
                Ok(from_tokens(&sum, LATENT_CHANNELS, height, width))
            })
            .collect()
    }

    fn decode_tile(
        &self,
        decoder: &mut Stage,
        latents: &[Planar],
        (top, left): (usize, usize),
        (height, width): (usize, usize),
        stop: &CancellationToken,
    ) -> Result<Vec<Planar>, String> {
        let mut state = CacheState::new();
        let mut frames = Vec::with_capacity(1 + (latents.len() - 1) * TEMPORAL_SCALE);
        for (position, latent) in latents.iter().enumerate() {
            cancelled(stop)?;
            let first = [if position == 0 { 1.0 } else { 0.0 }];
            let scaled: Vec<f32> = latent
                .window(top, left, height, width)
                .data
                .into_iter()
                .map(|value| value / self.scaling)
                .collect();
            let data = decoder.run(
                &[
                    ("latents", &[1, LATENT_CHANNELS, height, width], &scaled),
                    ("first", &[1], &first),
                ],
                "video",
                &mut state,
            )?;
            let produced = split_frames(&data, 3, height * SPATIAL_SCALE, width * SPATIAL_SCALE);
            let skipped = match position {
                0 => produced.len() - 1,
                _ => 0,
            };
            frames.extend(produced.into_iter().skip(skipped));
        }
        Ok(frames)
    }

    pub(crate) fn decode(
        &self,
        tiles: &[Vec<Planar>],
        stop: &CancellationToken,
        mut consume: impl FnMut(usize, Vec<Planar>),
    ) -> Result<(), String> {
        let (height, width) = (tiles[0][0].height, tiles[0][0].width);
        let side = (height.min(DECODE_TILE), width.min(DECODE_TILE));
        let mut decoder = Stage::load_unfused(
            self.runtime,
            vae::decoder(side.0, side.1)?,
            &mut Cache::open(&self.folder.join(VAE_WEIGHTS))?.stopped_by(stop),
        )?;
        let (output_height, output_width) = (height * SPATIAL_SCALE, width * SPATIAL_SCALE);
        for (index, latents) in tiles.iter().enumerate() {
            let count = 1 + (latents.len() - 1) * TEMPORAL_SCALE;
            let mut blends: Vec<Blend> = (0..count)
                .map(|_| Blend::new(3, output_height, output_width, DECODE_OVERLAP * SPATIAL_SCALE))
                .collect();
            for top in starts(height, side.0, DECODE_OVERLAP) {
                for left in starts(width, side.1, DECODE_OVERLAP) {
                    let frames = self.decode_tile(&mut decoder, latents, (top, left), side, stop)?;
                    for (blend, frame) in blends.iter_mut().zip(&frames) {
                        blend.add(frame, top * SPATIAL_SCALE, left * SPATIAL_SCALE);
                    }
                }
            }
            let frames = blends
                .into_iter()
                .map(|blend| {
                    let mut frame = blend.finish();
                    for value in &mut frame.data {
                        *value = ((*value + 1.0) * (128.0 / 127.5) - 1.0).clamp(-1.0, 1.0);
                    }
                    frame
                })
                .collect();
            consume(index, frames);
        }
        Ok(())
    }

    pub(crate) fn upscale(
        &self,
        video: &Video,
        factor: Factor,
        seed: u64,
        stop: &CancellationToken,
        report: &mut dyn FnMut(f64),
    ) -> Result<Video, String> {
        let count = video.frames.len();
        if count == 0 || (count - 1) % TEMPORAL_SCALE != 0 {
            return Err("The video needs 4n + 1 frames.".to_string());
        }
        let pre = factor.pre_upscale();
        let (height, width) = (
            (video.height() as f64 * pre).round() as usize,
            (video.width() as f64 * pre).round() as usize,
        );
        let scale = factor.scale();
        let tiling = scale.factor();
        let (base_height, base_width) = tile_size(height, width);
        let (tile_height, tile_width) = (base_height / tiling, base_width / tiling);
        let padded_height = height.next_multiple_of(SPATIAL_SCALE).max(tile_height);
        let padded_width = width.next_multiple_of(SPATIAL_SCALE).max(tile_width);
        let source = Video {
            frames: video
                .frames
                .iter()
                .map(|frame| match pre == 1.0 {
                    true => frame.window(0, 0, padded_height, padded_width),
                    false => resize_bilinear(frame, height, width).window(
                        0,
                        0,
                        padded_height,
                        padded_width,
                    ),
                })
                .collect(),
        };
        let tiles: Vec<Tile> = sampling::tile_positions(padded_height, tile_height, MIN_OVERLAP, SPATIAL_SCALE)
            .into_iter()
            .flat_map(|top| {
                sampling::tile_positions(padded_width, tile_width, MIN_OVERLAP, SPATIAL_SCALE)
                    .into_iter()
                    .map(move |left| Tile { top, left })
            })
            .collect();
        let latent_frames = 1 + (count - 1) / TEMPORAL_SCALE;
        let denoise_windows = starts(latent_frames, latent_frames.min(WINDOW_FRAMES), WINDOW_OVERLAP).len();
        let steps = 2 + tiles.len() * (denoise_windows + 1);
        let mut done = 0;
        let mut progress = || {
            done += 1;
            report(done as f64 / steps as f64);
        };
        let latents = self.encode(&source, stop)?;
        progress();
        let latent_side = (tile_height / SPATIAL_SCALE, tile_width / SPATIAL_SCALE);
        let lq = self.upscale_latents(&latents, scale, &tiles, latent_side, stop)?;
        drop(latents);
        progress();
        let mut random = Random(seed);
        let mut noise = |length: usize| (0..length).map(|_| random.gaussian()).collect();
        let denoised = self.denoise(&lq, &mut noise, stop, &mut progress)?;
        drop(lq);
        let (output_height, output_width) = (padded_height * tiling, padded_width * tiling);
        let window = sampling::hann(base_height, base_width);
        let mut frames: Vec<Planar> = (0..count)
            .map(|_| Planar::new(3, output_height, output_width))
            .collect();
        let mut weights = vec![0f32; output_height * output_width];
        for tile in &tiles {
            let (top, left) = (tile.top * tiling, tile.left * tiling);
            for y in 0..base_height {
                for x in 0..base_width {
                    weights[(top + y) * output_width + left + x] += window[y * base_width + x];
                }
            }
        }
        let plane = output_height * output_width;
        self.decode(&denoised, stop, |index, decoded| {
            let (top, left) = (tiles[index].top * tiling, tiles[index].left * tiling);
            for (target, frame) in frames.iter_mut().zip(&decoded) {
                for channel in 0..3 {
                    for y in 0..base_height {
                        for x in 0..base_width {
                            let position = (top + y) * output_width + left + x;
                            target.data[channel * plane + position] +=
                                window[y * base_width + x] * frame.at(channel, y, x);
                        }
                    }
                }
            }
            progress();
        })?;
        let (kept_height, kept_width) = (height * tiling, width * tiling);
        Ok(Video {
            frames: frames
                .into_iter()
                .map(|mut frame| {
                    for channel in 0..3 {
                        for (position, weight) in weights.iter().enumerate() {
                            let value = &mut frame.data[channel * plane + position];
                            *value = (*value / weight).clamp(-1.0, 1.0);
                        }
                    }
                    frame.crop(kept_height, kept_width)
                })
                .collect(),
        })
    }
}

pub(crate) fn upscale(
    video: &Video,
    factor: Factor,
    seed: u64,
    stop: &CancellationToken,
    report: &mut dyn FnMut(f64),
) -> Result<Video, String> {
    let folder = crate::install::require(COMPONENT)?.join(FOLDER);
    super::release();
    Upscaler::open(&folder, runtime::current()?)?.upscale(video, factor, seed, stop, report)
}
