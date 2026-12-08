use std::{collections::HashMap, path::PathBuf, time::Instant};

use super::*;
use crate::inference::test_support::{backend, errors, fixture_video, psnr, ssim};

fn raw(directory: &Path, name: &str) -> Vec<f32> {
    std::fs::read(directory.join(format!("{name}.f32")))
        .unwrap()
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
        .collect()
}

fn joined(frames: &[Planar]) -> Planar {
    Planar {
        channels: frames[0].channels,
        height: frames[0].height * frames.len(),
        width: frames[0].width,
        data: frames.iter().flat_map(|frame| frame.data.iter().copied()).collect(),
    }
}

fn report(stage: &str, actual: &[Planar], expected: &[Planar], started: Instant) -> (f32, f32) {
    let frames: Vec<String> = actual
        .iter()
        .zip(expected)
        .map(|(actual, expected)| format!("{:.4}", errors(actual, expected).0))
        .collect();
    eprintln!("{stage}: per-frame max error [{}]", frames.join(", "));
    let (maximum, mean) = errors(&joined(actual), &joined(expected));
    eprintln!(
        "{stage}: max error {maximum:.5}, mean error {mean:.6} in {:?}",
        started.elapsed()
    );
    (maximum, mean)
}

fn prepare(source: &Path, cache: &Path, stop: &CancellationToken) {
    std::fs::create_dir_all(cache).unwrap();
    let transformer = cache.join(TRANSFORMER_WEIGHTS);
    if !transformer.exists() {
        prepare_transformer(&source.join("transformer"), &transformer, stop).unwrap();
    }
    let vae = cache.join(VAE_WEIGHTS);
    if !vae.exists() {
        prepare_vae(&source.join("vae"), &vae, stop).unwrap();
    }
    let upscaler = cache.join(upscaler_weights(Scale::Two));
    if !upscaler.exists() {
        prepare_upscaler(&source.join("latent_upscaler"), &upscaler, 2, stop).unwrap();
    }
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime, MACHDOCH_KANDINSKY_VSR, MACHDOCH_KANDINSKY_VSR_CACHE and MACHDOCH_KANDINSKY_VSR_FIXTURE"]
fn matches_the_reference_implementation() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let source = PathBuf::from(std::env::var("MACHDOCH_KANDINSKY_VSR").unwrap());
    let cache = PathBuf::from(std::env::var("MACHDOCH_KANDINSKY_VSR_CACHE").unwrap());
    let fixtures = PathBuf::from(std::env::var("MACHDOCH_KANDINSKY_VSR_FIXTURE").unwrap());
    let stop = CancellationToken::new();
    prepare(&source, &cache, &stop);
    let cases: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixtures.join("cases.json")).unwrap()).unwrap();
    let shapes: HashMap<String, Vec<usize>> =
        serde_json::from_value(cases["shapes"].clone()).unwrap();
    let upscaler = Upscaler::open(&cache, runtime::runtime_at(&root, backend()).unwrap()).unwrap();

    let started = Instant::now();
    let input = fixture_video(&fixtures, &shapes, "square_input");
    let latents = upscaler.encode(&input, &stop).unwrap();
    let expected_latents = fixture_video(&fixtures, &shapes, "square_latents").frames;
    let (_, mean) = report("encoder", &latents, &expected_latents, started);
    assert!(mean < 0.02, "encoder stage");

    let started = Instant::now();
    let side = (expected_latents[0].height, expected_latents[0].width);
    let lq = upscaler
        .upscale_latents(&expected_latents, Scale::Two, &[Tile { top: 0, left: 0 }], side, &stop)
        .unwrap()
        .remove(0);
    let expected_lq = fixture_video(&fixtures, &shapes, "square_lq").frames;
    let (_, mean) = report("latent upscaler", &lq, &expected_lq, started);
    assert!(mean < 0.01, "latent upscaler stage");

    let started = Instant::now();
    let (height, width) = (expected_lq[0].height, expected_lq[0].width);
    let noise = raw(&fixtures, "square_noise");
    let denoised = upscaler
        .denoise(&[expected_lq], &mut |_| noise.clone(), &stop, &mut || {})
        .unwrap()
        .remove(0);
    let expected_state = from_tokens(&raw(&fixtures, "square_state1"), LATENT_CHANNELS, height, width);
    let (_, mean) = report("transformer", &denoised, &expected_state, started);
    assert!(mean < 0.05, "transformer stage");

    let started = Instant::now();
    let mut decoded = Vec::new();
    upscaler
        .decode(&[expected_state], &stop, |_, frames| decoded = frames)
        .unwrap();
    let expected_video = fixture_video(&fixtures, &shapes, "square_decoded").frames;
    let (actual, expected) = (joined(&decoded), joined(&expected_video));
    eprintln!(
        "decoder: PSNR {:.2} dB, SSIM {:.4} in {:?}",
        psnr(&actual, &expected),
        ssim(&actual, &expected),
        started.elapsed()
    );
    assert!(psnr(&actual, &expected) > 40.0, "decoder stage");
}

#[test]
fn token_layout_round_trips() {
    let frames: Vec<Planar> = (0..2)
        .map(|frame| Planar {
            channels: 3,
            height: 2,
            width: 4,
            data: (0..24).map(|value| (frame * 100 + value) as f32).collect(),
        })
        .collect();
    let tokens = to_tokens(&frames);
    assert_eq!(&tokens[..3], &[0.0, 8.0, 16.0]);
    let restored = from_tokens(&tokens, 3, 2, 4);
    assert_eq!(restored[1].data, frames[1].data);
}

#[test]
fn bilinear_resize_matches_half_pixel_centers() {
    let frame = Planar {
        channels: 1,
        height: 1,
        width: 2,
        data: vec![0.0, 1.0],
    };
    let resized = resize_bilinear(&frame, 1, 4);
    assert_eq!(resized.data, vec![0.0, 0.25, 0.75, 1.0]);
}

#[test]
fn factors_choose_the_trained_path() {
    assert_eq!(Factor::parse(2.25).unwrap().scale(), Scale::Two);
    assert_eq!(Factor::parse(4.0).unwrap().scale(), Scale::Four);
    assert!(Factor::parse(3.0).is_err());
    assert_eq!(tile_size(720, 1280), (512, 768));
    assert_eq!(tile_size(1080, 1080), (512, 512));
}

fn synthetic_video() -> Video {
    let frames = (0..17)
        .map(|index| {
            let mut frame = Planar::new(3, 400, 640);
            for (position, value) in frame.data.iter_mut().enumerate() {
                *value = ((position + index * 7) % 640) as f32 / 320.0 - 1.0;
            }
            frame
        })
        .collect();
    Video { frames }
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime and MACHDOCH_KANDINSKY_VSR_FOLDER with prepared weights"]
fn measures_upscale_speed() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_KANDINSKY_VSR_FOLDER").unwrap());
    let video = synthetic_video();
    let started = Instant::now();
    let upscaler = Upscaler::open(&folder, runtime::runtime_at(&root, backend()).unwrap()).unwrap();
    eprintln!(
        "opened in {:?}; {}",
        started.elapsed(),
        crate::inference::device::usage()
    );
    let started = Instant::now();
    let mut fractions = Vec::new();
    let output = upscaler
        .upscale(
            &video,
            Factor::parse(2.25).unwrap(),
            0,
            &CancellationToken::new(),
            &mut |fraction| fractions.push(fraction),
        )
        .unwrap();
    eprintln!(
        "upscaled {} frames to {}x{} in {:?}; {} progress reports ending at {:?}; {}",
        output.frames.len(),
        output.frames[0].width,
        output.frames[0].height,
        started.elapsed(),
        fractions.len(),
        fractions.last(),
        crate::inference::device::usage()
    );
    assert!(fractions.windows(2).all(|pair| pair[0] <= pair[1]));
    assert!(fractions
        .last()
        .is_some_and(|last| (last - 1.0).abs() < 1e-9));
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime and MACHDOCH_KANDINSKY_VSR_FOLDER with prepared weights"]
fn stops_soon_after_cancellation() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_KANDINSKY_VSR_FOLDER").unwrap());
    let runtime = runtime::runtime_at(&root, backend()).unwrap();
    let video = synthetic_video();
    for delay in [3, 20, 60] {
        let stop = CancellationToken::new();
        let canceller = stop.clone();
        let requested = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(delay));
            canceller.cancel();
            Instant::now()
        });
        let result = Upscaler::open(&folder, runtime).unwrap().upscale(
            &video,
            Factor::parse(2.25).unwrap(),
            0,
            &stop,
            &mut |_| {},
        );
        let returned = Instant::now();
        let latency = returned.duration_since(requested.join().unwrap());
        eprintln!("cancelled after {delay} s; stopped {latency:?} later");
        assert!(result.is_err(), "upscaling finished despite cancellation");
        assert!(latency.as_secs() < 15, "stopping took {latency:?}");
    }
}
