mod canvas;
mod convert;
mod document;
#[cfg(test)]
mod tests;
mod vision_graph;

use std::{ops::ControlFlow, path::Path};

use image::RgbImage;
use tokio_util::sync::CancellationToken;

use super::{
    llama::{self, Writer},
    network::{half_tensor, Network},
    runtime::Runtime,
    weights::Cache,
};

pub(crate) const COMPONENT: &str = "model-unlimited-svg";
const VISION_FILE: &str = "models/unlimited-svg/vision.mdw";
const WRITER_FILE: &str = "models/unlimited-svg/Unlimited-SVG-Q8_0.gguf";
const PROMPT: &str = " SVG:";
const CANVAS: usize = 2048;
const GRID: usize = 32;
const TEXT_WIDTH: usize = 1280;
const EMBEDDINGS: usize = GRID * (GRID + 1) + 1;
const CONTEXT_TOKENS: u32 = 32_768;
const MAX_TOKENS: usize = 30_000;
const TEMPERATURE: f32 = 0.6;
const REPEAT_CHECK_TOKENS: usize = 128;
const REPEAT_WINDOW: usize = 768;
const REPEAT_LONGEST_PERIOD: usize = 192;
const TYPICAL_TOKENS: f64 = 4_000.0;

pub(crate) struct Picture {
    pub(crate) image: RgbImage,
    pub(crate) transparent: bool,
}

pub(crate) struct Subject {
    embeddings: Vec<f32>,
    size: (u32, u32),
    transparent: bool,
}

pub(crate) struct Artist {
    writer: Writer,
}

pub(crate) fn prepare(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    convert::convert(source, output, stop)
}

pub(crate) fn study(
    root: &Path,
    runtime: &'static Runtime,
    pictures: &[Picture],
    stop: &CancellationToken,
) -> Result<Vec<Subject>, String> {
    let (model, weights) = vision_graph::build()?;
    let mut cache = Cache::open(&root.join(VISION_FILE))?.stopped_by(stop);
    let mut network = Network::load_unfused(runtime, model, &weights, &mut cache)?;
    pictures
        .iter()
        .map(|picture| {
            check(stop)?;
            let pixels = half_tensor(&[1, 3, CANVAS, CANVAS], &canvas::pixels(&picture.image))?;
            let embeddings = network
                .run(&[("pixels", pixels)], &["embeddings"])
                .map_err(|error| format!("The image could not be read: {error}"))?
                .remove(0);
            Ok(Subject {
                embeddings,
                size: picture.image.dimensions(),
                transparent: picture.transparent,
            })
        })
        .collect()
}

fn check(stop: &CancellationToken) -> Result<(), String> {
    match stop.is_cancelled() {
        true => Err("SVG generation was cancelled.".to_string()),
        false => Ok(()),
    }
}

fn is_repeating(tokens: &[i32]) -> bool {
    let Some(start) = tokens.len().checked_sub(REPEAT_WINDOW) else {
        return false;
    };
    let recent = &tokens[start..];
    (1..=REPEAT_LONGEST_PERIOD).any(|period| recent[period..] == recent[..REPEAT_WINDOW - period])
}

impl Artist {
    pub(crate) fn load(root: &Path) -> Result<Self, String> {
        Ok(Self {
            writer: Writer::load(
                &root.join(llama::FOLDER),
                &root.join(WRITER_FILE),
                CONTEXT_TOKENS,
            )?,
        })
    }

    pub(crate) fn draw(
        &mut self,
        subject: &Subject,
        version: u32,
        stop: &CancellationToken,
        report: &mut dyn FnMut(f64),
    ) -> Result<String, String> {
        let writer = &mut self.writer;
        let prompt = writer.tokens(PROMPT)?;
        writer.clear();
        writer.read(&[writer.first_token()])?;
        writer.read_embeddings(&subject.embeddings)?;
        writer.read(&prompt)?;
        let mut repeating = false;
        let tokens = writer.write((TEMPERATURE, version), MAX_TOKENS, |tokens| {
            if stop.is_cancelled() {
                return ControlFlow::Break(());
            }
            if tokens.len() % REPEAT_CHECK_TOKENS == 0 {
                report(tokens.len() as f64 / (tokens.len() as f64 + TYPICAL_TOKENS));
                repeating = is_repeating(tokens);
            }
            match repeating {
                true => ControlFlow::Break(()),
                false => ControlFlow::Continue(()),
            }
        })?;
        check(stop)?;
        let text = writer.text(&tokens);
        document::fit_to_source(document::extract(&text)?, subject.size, subject.transparent)
    }
}
