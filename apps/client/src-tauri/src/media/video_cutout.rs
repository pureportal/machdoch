use std::{
    sync::mpsc::{sync_channel, Receiver, SyncSender},
    thread::{self, ScopedJoinHandle},
};

use image::{GrayImage, RgbImage};
use ort::{session::Session, value::Tensor};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use super::{
    cancellation_watch, database, managed_models, matting,
    native_video::{self, Channels, FrameReader, FrameWriter},
    provider_images::GeneratedImageAsset,
    provider_local_diffusers, MediaResult, MediaRuntimePaths,
};

const MODEL_ID: &str = "local:ben3";
const MODEL_FILE: &str = "ben3.onnx";
const INPUT_SIZE: u32 = 1_024;
const CANDIDATES: usize = 3;
const CONTINUITY_WEIGHT: f32 = 3.0;
const QUEUED_FRAMES: usize = 2;

pub(crate) fn require() -> MediaResult<()> {
    crate::install::require(crate::ffmpeg::COMPONENT)?;
    managed_models::installed_root(MODEL_ID).map(|_| ())
}

struct DecodedFrame {
    image: RgbImage,
    input: Vec<f32>,
}

struct MattedFrame {
    image: RgbImage,
    matte: GrayImage,
}

struct Matting {
    session: Session,
    previous: Option<Vec<f32>>,
}

impl Matting {
    fn load() -> MediaResult<Self> {
        let model = managed_models::installed_file(MODEL_ID, MODEL_FILE)?;
        Ok(Self {
            session: crate::inference::runtime::current()?.session_from_file(&model)?,
            previous: None,
        })
    }

    fn matte(&mut self, input: Vec<f32>) -> MediaResult<GrayImage> {
        let side = INPUT_SIZE as usize;
        let input = Tensor::from_array(([1, 3, side, side], input.into_boxed_slice()))
            .map_err(|error| format!("Could not prepare the video frame: {error}"))?;
        let outputs = self
            .session
            .run(ort::inputs![input])
            .map_err(|error| format!("Background removal failed: {error}"))?;
        let output = |name: &str, expected: usize| {
            outputs
                .get(name)
                .and_then(|value| value.try_extract_tensor::<f32>().ok())
                .map(|(_, values)| values)
                .filter(|values| values.len() == expected)
                .ok_or_else(|| format!("Background removal returned invalid {name}"))
        };
        let candidates = output("masks", CANDIDATES * side * side)?;
        let scores = output("scores", CANDIDATES)?;
        let chosen = steadiest_candidate(candidates, scores, self.previous.as_deref())
            .ok_or("Background removal returned invalid scores")?
            .to_vec();
        let matte = GrayImage::from_raw(
            INPUT_SIZE,
            INPUT_SIZE,
            chosen
                .iter()
                .map(|value| (value.clamp(0.0, 1.0) * 255.0).round() as u8)
                .collect(),
        )
        .ok_or("Background removal returned an invalid mask")?;
        self.previous = Some(chosen);
        Ok(matte)
    }
}

fn steadiest_candidate<'a>(
    candidates: &'a [f32],
    scores: &[f32],
    previous: Option<&[f32]>,
) -> Option<&'a [f32]> {
    let rating = |candidate: &[f32], score: f32| {
        score
            - previous.map_or(0.0, |previous| {
                let change: f32 = candidate
                    .iter()
                    .zip(previous)
                    .map(|(current, previous)| (current - previous).abs())
                    .sum();
                CONTINUITY_WEIGHT * change / candidate.len() as f32
            })
    };
    candidates
        .chunks_exact(candidates.len() / scores.len())
        .zip(scores)
        .map(|(candidate, score)| (candidate, rating(candidate, *score)))
        .max_by(|(_, left), (_, right)| left.total_cmp(right))
        .map(|(candidate, _)| candidate)
}

fn cut_out(frame: &RgbImage, matte: &GrayImage, output: &mut [u8]) -> MediaResult<()> {
    let matte = matting::resize_matte(matte, frame.width(), frame.height())?;
    for ((pixel, alpha), cutout) in frame
        .pixels()
        .zip(matte.pixels())
        .zip(output.chunks_exact_mut(4))
    {
        let alpha = alpha[0];
        let color = if alpha == 0 { [0; 3] } else { pixel.0 };
        cutout[..3].copy_from_slice(&color);
        cutout[3] = alpha;
    }
    Ok(())
}

fn read_frames(
    mut reader: FrameReader,
    (width, height): (u32, u32),
    decoded: SyncSender<DecodedFrame>,
) -> MediaResult<()> {
    loop {
        let mut image = RgbImage::new(width, height);
        if !reader.read(&mut image)? {
            return reader.finish();
        }
        let input = matting::model_input(&image, INPUT_SIZE, [0.0; 3], [1.0; 3])?;
        if decoded.send(DecodedFrame { image, input }).is_err() {
            return Ok(());
        }
    }
}

fn matte_frames(
    mut matting: Matting,
    decoded: Receiver<DecodedFrame>,
    matted: SyncSender<MattedFrame>,
    mut advance: impl FnMut(usize) -> MediaResult<()>,
) -> MediaResult<usize> {
    let mut frames = 0;
    for DecodedFrame { image, input } in decoded {
        let matte = matting.matte(input)?;
        if matted.send(MattedFrame { image, matte }).is_err() {
            break;
        }
        frames += 1;
        advance(frames)?;
    }
    Ok(frames)
}

fn write_frames(mut writer: FrameWriter, matted: Receiver<MattedFrame>) -> MediaResult<()> {
    let mut cutout = Vec::new();
    let written = matted
        .into_iter()
        .try_for_each(|MattedFrame { image, matte }| {
            cutout.resize(4 * image.len() / 3, 0);
            cut_out(&image, &matte, &mut cutout)?;
            writer.write(&cutout)
        });
    writer.finish()?;
    written
}

fn joined(stage: ScopedJoinHandle<MediaResult<()>>) -> MediaResult<()> {
    stage
        .join()
        .map_err(|_| "Background removal stopped unexpectedly. Try again.".to_string())?
}

pub(crate) fn remove_background(
    paths: &MediaRuntimePaths,
    run_id: &str,
    source_asset_id: &str,
) -> MediaResult<(Value, GeneratedImageAsset)> {
    let staging = provider_local_diffusers::create_staging_directory(paths)?;
    let input = provider_local_diffusers::stage_media(
        paths,
        &staging.0,
        source_asset_id,
        "video",
        "input.webm",
    )?;
    let info = native_video::probe(&input)?;
    let output = staging.0.join("output");
    std::fs::create_dir_all(&output).map_err(|error| error.to_string())?;
    let stop = CancellationToken::new();
    let _cancellation_watch = cancellation_watch::start(paths, run_id, &stop);
    let _gpu = crate::inference::claim_gpu();
    let matting = Matting::load()?;
    let reader = FrameReader::open(&input)?;
    let writer = FrameWriter::create(
        info.width,
        info.height,
        Channels::Rgba,
        info.frame_rate,
        info.has_audio.then_some(input.as_path()),
        &output.join("output.webm"),
    )?;
    let encoded_height = writer.encoded_height();
    let mut reported = 0;
    let advance = |frames: usize| {
        if stop.is_cancelled() {
            return Err("Workflow canceled".to_string());
        }
        let percent = 100 * frames / info.frames.max(frames);
        if percent > reported {
            reported = percent;
            database::workflow::progress(
                paths,
                run_id,
                "Removing background",
                percent as f64 / 100.0,
            )?;
        }
        Ok(())
    };
    let size = (info.width as u32, info.height as u32);
    let (decoded, incoming) = sync_channel(QUEUED_FRAMES);
    let (matted, outgoing) = sync_channel(QUEUED_FRAMES);
    let frames = thread::scope(|scope| {
        let reading = scope.spawn(move || read_frames(reader, size, decoded));
        let writing = scope.spawn(move || write_frames(writer, outgoing));
        let frames = matte_frames(matting, incoming, matted, advance);
        joined(reading)?;
        joined(writing)?;
        frames
    })?;
    if frames == 0 {
        return Err("The video has no frames".to_string());
    }
    let mut result = native_video::describe_output(
        (info.width, encoded_height),
        frames,
        info.frame_rate,
        info.has_audio,
    );
    result["output"]["hasAlpha"] = true.into();
    provider_local_diffusers::publish_video_output(paths, &staging.0, result, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    const OBJECT_ONLY: [f32; 4] = [1.0, 1.0, 0.0, 0.0];
    const WITH_TABLE: [f32; 4] = [1.0, 1.0, 1.0, 1.0];

    #[test]
    fn a_slightly_better_score_does_not_change_the_cut_out_mid_clip() {
        let candidates = [WITH_TABLE, OBJECT_ONLY].concat();
        let scores = [0.92, 0.90];
        assert_eq!(
            steadiest_candidate(&candidates, &scores, None),
            Some(WITH_TABLE.as_slice())
        );
        assert_eq!(
            steadiest_candidate(&candidates, &scores, Some(&OBJECT_ONLY)),
            Some(OBJECT_ONLY.as_slice())
        );
    }

    #[test]
    fn removed_pixels_keep_no_trace_of_the_background() {
        let frame = RgbImage::from_raw(3, 1, vec![9, 8, 7, 6, 5, 4, 3, 2, 1]).unwrap();
        let matte = GrayImage::from_raw(3, 1, vec![0, 128, 255]).unwrap();
        let mut output = [255; 12];
        cut_out(&frame, &matte, &mut output).unwrap();
        assert_eq!(output, [0, 0, 0, 0, 6, 5, 4, 128, 3, 2, 1, 255]);
    }

    #[test]
    #[ignore = "needs the installed BEN3 component; set MACHDOCH_COMPONENTS_DIR and MACHDOCH_TEST_VIDEO"]
    fn a_real_video_keeps_its_sound_and_loses_its_background() {
        crate::install::use_installed_components(&["model-ben3"]);
        let root =
            std::env::temp_dir().join(format!("machdoch-video-cutout-{}", std::process::id()));
        let paths = MediaRuntimePaths {
            _storage_lease: None,
            database: root.join("media.sqlite3"),
            blobs: root.join("blobs"),
        };
        std::fs::create_dir_all(&paths.blobs).unwrap();
        database::ensure_initialized(&paths).unwrap();
        let video = std::env::var("MACHDOCH_TEST_VIDEO").unwrap();
        let original = native_video::probe(std::path::Path::new(&video)).unwrap();
        let source = super::super::ingest::import_video(&paths, &video)
            .unwrap()
            .asset;

        let started = std::time::Instant::now();
        let (_, asset) = remove_background(&paths, &source.run_id, &source.id).unwrap();
        let file = paths.blobs.join(&asset.relative_path);
        println!(
            "{} frames in {:.1}s: {}",
            original.frames,
            started.elapsed().as_secs_f64(),
            file.display()
        );

        let result = native_video::probe(&file).unwrap();
        assert!(result.has_alpha);
        assert_eq!(result.has_audio, original.has_audio);
        assert_eq!(result.frame_rate, original.frame_rate);
        assert_eq!(result.frames, original.frames);
    }
}
