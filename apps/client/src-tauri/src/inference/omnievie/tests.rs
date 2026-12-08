use std::{path::PathBuf, time::Instant};

use serde::Deserialize;
use tokio_util::sync::CancellationToken;

use super::*;
use crate::inference::{device, test_support::backend};

#[derive(Deserialize)]
struct TextCase {
    text: String,
    ids: Vec<u32>,
}

#[derive(Deserialize)]
struct ImageCase {
    ids: Vec<u32>,
    grid: [usize; 3],
}

#[derive(Deserialize)]
struct Cases {
    document: TextCase,
    query: TextCase,
    image: ImageCase,
    search: Vec<(String, f32)>,
}

#[derive(Deserialize)]
struct Fixture {
    cases: Cases,
}

fn load(directory: &Path, name: &str) -> Vec<f32> {
    std::fs::read(directory.join(format!("{name}.f32")))
        .unwrap()
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
        .collect()
}

fn cosine(a: &[f32], b: &[f32]) -> f32 {
    let dot: f32 = a.iter().zip(b).map(|(x, y)| x * y).sum();
    let norm = |values: &[f32]| values.iter().map(|value| value * value).sum::<f32>().sqrt().max(1e-12);
    dot / (norm(a) * norm(b))
}

fn compare(stage: &str, actual: &[Vec<f32>], expected: &[f32], width: usize) -> (f32, f32) {
    let expected = rows(expected, width);
    assert_eq!(actual.len(), expected.len(), "{stage} rows");
    let cosines: Vec<f32> = actual.iter().zip(&expected).map(|(a, b)| cosine(a, b)).collect();
    let minimum = cosines.iter().copied().fold(f32::INFINITY, f32::min);
    let mean = cosines.iter().sum::<f32>() / cosines.len() as f32;
    let error = actual
        .iter()
        .flatten()
        .zip(expected.iter().flatten())
        .map(|(a, b)| (a - b).abs())
        .fold(0f32, f32::max);
    eprintln!("{stage}: minimum cosine {minimum:.5}, mean cosine {mean:.5}, maximum error {error:.5}");
    (minimum, mean)
}

fn set_match(actual: &[Vec<f32>], expected: &[f32]) -> f32 {
    let expected = rows(expected, VECTOR_WIDTH);
    expected
        .iter()
        .map(|reference| {
            actual
                .iter()
                .map(|candidate| cosine(candidate, reference))
                .fold(f32::NEG_INFINITY, f32::max)
        })
        .sum::<f32>()
        / expected.len() as f32
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime, MACHDOCH_OMNIEVIE_FOLDER, MACHDOCH_OMNIEVIE_FIXTURE and MACHDOCH_OMNIEVIE_IMAGE"]
fn matches_the_reference_implementation() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_OMNIEVIE_FOLDER").unwrap());
    let fixtures = PathBuf::from(std::env::var("MACHDOCH_OMNIEVIE_FIXTURE").unwrap());
    let fixture: Fixture = serde_json::from_slice(&std::fs::read(fixtures.join("cases.json")).unwrap()).unwrap();
    let cases = fixture.cases;
    let mut failures = Vec::new();
    let mut check = |passed: bool, stage: &str| {
        if !passed {
            failures.push(stage.to_string());
        }
    };
    if !folder.join(WEIGHTS_FILE).exists() {
        let started = Instant::now();
        prepare(&folder, &folder.join(WEIGHTS_FILE), &CancellationToken::new()).unwrap();
        eprintln!("converted in {:?}", started.elapsed());
    }
    let runtime = runtime::runtime_at(&root, backend()).unwrap();
    let started = Instant::now();
    let mut encoder = Encoder::load(&folder, runtime).unwrap();
    eprintln!("loaded in {:?}; {}", started.elapsed(), device::usage());

    for (name, case) in [("document", &cases.document), ("query", &cases.query)] {
        let started = Instant::now();
        let (ids, vectors) = encoder.text_tokens(&case.text).unwrap();
        eprintln!("{name}: {} tokens in {:?}", ids.len(), started.elapsed());
        assert_eq!(ids, case.ids, "{name} tokenizer stage");
        let (minimum, _) = compare(name, &vectors, &load(&fixtures, &format!("{name}_vectors")), VECTOR_WIDTH);
        check(minimum > 0.98, name);
    }

    let image = image::open(std::env::var("MACHDOCH_OMNIEVIE_IMAGE").unwrap()).unwrap().to_rgb8();
    let mut input = image_input::prepare(&image, &encoder.config, MAX_IMAGE_TOKENS).unwrap();
    assert_eq!(input.grid, cases.image.grid, "image grid");
    let reference_pixels = load(&fixtures, "image_pixels");
    let pixel_error = input
        .pixels
        .iter()
        .zip(&reference_pixels)
        .map(|(a, b)| (a - b).abs())
        .fold(0f32, f32::max);
    let pixel_mean = input
        .pixels
        .iter()
        .zip(&reference_pixels)
        .map(|(a, b)| (a - b).abs())
        .sum::<f32>()
        / reference_pixels.len() as f32;
    eprintln!("pixels: maximum error {pixel_error:.4}, mean error {pixel_mean:.5}");
    input.pixels = reference_pixels;
    let started = Instant::now();
    let features = encoder.vision_features(&input).unwrap();
    eprintln!("vision in {:?}; {}", started.elapsed(), device::usage());
    let hidden = encoder.config.text_config.hidden_size;
    let (minimum, _) = compare(
        "vision",
        &rows(&features, hidden),
        &load(&fixtures, "image_vision"),
        hidden,
    );
    check(minimum > 0.99, "vision features");
    let grid = input.merged_grid(2);
    let started = Instant::now();
    let tokens = encoder.image_vectors(&features, grid).unwrap();
    eprintln!("image text pass in {:?}", started.elapsed());
    let reference_vectors = rows(&load(&fixtures, "image_vectors"), VECTOR_WIDTH);
    let image_start = cases
        .image
        .ids
        .iter()
        .position(|id| *id == encoder.image_token)
        .unwrap();
    let reference_tokens: Vec<f32> = reference_vectors[image_start..image_start + tokens.len()]
        .iter()
        .flatten()
        .copied()
        .collect();
    let (_, mean) = compare("image tokens", &tokens, &reference_tokens, VECTOR_WIDTH);
    check(mean > 0.99, "image vectors");
    let pooled = pooling::image(&tokens, grid.0, grid.1);
    let matched = set_match(&pooled, &load(&fixtures, "image_pooled"));
    eprintln!("image pooling: {} clusters, mean best cosine {matched:.4}", pooled.len());
    check(matched > 0.97, "image pooling");

    let (_, document_tokens) = encoder.text_tokens(&cases.document.text).unwrap();
    let document = pooling::text_window(&document_tokens);
    let matched = set_match(&document, &load(&fixtures, "document_pooled"));
    eprintln!("document pooling: {} vectors, mean best cosine {matched:.4}", document.len());

    let query = encoder.encode_query(&cases.query.text).unwrap();
    let expected_weights = load(&fixtures, "query_weights");
    let weight_error = query
        .weights
        .iter()
        .zip(&expected_weights)
        .map(|(a, b)| (a - b).abs())
        .fold(0f32, f32::max);
    eprintln!("query gate: maximum weight error {weight_error:.4}");
    check(weight_error < 0.05, "query gate");

    let mut index = index::Index::default();
    index.insert("image", "1", &pooled).unwrap();
    index.insert("document", "1", &document).unwrap();
    let results = index.search(&query.vectors, &query.weights, 2);
    eprintln!("search: {results:?}; reference {:?}", cases.search);
    check(results[0].0 == cases.search[0].0, "search order");
    assert!(failures.is_empty(), "failed stages: {failures:?}");
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime and MACHDOCH_OMNIEVIE_FOLDER with prepared weights"]
fn measures_load_and_encoding_speed() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = PathBuf::from(std::env::var("MACHDOCH_OMNIEVIE_FOLDER").unwrap());
    let runtime = runtime::runtime_at(&root, backend()).unwrap();
    let started = Instant::now();
    let mut encoder = Encoder::load(&folder, runtime).unwrap();
    eprintln!("loaded in {:?}; {}", started.elapsed(), device::usage());
    for round in 0..3 {
        let started = Instant::now();
        encoder.encode_query("a red bicycle leaning against a brick wall").unwrap();
        eprintln!("query {round} in {:?}", started.elapsed());
    }
    let document = "Semantic search ranks documents by meaning rather than exact words. ".repeat(40);
    for round in 0..2 {
        let started = Instant::now();
        encoder.encode_text(&document, &CancellationToken::new()).unwrap();
        eprintln!("document {round} in {:?}", started.elapsed());
    }
    let image = RgbImage::from_fn(1024, 768, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 96]));
    for round in 0..2 {
        let started = Instant::now();
        encoder.encode_image(&image).unwrap();
        eprintln!("image {round} in {:?}; {}", started.elapsed(), device::usage());
    }
}
