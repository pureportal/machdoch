mod graph;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};

use tokio_util::sync::CancellationToken;

use super::{
    causal::{CacheState, Graph, Segment, Stage},
    runtime::Runtime,
    tiles::{split_frames, starts, Blend, Planar, Video},
    weights::Cache,
};
pub(crate) use graph::{LATENT_CHANNELS, SCALE, TEMPORAL_SCALE};

const ENCODE_TILE: usize = 384;
const ENCODE_OVERLAP: usize = 128;
const DECODE_TILE: usize = 32;
const DECODE_OVERLAP: usize = 8;

const MEAN: [f32; LATENT_CHANNELS] = [
    -0.7571, -0.7089, -0.9113, 0.1075, -0.1745, 0.9653, -0.1517, 1.5508, 0.4134, -0.0715, 0.5517,
    -0.3632, -0.1922, -0.9497, 0.2503, -0.2921,
];
const DEVIATION: [f32; LATENT_CHANNELS] = [
    2.8184, 1.4541, 2.3275, 2.6558, 1.2196, 1.7708, 2.6052, 2.0743, 3.2687, 2.1526, 2.8652, 1.5579,
    1.6382, 1.1253, 2.8251, 1.916,
];

struct Coder {
    side: (usize, usize),
    first: Stage,
    rest: Stage,
}

type GraphFactory = fn(Segment, usize, usize) -> Result<Graph, String>;

fn coder<'a>(
    slot: &'a mut Option<Coder>,
    runtime: &Runtime,
    weights: &Path,
    side: (usize, usize),
    factory: GraphFactory,
) -> Result<&'a mut Coder, String> {
    if slot.as_ref().is_none_or(|coder| coder.side != side) {
        *slot = None;
        let mut cache = Cache::open(weights)?;
        *slot = Some(Coder {
            side,
            first: Stage::load(runtime, factory(Segment::First, side.0, side.1)?, &mut cache)?,
            rest: Stage::load(runtime, factory(Segment::Rest, side.0, side.1)?, &mut cache)?,
        });
    }
    slot.as_mut()
        .ok_or_else(|| "The VAE is unavailable".to_string())
}

fn cancelled(stop: &CancellationToken) -> Result<(), String> {
    if stop.is_cancelled() {
        return Err("Processing was cancelled.".to_string());
    }
    Ok(())
}

pub(crate) struct WanVae {
    runtime: &'static Runtime,
    weights: PathBuf,
    encoder: Option<Coder>,
    decoder: Option<Coder>,
}

impl WanVae {
    pub(crate) fn new(runtime: &'static Runtime, weights: &Path) -> Self {
        Self {
            runtime,
            weights: weights.to_path_buf(),
            encoder: None,
            decoder: None,
        }
    }

    pub(crate) fn release(&mut self) {
        self.encoder = None;
        self.decoder = None;
    }

    pub(crate) fn latent_side(length: usize) -> usize {
        length.div_ceil(2 * SCALE) * 2
    }

    fn encode_tile(
        &mut self,
        video: &Video,
        side: (usize, usize),
        top: usize,
        left: usize,
    ) -> Result<Vec<Planar>, String> {
        self.decoder = None;
        let coder = coder(
            &mut self.encoder,
            self.runtime,
            &self.weights,
            side,
            graph::encoder,
        )?;
        let (height, width) = side;
        let mut state = CacheState::new();
        let first = video.window(0..1, top, left, height, width);
        let mut data = coder.first.run(
            &[("video", &[1, 3, height, width], &first)],
            "latents",
            &mut state,
        )?;
        let mut latents = Vec::new();
        let mut start = 1;
        loop {
            latents.extend(split_frames(
                &data,
                LATENT_CHANNELS,
                height / SCALE,
                width / SCALE,
            ));
            if start >= video.frames.len() {
                return Ok(latents);
            }
            let chunk = video.window(start..start + TEMPORAL_SCALE, top, left, height, width);
            data = coder.rest.run(
                &[("video", &[TEMPORAL_SCALE, 3, height, width], &chunk)],
                "latents",
                &mut state,
            )?;
            start += TEMPORAL_SCALE;
        }
    }

    fn decode_tile(
        &mut self,
        latents: &Video,
        side: (usize, usize),
        top: usize,
        left: usize,
    ) -> Result<Vec<Planar>, String> {
        self.encoder = None;
        let coder = coder(
            &mut self.decoder,
            self.runtime,
            &self.weights,
            side,
            graph::decoder,
        )?;
        let (height, width) = side;
        let mut state = CacheState::new();
        let mut frames = Vec::new();
        for index in 0..latents.frames.len() {
            let chunk = latents.window(index..index + 1, top, left, height, width);
            let stage = match index {
                0 => &mut coder.first,
                _ => &mut coder.rest,
            };
            let data = stage.run(
                &[("latents", &[1, LATENT_CHANNELS, height, width], &chunk)],
                "video",
                &mut state,
            )?;
            frames.extend(split_frames(&data, 3, height * SCALE, width * SCALE));
        }
        Ok(frames)
    }

    pub(crate) fn encode(
        &mut self,
        video: &Video,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Video, String> {
        if video.frames.is_empty() || (video.frames.len() - 1) % TEMPORAL_SCALE != 0 {
            return Err("The video needs 4n + 1 frames.".to_string());
        }
        let height = Self::latent_side(video.height());
        let width = Self::latent_side(video.width());
        let side = (
            (height * SCALE).min(ENCODE_TILE),
            (width * SCALE).min(ENCODE_TILE),
        );
        let count = 1 + (video.frames.len() - 1) / TEMPORAL_SCALE;
        let mut blends: Vec<Blend> = (0..count)
            .map(|_| Blend::new(LATENT_CHANNELS, height, width, ENCODE_OVERLAP / SCALE))
            .collect();
        for top in starts(height * SCALE, side.0, ENCODE_OVERLAP) {
            for left in starts(width * SCALE, side.1, ENCODE_OVERLAP) {
                cancelled(stop)?;
                let tiles = self.encode_tile(video, side, top, left)?;
                for (blend, tile) in blends.iter_mut().zip(&tiles) {
                    blend.add(tile, top / SCALE, left / SCALE);
                }
                progress();
            }
        }
        Ok(Video {
            frames: blends.into_iter().map(Blend::finish).collect(),
        })
    }

    pub(crate) fn decode(
        &mut self,
        latents: &Video,
        stop: &CancellationToken,
        progress: &mut dyn FnMut(),
    ) -> Result<Video, String> {
        let side = (
            latents.height().min(DECODE_TILE),
            latents.width().min(DECODE_TILE),
        );
        let count = 1 + (latents.frames.len() - 1) * TEMPORAL_SCALE;
        let (height, width) = (latents.height() * SCALE, latents.width() * SCALE);
        let mut blends: Vec<Blend> = (0..count)
            .map(|_| Blend::new(3, height, width, DECODE_OVERLAP * SCALE))
            .collect();
        for top in starts(latents.height(), side.0, DECODE_OVERLAP) {
            for left in starts(latents.width(), side.1, DECODE_OVERLAP) {
                cancelled(stop)?;
                let tiles = self.decode_tile(latents, side, top, left)?;
                for (blend, tile) in blends.iter_mut().zip(&tiles) {
                    blend.add(tile, top * SCALE, left * SCALE);
                }
                progress();
            }
        }
        Ok(Video {
            frames: blends.into_iter().map(Blend::finish).collect(),
        })
    }
}

pub(crate) fn normalize(latents: &mut Video) {
    map(latents, |value, mean, deviation| (value - mean) / deviation);
}

pub(crate) fn denormalize(latents: &mut Video) {
    map(latents, |value, mean, deviation| value * deviation + mean);
}

fn map(latents: &mut Video, transform: impl Fn(f32, f32, f32) -> f32) {
    for frame in &mut latents.frames {
        let plane = frame.height * frame.width;
        for channel in 0..LATENT_CHANNELS {
            for value in &mut frame.data[channel * plane..(channel + 1) * plane] {
                *value = transform(*value, MEAN[channel], DEVIATION[channel]);
            }
        }
    }
}
