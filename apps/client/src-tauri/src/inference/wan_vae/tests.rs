use std::{collections::HashMap, path::PathBuf, time::Instant};

use super::*;
use crate::inference::{
    runtime,
    test_support::{backend, fixture_video},
    weights::{convert_weights, Dtype, SafeTensors},
};

fn psnr(actual: &Video, expected: &Video) -> f64 {
    let mut squared = 0f64;
    let mut count = 0usize;
    for (a, b) in actual.frames.iter().zip(&expected.frames) {
        for (x, y) in a.data.iter().zip(&b.data) {
            squared += ((x.clamp(-1.0, 1.0) - y.clamp(-1.0, 1.0)) as f64 / 2.0).powi(2);
            count += 1;
        }
    }
    10.0 * (count as f64 / squared).log10()
}

fn mean_error(actual: &Video, expected: &Video) -> f32 {
    let mut total = 0f32;
    let mut count = 0usize;
    for (a, b) in actual.frames.iter().zip(&expected.frames) {
        for (x, y) in a.data.iter().zip(&b.data) {
            total += (x - y).abs();
            count += 1;
        }
    }
    total / count as f32
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime, MACHDOCH_WAN_VAE, MACHDOCH_WAN_VAE_CACHE and MACHDOCH_WAN_FIXTURE"]
fn matches_the_reference_implementation() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let cache = PathBuf::from(std::env::var("MACHDOCH_WAN_VAE_CACHE").unwrap());
    let fixtures = PathBuf::from(std::env::var("MACHDOCH_WAN_FIXTURE").unwrap());
    let stop = CancellationToken::new();
    if !cache.exists() {
        let source =
            SafeTensors::open_dir(&PathBuf::from(std::env::var("MACHDOCH_WAN_VAE").unwrap()))
                .unwrap();
        convert_weights(&source, &cache, Dtype::F32, serde_json::json!({}), &stop).unwrap();
    }
    let shapes: HashMap<String, Vec<usize>> =
        serde_json::from_slice(&std::fs::read(fixtures.join("shapes.json")).unwrap()).unwrap();
    let runtime = runtime::runtime_at(&root, backend()).unwrap();
    let mut vae = WanVae::new(runtime, &cache);

    let started = Instant::now();
    let latents = vae
        .encode(&fixture_video(&fixtures, &shapes, "video"), &stop, &mut || {})
        .unwrap();
    let expected = fixture_video(&fixtures, &shapes, "latents");
    let error = mean_error(&latents, &expected);
    eprintln!("encoder: mean error {error:.5} in {:?}", started.elapsed());
    assert!(error < 0.02, "encoder stage");

    let started = Instant::now();
    let decoded = vae.decode(&expected, &stop, &mut || {}).unwrap();
    let decoded_psnr = psnr(&decoded, &fixture_video(&fixtures, &shapes, "decoded"));
    eprintln!(
        "decoder: PSNR {decoded_psnr:.2} dB in {:?}",
        started.elapsed()
    );
    assert!(decoded_psnr > 40.0, "decoder stage");

    let mut normalized = expected.clone();
    normalize(&mut normalized);
    let error = mean_error(&normalized, &fixture_video(&fixtures, &shapes, "normalized"));
    assert!(error < 1e-5, "normalization stage");
}
