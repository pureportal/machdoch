use super::{kit_request, prepare, received, transcribe, verify_source, MAX_UPLOAD};
use crate::ai_kit::AiKitFailure;
use crate::speech::exports;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

const FIXTURE: &str =
    include_str!("../../../src/core/__test__/fixtures/ai-kit/transcribe-openai-words.json");

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let mut random = [0u8; 16];
        getrandom::fill(&mut random).unwrap();
        let identifier: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
        let directory = Path::new(crate::speech::settings::model_root())
            .join("speech/verification")
            .join(format!("timing-provider-{identifier}"));
        std::fs::create_dir_all(&directory).unwrap();
        Self(directory)
    }

    fn source(&self) -> PathBuf {
        let path = self.0.join("source.wav");
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: 48_000,
            bits_per_sample: 32,
            sample_format: hound::SampleFormat::Float,
        };
        let mut writer = hound::WavWriter::create(&path, spec).unwrap();
        for frame in 0..96_000 {
            let sign = if (24_000..72_000).contains(&frame) { 1.0 } else { -1.0 };
            writer.write_sample(0.25f32 * sign).unwrap();
            writer.write_sample(0.5f32 * sign).unwrap();
        }
        writer.finalize().unwrap();
        path
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.0).expect("Remove the timing provider test directory");
    }
}

async fn within<T>(work: impl Future<Output = T>) -> T {
    tokio::time::timeout(Duration::from_secs(30), work)
        .await
        .expect("The local timing provider fixture timed out")
}

#[test]
fn word_timing_requests_match_the_recorded_kit_exchange() {
    let recorded: Value = serde_json::from_str(FIXTURE).unwrap();
    let audio = STANDARD
        .decode(recorded["input"]["request"]["audio"]["data"].as_str().unwrap())
        .unwrap();
    assert_eq!(
        serde_json::to_value(kit_request(&audio, Some("de"))).unwrap(),
        recorded["input"]
    );
    let mut unhinted = recorded["input"].clone();
    unhinted["request"].as_object_mut().unwrap().remove("language");
    assert_eq!(serde_json::to_value(kit_request(&audio, None)).unwrap(), unhinted);

    let dispatched = AtomicBool::new(true);
    let response = received(Ok(recorded["output"]["result"].clone()), &dispatched).unwrap();
    let window = json!({"from": 0.0, "to": 2.0, "keepFrom": 0.0, "keepTo": 2.0});
    let chunk = super::super::transcript_timing::parse_chunk(&response, &window, 2.0).unwrap();
    assert_eq!(
        chunk["words"],
        json!([
            {"text": "Hallo", "start": 0.125, "end": 0.625},
            {"text": "Welt", "start": 1.0, "end": 1.75}
        ])
    );
    assert_eq!(chunk["language"], "german");
    assert!(dispatched.load(Ordering::SeqCst));
}

#[test]
fn rejections_are_sanitized_and_only_uncertain_requests_stay_dispatched() {
    let cases = [
        ("invalid_request", Some(400), false, "OpenAI speech rejected the speech input. Check its text and settings."),
        ("invalid_key", Some(401), false, "OpenAI speech authentication failed. Check the API key and model access."),
        ("quota_exceeded", Some(402), false, "OpenAI speech credit is insufficient. Add credit before retrying."),
        ("model_unavailable", Some(404), false, "The OpenAI transcription model is unavailable. Check account access before retrying."),
        ("provider_error", Some(408), true, "OpenAI speech request failed. Review the job before retrying."),
        ("rate_limited", Some(429), false, "OpenAI speech request quota is exhausted. Wait for other requests before retrying."),
        ("provider_error", Some(503), true, "OpenAI speech service failed. Review usage before retrying."),
        ("stalled", None, true, "The OpenAI transcription request was interrupted. Review usage before retrying."),
        ("invalid_output", None, true, "The OpenAI transcription request was interrupted. Review usage before retrying."),
        ("canceled", None, true, "Transcription cancelled."),
        ("failed", None, false, "The OpenAI transcription could not start. Check the speech settings before retrying."),
    ];
    for (code, status, uncertain, expected) in cases {
        let dispatched = AtomicBool::new(true);
        let failure = AiKitFailure {
            code: code.to_string(),
            message: "private-provider-diagnostic".to_string(),
            uncertain,
            status,
            request_id: None,
        };
        let error = received(Err(failure), &dispatched).unwrap_err();
        assert_eq!(error, expected, "{code} {status:?}");
        assert_eq!(dispatched.load(Ordering::SeqCst), uncertain, "{code} {status:?}");
    }
}

#[tokio::test]
async fn preflight_rejects_missing_credentials_empty_and_oversized_uploads_without_dispatch() {
    let directory = TestDirectory::new();
    let path = directory.source();
    let empty = directory.0.join("empty.wav");
    std::fs::write(&empty, []).unwrap();
    let oversized = directory.0.join("oversized.wav");
    std::fs::File::create(&oversized).unwrap().set_len(MAX_UPLOAD + 1).unwrap();
    for (key, file, expected_error) in [
        (" \t", &path, "Configure the OpenAI API key before transcribing audio."),
        ("loopback-only-key", &empty, "Keep each upload within the local 20 MiB guard."),
        ("loopback-only-key", &oversized, "Keep each upload within the local 20 MiB guard."),
    ] {
        let dispatched = AtomicBool::new(false);
        let error = within(transcribe(key, file, None, &CancellationToken::new(), &dispatched))
            .await
            .unwrap_err();
        assert_eq!(error, expected_error);
        assert!(!dispatched.load(Ordering::SeqCst));
    }
    let cancel = CancellationToken::new();
    cancel.cancel();
    let dispatched = AtomicBool::new(false);
    assert_eq!(
        within(transcribe("loopback-only-key", &path, None, &cancel, &dispatched))
            .await
            .unwrap_err(),
        "Transcription cancelled."
    );
    assert!(!dispatched.load(Ordering::SeqCst));
}

#[tokio::test]
async fn pinned_ffmpeg_prepares_the_exact_window_as_measured_16khz_mono_pcm16() {
    let directory = TestDirectory::new();
    let source = directory.source();
    let original_hash = exports::hash_file(&source).unwrap();
    let encoder = exports::encoder().expect("Load FFmpeg through the installed integrity manifest");
    let encoder_root = Path::new(crate::speech::settings::model_root())
        .join("speech/encoder").canonicalize().unwrap();
    assert!(encoder.starts_with(&encoder_root));
    let output = directory.0.join("prepared.wav");
    let window = json!({"from": 0.625, "to": 1.375});
    let result = within(prepare(
        &source, &encoder, &output, &window, &CancellationToken::new(),
    )).await.unwrap();
    let mut reader = hound::WavReader::open(&output).unwrap();
    let spec = reader.spec();
    assert_eq!(spec.sample_rate, 16_000);
    assert_eq!(spec.channels, 1);
    assert_eq!(spec.bits_per_sample, 16);
    assert_eq!(spec.sample_format, hound::SampleFormat::Int);
    assert_eq!(reader.duration(), 12_000);
    let samples = reader.samples::<i16>().collect::<Result<Vec<_>, _>>().unwrap();
    assert_eq!(samples.len(), 12_000);
    assert!(samples.iter().all(|sample| *sample > 0), "The prepared audio must select the positive source window");
    assert_eq!(result["uploadDuration"], 0.75);
    assert_eq!(result["audioSha256"], exports::hash_file(&output).unwrap());
    assert_eq!(exports::hash_file(&source).unwrap(), original_hash);
    assert!(std::fs::metadata(&output).unwrap().len() < MAX_UPLOAD);
}

#[tokio::test]
async fn verify_source_measures_metadata_rejects_changed_hash_and_honors_cancellation() {
    let directory = TestDirectory::new();
    let source = directory.source();
    let probe = exports::probe().expect("Load FFprobe through the installed integrity manifest");
    let asset = json!({
        "sha256": exports::hash_file(&source).unwrap(),
        "bytes": std::fs::metadata(&source).unwrap().len(),
        "sampleRate": 48_000,
        "channels": 2,
        "duration": 2.0
    });
    within(verify_source(source.clone(), asset.clone(), &probe, &CancellationToken::new()))
        .await.unwrap();
    let cancel = CancellationToken::new();
    cancel.cancel();
    assert_eq!(
        within(verify_source(source.clone(), asset.clone(), &probe, &cancel)).await.unwrap_err(),
        "Transcription cancelled."
    );
    let mut wrong_metadata = asset.clone();
    wrong_metadata["duration"] = json!(2.125);
    assert_eq!(
        within(verify_source(source.clone(), wrong_metadata, &probe, &CancellationToken::new()))
            .await.unwrap_err(),
        "The source audio metadata differs from the saved take. Restore the original asset before transcription."
    );
    let mut bytes = std::fs::read(&source).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    std::fs::write(&source, &bytes).unwrap();
    assert_eq!(bytes.len() as u64, asset["bytes"].as_u64().unwrap());
    assert_ne!(exports::hash_file(&source).unwrap(), asset["sha256"].as_str().unwrap());
    assert_eq!(
        within(verify_source(source, asset, &probe, &CancellationToken::new())).await.unwrap_err(),
        "The source take failed its audio integrity check. Restore the original audio."
    );
}
