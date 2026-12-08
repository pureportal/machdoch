use std::{collections::HashMap, path::PathBuf, time::Instant};

use super::*;
use crate::inference::{
    device,
    test_support::{backend, errors, fixture, psnr, ssim},
};

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime, MACHDOCH_STEPPE_WEIGHTS, MACHDOCH_FLUX2_VAE, MACHDOCH_STEPPE_FOLDER and MACHDOCH_STEPPE_FIXTURE"]
fn matches_the_reference_implementation() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_STEPPE_FOLDER").unwrap());
    let fixtures = PathBuf::from(std::env::var("MACHDOCH_STEPPE_FIXTURE").unwrap());
    let stop = CancellationToken::new();
    if !folder.join(STEPPE_WEIGHTS).exists() {
        prepare_steppe(
            &PathBuf::from(std::env::var("MACHDOCH_STEPPE_WEIGHTS").unwrap()),
            &folder.join(STEPPE_WEIGHTS),
            &stop,
        )
        .unwrap();
    }
    if !folder.join(VAE_WEIGHTS).exists() {
        prepare_vae(
            &PathBuf::from(std::env::var("MACHDOCH_FLUX2_VAE").unwrap()),
            &folder.join(VAE_WEIGHTS),
            &stop,
        )
        .unwrap();
    }
    let shapes: HashMap<String, Vec<usize>> =
        serde_json::from_slice(&std::fs::read(fixtures.join("shapes.json")).unwrap()).unwrap();
    let load = |name: &str| fixture(&fixtures, &shapes, name);
    let runtime = runtime::runtime_at(&root, backend()).unwrap();
    let started = Instant::now();
    let mut upscaler = Upscaler::load(&folder, runtime).unwrap();
    eprintln!("loaded in {:?}; {}", started.elapsed(), device::usage());

    let started = Instant::now();
    let latents = upscaler.vae().encode_tile(&load("image")).unwrap();
    let (maximum, mean) = errors(&latents, &load("latents"));
    eprintln!(
        "encoder: max error {maximum:.4}, mean error {mean:.5} in {:?}",
        started.elapsed()
    );
    assert!(mean < 0.02, "encoder stage");

    let started = Instant::now();
    let decoded = upscaler.vae().decode_tile(&load("latents")).unwrap();
    let expected = load("decoded");
    let (decoded_psnr, decoded_ssim) = (psnr(&decoded, &expected), ssim(&decoded, &expected));
    eprintln!(
        "decoder: PSNR {decoded_psnr:.2} dB, SSIM {decoded_ssim:.4} in {:?}",
        started.elapsed()
    );
    assert!(decoded_psnr > 35.0, "decoder stage");

    let mut normalized = load("latents");
    upscaler.vae().normalize(&mut normalized);
    let (maximum, _) = errors(&normalized, &load("normalized"));
    eprintln!("normalization: max error {maximum:.6}");
    assert!(maximum < 1e-3, "normalization stage");

    let settings = Settings {
        factor: 2,
        seed: 0,
        hff: DEFAULT_HFF,
        guidance: DEFAULT_GUIDANCE,
    };
    let started = Instant::now();
    let upscaled = upscaler
        .upscale_tile(&load("normalized"), &load("noise"), &settings)
        .unwrap();
    let steppe_time = started.elapsed();
    let expected = load("upscaled");
    let (maximum, mean) = errors(&upscaled, &expected);
    let scale =
        expected.data.iter().map(|value| value.abs()).sum::<f32>() / expected.data.len() as f32;
    eprintln!("steppe: max error {maximum:.4}, mean error {mean:.5} (mean |value| {scale:.3}) in {steppe_time:?}");
    assert!(mean < 0.05 * scale, "steppe stage");

    let started = Instant::now();
    let mut target = upscaled.clone();
    upscaler.vae().denormalize(&mut target);
    let final_image = upscaler.vae().decode(&target, &mut || {}).unwrap();
    let expected = load("final");
    let (final_psnr, final_ssim) = (psnr(&final_image, &expected), ssim(&final_image, &expected));
    eprintln!(
        "2x output: PSNR {final_psnr:.2} dB, SSIM {final_ssim:.4}; tiled decode in {:?}",
        started.elapsed()
    );
    assert!(final_psnr > 30.0, "end-to-end stage");

    let started = Instant::now();
    let four = upscaler
        .upscale_image(
            &load("image"),
            &Settings {
                factor: 4,
                ..settings
            },
            &stop,
            &mut || {},
        )
        .unwrap();
    eprintln!(
        "4x {}x{} in {:?}; {}",
        four.width,
        four.height,
        started.elapsed(),
        device::usage()
    );
}

fn channel_major(
    directory: &Path,
    shapes: &HashMap<String, Vec<usize>>,
    name: &str,
) -> Vec<Planar> {
    let bytes = std::fs::read(directory.join(format!("{name}.f32"))).unwrap();
    let data: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
        .collect();
    let (channels, frames, height, width) = (
        shapes[name][0],
        shapes[name][1],
        shapes[name][2],
        shapes[name][3],
    );
    let plane = height * width;
    (0..frames)
        .map(|frame| {
            let mut planar = Planar::new(channels, height, width);
            for channel in 0..channels {
                let start = (channel * frames + frame) * plane;
                planar.data[channel * plane..(channel + 1) * plane]
                    .copy_from_slice(&data[start..start + plane]);
            }
            planar
        })
        .collect()
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime, MACHDOCH_STEPPE_WAN_WEIGHTS, MACHDOCH_WAN_VAE, MACHDOCH_STEPPE_WAN_FOLDER and MACHDOCH_WAN_FIXTURE"]
fn wan_matches_the_reference_implementation() {
    use wan::WanUpscaler;
    use wan_graph::Layout;

    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_STEPPE_WAN_FOLDER").unwrap());
    let fixtures = PathBuf::from(std::env::var("MACHDOCH_WAN_FIXTURE").unwrap());
    let stop = CancellationToken::new();
    std::fs::create_dir_all(&folder).unwrap();
    if !folder.join(wan::STEPPE_WEIGHTS).exists() {
        prepare_steppe_wan(
            &PathBuf::from(std::env::var("MACHDOCH_STEPPE_WAN_WEIGHTS").unwrap()),
            &folder.join(wan::STEPPE_WEIGHTS),
            &stop,
        )
        .unwrap();
    }
    if !folder.join(wan::VAE_WEIGHTS).exists() {
        prepare_vae(
            &PathBuf::from(std::env::var("MACHDOCH_WAN_VAE").unwrap()),
            &folder.join(wan::VAE_WEIGHTS),
            &stop,
        )
        .unwrap();
    }
    let shapes: HashMap<String, Vec<usize>> =
        serde_json::from_slice(&std::fs::read(fixtures.join("shapes.json")).unwrap()).unwrap();
    let load = |name: &str| channel_major(&fixtures, &shapes, name);
    let runtime = runtime::runtime_at(&root, backend()).unwrap();
    let mut upscaler = WanUpscaler::load(&folder, runtime).unwrap();
    let settings = Settings {
        factor: 2,
        seed: 0,
        hff: DEFAULT_HFF,
        guidance: DEFAULT_GUIDANCE,
    };
    let normalized = load("normalized");
    for (name, spatial, temporal) in [
        ("image", true, false),
        ("spatial", true, false),
        ("temporal", false, true),
        ("both", true, true),
    ] {
        let source = match name {
            "image" => normalized[..1].to_vec(),
            _ => normalized.clone(),
        };
        let layout = Layout {
            spatial,
            temporal,
            source_frames: if name == "image" { 1 } else { 6 },
            source_side: 64,
        };
        let started = Instant::now();
        let mut upscaled = upscaler
            .upscale_tile(layout, &source, &load(&format!("noise_{name}")), &settings)
            .unwrap();
        let elapsed = started.elapsed();
        if !spatial {
            upscaled[0] = source[0].clone();
        }
        let dump: Vec<u8> = upscaled
            .iter()
            .flat_map(|frame| frame.data.iter().flat_map(|value| value.to_le_bytes()))
            .collect();
        std::fs::write(fixtures.join(format!("native_{name}.f32")), dump).unwrap();
        let expected = load(&format!("upscaled_{name}"));
        let mut worst = 0f32;
        for (frame, (actual, expected)) in upscaled.iter().zip(&expected).enumerate() {
            let (maximum, mean) = errors(actual, expected);
            let scale = expected.data.iter().map(|value| value.abs()).sum::<f32>()
                / expected.data.len() as f32;
            eprintln!("{name} frame {frame}: max error {maximum:.4}, mean error {mean:.5} (mean |value| {scale:.3})");
            worst = worst.max(mean / scale);
        }
        eprintln!("{name}: {elapsed:?}; {}", device::usage());
        assert!(worst < 0.05, "{name} stage");
    }
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime, MACHDOCH_STEPPE_WAN_FOLDER with prepared weights and MACHDOCH_WAN_FIXTURE"]
fn wan_upscales_a_video_in_space_and_time() {
    use wan::{Mode, WanUpscaler};

    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_STEPPE_WAN_FOLDER").unwrap());
    let fixtures = PathBuf::from(std::env::var("MACHDOCH_WAN_FIXTURE").unwrap());
    let stop = CancellationToken::new();
    let shapes: HashMap<String, Vec<usize>> =
        serde_json::from_slice(&std::fs::read(fixtures.join("shapes.json")).unwrap()).unwrap();
    let load = |name: &str| channel_major(&fixtures, &shapes, name);
    let runtime = runtime::runtime_at(&root, backend()).unwrap();
    let mut upscaler = WanUpscaler::load(&folder, runtime).unwrap();
    let settings = Settings {
        factor: 2,
        seed: 0,
        hff: DEFAULT_HFF,
        guidance: DEFAULT_GUIDANCE,
    };
    let video = crate::inference::tiles::Video {
        frames: load("video"),
    };
    let started = Instant::now();
    let upscaled = upscaler
        .upscale_video(
            &video,
            Mode {
                spatial: true,
                temporal: true,
            },
            &settings,
            &stop,
            &mut || {},
        )
        .unwrap();
    eprintln!(
        "video {}x{}x{} in {:?}; {}",
        upscaled.frames.len(),
        upscaled.width(),
        upscaled.height(),
        started.elapsed(),
        device::usage()
    );
    assert_eq!(upscaled.frames.len(), 17);
}
