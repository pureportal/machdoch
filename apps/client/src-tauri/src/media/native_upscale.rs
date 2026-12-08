use std::{sync::mpsc, time::Duration};

use image::{imageops::FilterType, DynamicImage, GenericImageView, RgbaImage};
use serde_json::{Map, Value};
use tokio_util::sync::CancellationToken;

use crate::inference::{
    kandinsky_sr,
    kandinsky_vsr::{self, Factor},
    steppe::{
        self,
        wan::{self, Mode},
    },
    tiles::{Planar, Video},
    wan_vae::TEMPORAL_SCALE,
};

use super::{
    database, native_video, provider_images::GeneratedImageAsset, provider_local_diffusers,
    MediaResult, MediaRuntimePaths,
};

const STEPPE_MODEL_ID: &str = "upscale-steppe";
const STEPPE_WAN_MODEL_ID: &str = "upscale-steppe-wan";
const KANDINSKY_MODEL_ID: &str = "upscale-kandinsky-sr";
const KANDINSKY_VIDEO_MODEL_ID: &str = "upscale-kandinsky-vsr";
const STEPPE_MODEL_PATH: &str = "steppe:flux2";
const STEPPE_WAN_MODEL_PATH: &str = "steppe:wan";
const KANDINSKY_MODEL_PATH: &str = "kandinsky:image-sr";
const KANDINSKY_VIDEO_MODEL_PATH: &str = "kandinsky:video-sr";
const VIDEO_ONLY: &str = "Kandinsky VSR upscales videos.";
const CANCELLATION_POLL: Duration = Duration::from_millis(500);

fn watch_cancellation(
    paths: &MediaRuntimePaths,
    run_id: &str,
    stop: &CancellationToken,
) -> mpsc::Sender<()> {
    let (finished, done) = mpsc::channel::<()>();
    let (paths, run_id, stop) = (paths.clone(), run_id.to_string(), stop.clone());
    std::thread::spawn(move || {
        while let Err(mpsc::RecvTimeoutError::Timeout) = done.recv_timeout(CANCELLATION_POLL) {
            match database::is_cancellation_requested(&paths, &run_id) {
                Ok(true) => return stop.cancel(),
                Ok(false) => {}
                Err(error) => eprintln!("Upscaling could not read run {run_id}: {error}"),
            }
        }
    });
    finished
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Variant {
    Flux2,
    Wan,
    Kandinsky,
    KandinskyVideo,
}

fn variant(config: &Map<String, Value>) -> Option<Variant> {
    match config.get("modelPath").and_then(Value::as_str) {
        Some(STEPPE_MODEL_PATH) => Some(Variant::Flux2),
        Some(STEPPE_WAN_MODEL_PATH) => Some(Variant::Wan),
        Some(KANDINSKY_MODEL_PATH) => Some(Variant::Kandinsky),
        Some(KANDINSKY_VIDEO_MODEL_PATH) => Some(Variant::KandinskyVideo),
        _ => None,
    }
}

pub(crate) fn is_native(config: &Map<String, Value>) -> bool {
    variant(config).is_some()
}

pub(crate) fn is_native_model(kind: &str) -> bool {
    [
        STEPPE_MODEL_ID,
        STEPPE_WAN_MODEL_ID,
        KANDINSKY_MODEL_ID,
        KANDINSKY_VIDEO_MODEL_ID,
    ]
    .contains(&kind)
}

pub(crate) fn require(config: &Map<String, Value>) -> MediaResult<()> {
    match variant(config).ok_or("Choose an upscaler model")? {
        Variant::Flux2 => crate::inference::require_model(steppe::COMPONENT)?,
        Variant::Kandinsky => crate::inference::require_model(kandinsky_sr::COMPONENT)?,
        Variant::Wan => {
            crate::install::require(native_video::FFMPEG_COMPONENT)?;
            crate::inference::require_model(wan::COMPONENT)?
        }
        Variant::KandinskyVideo => {
            crate::install::require(native_video::FFMPEG_COMPONENT)?;
            crate::inference::require_model(kandinsky_vsr::COMPONENT)?
        }
    };
    Ok(())
}

pub(crate) async fn install(kind: &str) -> MediaResult<String> {
    let (component, path) = match kind {
        STEPPE_WAN_MODEL_ID => (wan::COMPONENT, STEPPE_WAN_MODEL_PATH),
        KANDINSKY_MODEL_ID => (kandinsky_sr::COMPONENT, KANDINSKY_MODEL_PATH),
        KANDINSKY_VIDEO_MODEL_ID => (kandinsky_vsr::COMPONENT, KANDINSKY_VIDEO_MODEL_PATH),
        _ => (steppe::COMPONENT, STEPPE_MODEL_PATH),
    };
    crate::install::install_and_wait(component).await?;
    Ok(path.to_string())
}

fn scale(config: &Map<String, Value>) -> Option<f64> {
    match config.get("sizeMode").and_then(Value::as_str) {
        Some("scale") | None => Some(config.get("scale").and_then(Value::as_f64).unwrap_or(2.0)),
        _ => None,
    }
}

fn factor(config: &Map<String, Value>, variant: Variant) -> MediaResult<u32> {
    match (scale(config), variant) {
        (_, Variant::KandinskyVideo) => Err(VIDEO_ONLY.to_string()),
        (Some(value), Variant::Kandinsky) if value == 1.0 => Ok(1),
        (Some(value), _) if value == 2.0 => Ok(2),
        (Some(value), _) if value == 4.0 => Ok(4),
        (_, Variant::Kandinsky) => {
            Err("Kandinsky ImageSR upscales by exactly 1×, 2× or 4×.".to_string())
        }
        _ => Err("Steppe upscales by exactly 2× or 4×.".to_string()),
    }
}

fn settings(factor: u32, seed: u64) -> steppe::Settings {
    steppe::Settings {
        factor,
        seed,
        hff: steppe::DEFAULT_HFF,
        guidance: steppe::DEFAULT_GUIDANCE,
    }
}

fn to_planar(rgba: &RgbaImage) -> Planar {
    let (width, height) = rgba.dimensions();
    let mut planar = Planar::new(3, height as usize, width as usize);
    let plane = (width * height) as usize;
    for (index, pixel) in rgba.pixels().enumerate() {
        for channel in 0..3 {
            planar.data[channel * plane + index] = pixel[channel] as f32 / 127.5 - 1.0;
        }
    }
    planar
}

pub(crate) fn upscale(
    paths: &MediaRuntimePaths,
    run_id: &str,
    source: DynamicImage,
    config: &Map<String, Value>,
    seed: u64,
) -> MediaResult<DynamicImage> {
    let variant = variant(config).ok_or("Choose an upscaler model")?;
    let factor = factor(config, variant)?;
    let (width, height) = source.dimensions();
    let rgba = source.to_rgba8();
    let planar = to_planar(&rgba);
    let settings = settings(factor, seed);
    let stop = CancellationToken::new();
    let _cancellation_watch = watch_cancellation(paths, run_id, &stop);
    let _gpu = crate::inference::claim_gpu();
    let upscaled = match variant {
        Variant::Kandinsky => kandinsky_sr::upscale(
            &planar,
            kandinsky_sr::Settings {
                factor,
                creativity: config
                    .get("creativity")
                    .and_then(Value::as_u64)
                    .map_or(kandinsky_sr::DEFAULT_CREATIVITY, |value| value as usize),
            },
            &stop,
            &mut || {},
        )?,
        Variant::Flux2 => steppe::upscale(&planar, &settings, &stop, &mut || {})?,
        Variant::KandinskyVideo => return Err(VIDEO_ONLY.to_string()),
        Variant::Wan => wan::with_upscaler(|upscaler| {
            let video = Video {
                frames: vec![planar],
            };
            let mode = Mode {
                spatial: true,
                temporal: false,
            };
            let mut result = upscaler.upscale_video(&video, mode, &settings, &stop, &mut || {})?;
            result
                .frames
                .pop()
                .ok_or_else(|| "Upscaling produced no image".to_string())
        })?,
    };
    let (output_width, output_height) = (width * factor, height * factor);
    let alpha = source
        .color()
        .has_alpha()
        .then(|| image::imageops::resize(&rgba, output_width, output_height, FilterType::Lanczos3));
    let output_plane = (output_width * output_height) as usize;
    let mut output = RgbaImage::new(output_width, output_height);
    for (index, pixel) in output.pixels_mut().enumerate() {
        for channel in 0..3 {
            pixel[channel] = ((upscaled.data[channel * output_plane + index] + 1.0) * 127.5)
                .round()
                .clamp(0.0, 255.0) as u8;
        }
        pixel[3] = alpha
            .as_ref()
            .map_or(255, |alpha| alpha.as_raw()[index * 4 + 3]);
    }
    Ok(DynamicImage::ImageRgba8(output))
}

enum VideoPlan {
    Wan(Mode),
    Kandinsky(Factor),
}

fn video_plan(config: &Map<String, Value>) -> MediaResult<VideoPlan> {
    match variant(config) {
        Some(Variant::Wan) => Ok(VideoPlan::Wan(wan_mode(config)?)),
        Some(Variant::KandinskyVideo) => {
            let value = scale(config).ok_or("Kandinsky VSR upscales by a scale factor.")?;
            Ok(VideoPlan::Kandinsky(Factor::parse(value)?))
        }
        _ => Err("Choose Steppe Wan or Kandinsky VSR to upscale videos natively.".to_string()),
    }
}

fn wan_mode(config: &Map<String, Value>) -> MediaResult<Mode> {
    let temporal = config.get("frameRate").and_then(Value::as_f64) == Some(2.0);
    let spatial = match scale(config) {
        Some(value) if value == 2.0 => true,
        Some(value) if value == 1.0 && temporal => false,
        _ => return Err("Steppe Wan upscales videos by exactly 2×.".to_string()),
    };
    Ok(Mode { spatial, temporal })
}

pub(crate) fn upscale_video(
    paths: &MediaRuntimePaths,
    run_id: &str,
    source_asset_id: &str,
    config: &Map<String, Value>,
    seed: u64,
) -> MediaResult<(Value, GeneratedImageAsset)> {
    let plan = video_plan(config)?;
    let staging = provider_local_diffusers::create_staging_directory(paths)?;
    let input = provider_local_diffusers::stage_media(
        paths,
        &staging.0,
        source_asset_id,
        "video",
        "input.webm",
    )?;
    let info = native_video::probe(&input)?;
    let mut frames = native_video::read_frames(&input, &info)?;
    let count = frames.len();
    let padded = (count - 1).div_ceil(TEMPORAL_SCALE) * TEMPORAL_SCALE + 1;
    let last = frames[count - 1].clone();
    frames.resize(padded, last);
    let video = Video { frames };
    let stop = CancellationToken::new();
    let cancellation_watch = watch_cancellation(paths, run_id, &stop);
    let gpu = crate::inference::claim_gpu();
    let mut report = |fraction| {
        if let Err(error) = database::workflow::progress(paths, run_id, "Upscaling", fraction) {
            eprintln!("Upscaling could not record progress for run {run_id}: {error}");
        }
    };
    let (upscaled, temporal) = match plan {
        VideoPlan::Wan(mode) => (
            wan::with_upscaler(|upscaler| {
                upscaler.upscale_video(&video, mode, &settings(2, seed), &stop, &mut || {})
            })?,
            mode.temporal,
        ),
        VideoPlan::Kandinsky(factor) => (
            kandinsky_vsr::upscale(&video, factor, seed, &stop, &mut report)?,
            false,
        ),
    };
    drop(gpu);
    drop(cancellation_watch);
    let kept = if temporal { 2 * count - 1 } else { count };
    let frames = &upscaled.frames[..kept];
    let frame_rate = match temporal {
        true => (2 * info.frame_rate.0, info.frame_rate.1),
        false => info.frame_rate,
    };
    let output = staging.0.join("output");
    std::fs::create_dir_all(&output).map_err(|error| error.to_string())?;
    let (width, height) = native_video::write_video(
        frames,
        frame_rate,
        info.has_audio.then_some(input.as_path()),
        &output.join("output.webm"),
    )?;
    let fps = frame_rate.0 as f64 / frame_rate.1 as f64;
    let result = serde_json::json!({
        "schemaVersion": 1,
        "output": {
            "fileName": "output.webm",
            "width": width,
            "height": height,
            "numFrames": kept,
            "fps": fps,
            "durationSeconds": kept as f64 / fps,
            "hasAudio": info.has_audio,
        },
    });
    provider_local_diffusers::publish_video_output(paths, &staging.0, result, false)
}
