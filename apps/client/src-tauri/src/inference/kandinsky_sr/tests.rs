use std::{collections::HashMap, path::PathBuf, time::Instant};

use super::*;
use crate::inference::{
    device,
    test_support::{backend, errors, fixture, psnr, ssim},
};

#[test]
fn bicubic_resizing_keeps_a_constant_image() {
    let mut image = Planar::new(3, 5, 7);
    image.data.iter_mut().for_each(|value| *value = 0.25);
    let resized = resize_bicubic(&image, 16);
    assert!(resized.data.iter().all(|value| (value - 0.25).abs() < 1e-5));
}

#[test]
fn tile_positions_cover_the_image() {
    assert_eq!(positions(480, 512, 384), vec![0]);
    assert_eq!(positions(640, 512, 384), vec![0, 128]);
    assert_eq!(positions(1400, 512, 384), vec![0, 384, 768, 888]);
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime, MACHDOCH_KANDINSKY_SR_SOURCE, MACHDOCH_KANDINSKY_SR_FOLDER and MACHDOCH_KANDINSKY_SR_FIXTURE"]
fn matches_the_reference_implementation() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_KANDINSKY_SR_FOLDER").unwrap());
    let fixtures = PathBuf::from(std::env::var("MACHDOCH_KANDINSKY_SR_FIXTURE").unwrap());
    let stop = CancellationToken::new();
    let source = PathBuf::from(std::env::var("MACHDOCH_KANDINSKY_SR_SOURCE").unwrap());
    std::fs::create_dir_all(&folder).unwrap();
    if !folder.join(TRANSFORMER_WEIGHTS).exists() {
        prepare_transformer(
            &source.join("transformer"),
            &folder.join(TRANSFORMER_WEIGHTS),
            &stop,
        )
        .unwrap();
    }
    if !folder.join(VAE_WEIGHTS).exists() {
        prepare_vae(&source.join("vae"), &folder.join(VAE_WEIGHTS), &stop).unwrap();
    }
    let shapes: HashMap<String, Vec<usize>> =
        serde_json::from_slice(&std::fs::read(fixtures.join("shapes.json")).unwrap()).unwrap();
    let load = |name: &str| fixture(&fixtures, &shapes, name);
    let runtime = runtime::runtime_at(&root, backend()).unwrap();
    let upscaler = Upscaler::open(&folder, runtime).unwrap();

    let input = resize_bicubic(&load("a_source"), 1024);
    let (maximum, mean) = errors(&input, &load("a_input"));
    eprintln!("bicubic: max {maximum:.5}, mean {mean:.6}");
    assert!(maximum < 1e-3, "bicubic stage");

    let started = Instant::now();
    let latents = upscaler
        .encode(&[load("a_input")], &stop)
        .unwrap()
        .remove(0);
    let (maximum, mean) = errors(&latents, &load("a_latents"));
    eprintln!(
        "encoder: max {maximum:.4}, mean {mean:.5} in {:?}",
        started.elapsed()
    );
    assert!(mean < 0.01, "encoder stage");

    let started = Instant::now();
    let corrected = upscaler
        .correct(&[load("a_latents")], 0.244, &stop, &mut || {})
        .unwrap()
        .remove(0);
    let (maximum, mean) = errors(&corrected, &load("a_corrected"));
    eprintln!(
        "transformer: max {maximum:.4}, mean {mean:.5} in {:?}; {}",
        started.elapsed(),
        device::usage()
    );
    assert!(mean < 0.01, "transformer stage");

    let started = Instant::now();
    let decoded = upscaler
        .decode(&[load("a_corrected")], &stop)
        .unwrap()
        .remove(0);
    let expected = load("a_decoded");
    let (decoded_psnr, decoded_ssim) = (psnr(&decoded, &expected), ssim(&decoded, &expected));
    eprintln!(
        "decoder: PSNR {decoded_psnr:.2} dB, SSIM {decoded_ssim:.4} in {:?}",
        started.elapsed()
    );
    assert!(decoded_psnr > 40.0, "decoder stage");

    for (name, settings) in [
        (
            "a",
            Settings {
                factor: 4,
                creativity: DEFAULT_CREATIVITY,
            },
        ),
        (
            "b",
            Settings {
                factor: 2,
                creativity: DEFAULT_CREATIVITY,
            },
        ),
    ] {
        let started = Instant::now();
        let output = upscaler
            .upscale(
                &load(&format!("{name}_source")),
                settings,
                &stop,
                &mut || {},
            )
            .unwrap();
        let expected = load(&format!("{name}_final"));
        assert_eq!(
            (output.height, output.width),
            (expected.height, expected.width)
        );
        let (final_psnr, final_ssim) = (psnr(&output, &expected), ssim(&output, &expected));
        eprintln!(
            "{name} end to end: PSNR {final_psnr:.2} dB, SSIM {final_ssim:.4} in {:?}; {}",
            started.elapsed(),
            device::usage()
        );
        assert!(final_psnr > 35.0, "end-to-end stage");
    }
}
