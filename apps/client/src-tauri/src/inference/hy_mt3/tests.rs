use std::{path::PathBuf, time::Instant};

use serde::Deserialize;
use tokio_util::sync::CancellationToken;

use super::*;
use crate::inference::{device, test_support::backend};

#[derive(Deserialize)]
struct Case {
    prompt: String,
    tokens: Vec<u32>,
    generated: Vec<u32>,
    output: String,
    steps: Vec<Step>,
    prefill_logits: Vec<f32>,
}

#[derive(Deserialize)]
struct Step {
    top: Vec<(u32, f32)>,
}

#[derive(Deserialize)]
struct Fixture {
    cases: Vec<Case>,
}

#[test]
#[ignore = "requires MACHDOCH_COMPONENTS_DIR with an ONNX Runtime and Hy-MT3 component, and MACHDOCH_HYMT3_FIXTURE"]
fn matches_the_reference_implementation() {
    let root = PathBuf::from(std::env::var("MACHDOCH_COMPONENTS_DIR").unwrap());
    let folder = root
        .join(std::env::var("MACHDOCH_HYMT3_FOLDER").unwrap_or_else(|_| SMALL.folder.to_string()));
    let fixture: Fixture = serde_json::from_slice(
        &std::fs::read(std::env::var("MACHDOCH_HYMT3_FIXTURE").unwrap()).unwrap(),
    )
    .unwrap();
    let backend = backend();
    let config = Config::read(&folder).unwrap();
    let plan = plan(&config, device::Device::detect(), backend).unwrap();
    if !folder.join(WEIGHTS_FILE).exists() {
        let started = Instant::now();
        convert::convert(
            &folder,
            &folder.join(WEIGHTS_FILE),
            plan.precision,
            &CancellationToken::new(),
        )
        .unwrap();
        eprintln!(
            "converted to {:?} in {:?}",
            plan.precision,
            started.elapsed()
        );
    }
    let runtime = runtime::runtime_at(&root, backend).unwrap();
    let started = Instant::now();
    let mut translator = Translator::load(&folder, runtime).unwrap();
    eprintln!(
        "plan {plan:?}; loaded in {:?}; {}",
        started.elapsed(),
        device::usage()
    );
    let mut peak_vram = 0;
    for case in &fixture.cases {
        assert_eq!(
            translator.encode(&case.prompt).unwrap(),
            case.tokens,
            "tokenizer stage"
        );
        let mut observed = Vec::new();
        let started = Instant::now();
        let generated = translator
            .generate(
                &case.tokens,
                case.steps.len(),
                Sampling::GREEDY,
                &CancellationToken::new(),
                |logits| {
                    observed.push(logits.to_vec());
                    peak_vram = peak_vram.max(device::usage().vram_bytes);
                },
            )
            .unwrap();
        let elapsed = started.elapsed();
        let prefill = &observed[0];
        let prefill_error = prefill
            .iter()
            .zip(&case.prefill_logits)
            .map(|(a, b)| (a - b).abs())
            .fold(0f32, f32::max);
        let scale = case
            .prefill_logits
            .iter()
            .map(|value| value.abs())
            .fold(0f32, f32::max);
        let mut step_error = 0f32;
        let mut top_matches = 0;
        for (logits, step) in observed.iter().zip(&case.steps) {
            for (token, value) in &step.top {
                step_error = step_error.max((logits[*token as usize] - value).abs());
            }
            let best = logits
                .iter()
                .enumerate()
                .fold((0, f32::NEG_INFINITY), |best, (index, value)| {
                    if *value > best.1 {
                        (index, *value)
                    } else {
                        best
                    }
                })
                .0;
            top_matches += usize::from(best as u32 == step.top[0].0);
        }
        let text = translator.decode(&generated).unwrap();
        eprintln!(
            "prefill max error {prefill_error:.4} (max |logit| {scale:.2}); decode max top-8 error {step_error:.4}; argmax agreement {top_matches}/{}; {} tokens in {elapsed:?}",
            observed.len().min(case.steps.len()),
            generated.len()
        );
        eprintln!("native:    {text}\nreference: {}", case.output);
        let common = generated
            .iter()
            .zip(&case.generated)
            .take_while(|(a, b)| a == b)
            .count();
        assert!(
            common * 2 >= case.generated.len(),
            "greedy outputs diverge after {common} tokens"
        );
    }
    eprintln!(
        "peak VRAM {:.2} GiB; {}",
        peak_vram as f64 / (1u64 << 30) as f64,
        device::usage()
    );
}
