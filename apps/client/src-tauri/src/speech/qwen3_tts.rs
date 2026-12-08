use super::audiocpp;
use crate::install;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tokio_util::sync::CancellationToken;

pub const BACKEND: &str = "qwen3-tts";
pub const MODEL: &str = "qwen3-tts-1.7b-customvoice";
pub const COMPONENT: &str = "speech-qwen3-tts";
pub const DEFAULT_SPEAKER: &str = "Ryan";
pub const SPEAKERS: [&str; 9] = ["Ryan", "Aiden", "Vivian", "Serena", "Dylan", "Eric", "Uncle_Fu", "Ono_Anna", "Sohee"];
pub const LANGUAGES: [&str; 10] = ["Chinese", "English", "Japanese", "Korean", "German", "French", "Russian", "Portuguese", "Spanish", "Italian"];
const ENGINE_VERSION: &str = "v0.9.7";
const ENGINE_DIRECTORY: &str = "speech/qwen3-tts";
const MODEL_FILE: &str = "speech/qwen3-tts/qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf";
const UNSUPPORTED_PLATFORM: &str = "Local Qwen3-TTS requires Windows x64. Choose another speech provider on this device.";

static GENERATION: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

fn supported() -> bool {
    cfg!(all(target_arch = "x86_64", target_os = "windows"))
}

pub fn installed() -> bool {
    supported() && install::installed(COMPONENT)
}

fn model_sha256() -> String {
    install::manager().ok().and_then(|manager| manager.manifest().files().get(MODEL_FILE).map(|file| file.sha256.clone())).unwrap_or_default()
}

pub fn connection() -> Value {
    let ready = installed();
    let error = if !supported() { Some(UNSUPPORTED_PLATFORM) } else if ready { None } else { Some("Install Qwen3-TTS to use local speech.") };
    json!({"backend":BACKEND,"configured":ready,"healthy":if ready { Some(true) } else { None },"error":error,"runtimeVersion":format!("audio.cpp/{ENGINE_VERSION}:{}",model_sha256()),"model":MODEL,"nativeRevision":false,"maxTextBytes":null,"maxSpeakers":1})
}

fn executable() -> Result<PathBuf, String> {
    if !supported() { return Err(UNSUPPORTED_PLATFORM.into()) }
    Ok(install::require(COMPONENT)?.join(ENGINE_DIRECTORY).join(audiocpp::executable_name()))
}

pub async fn check() -> Result<Value, String> {
    audiocpp::vulkan_engine(&executable()?, "Qwen3-TTS").await
}

pub fn validate_profile(profile: &Value) -> Result<(), String> {
    if profile["model"] != MODEL { return Err("Use the Qwen3-TTS model for this local backend.".into()) }
    if !profile["voiceId"].as_str().is_some_and(|voice| SPEAKERS.contains(&voice)) { return Err(format!("Choose a Qwen3-TTS voice: {}.", SPEAKERS.join(", "))) }
    if profile["referenceAssetIds"].as_array().is_some_and(|references| !references.is_empty()) { return Err("Qwen3-TTS uses its built-in voices. Remove the reference recordings.".into()) }
    if profile["temperature"].as_f64().filter(|value| value.is_finite() && *value > 0.0 && *value <= 1.0).is_none() { return Err("Use a temperature above 0 and at most 1.".into()) }
    if profile["topP"].as_f64().filter(|value| value.is_finite() && *value > 0.0 && *value <= 1.0).is_none() { return Err("Use a top-p above 0 and at most 1.".into()) }
    if profile["language"].as_str().is_some_and(|language| !language.is_empty() && !LANGUAGES.contains(&language)) { return Err(format!("Choose a Qwen3-TTS language ({}) or leave it empty for automatic detection.", LANGUAGES.join(", "))) }
    Ok(())
}

pub async fn render(snapshot: &Value, segment: &Value, output: &Path, cancel: CancellationToken) -> Result<(f64, u32, u16), String> {
    let _slot = tokio::select! { biased; _ = cancel.cancelled() => return Err("Speech cancelled.".into()), slot = GENERATION.acquire() => slot.map_err(|_| "The local speech engine is unavailable.")? };
    if !installed() { return Err("Install Qwen3-TTS in Voice settings before generating.".into()) }
    let engine = tokio::select! { biased; _ = cancel.cancelled() => return Err("Speech cancelled.".into()), engine = check() => engine? };
    let work = output.with_extension("qwen3-tts");
    tokio::fs::create_dir(&work).await.map_err(|error| format!("Speech working storage could not be created: {error}"))?;
    let result = generate(snapshot, segment, output, &work, &engine, &cancel).await;
    tokio::fs::remove_dir_all(&work).await.map_err(|error| format!("Speech working files could not be removed: {error}"))?;
    result
}

fn request(snapshot: &Value, segment: &Value) -> Result<Value, String> {
    let profile = &snapshot["profile"];
    let text = super::contracts::provider_text(segment, profile)?;
    let speaker = segment["voiceIds"].as_array().and_then(|voices| voices.first()).and_then(Value::as_str).ok_or("Choose a Qwen3-TTS voice.")?;
    let language = profile["language"].as_str().filter(|language| !language.is_empty()).unwrap_or("auto");
    let instruct = profile["direction"].as_str().ok_or("The speech direction is missing.")?;
    Ok(json!([{"text":text,"options":{"voice_id":speaker,"language":language,"instruct":instruct,"temperature":profile["temperature"],"top_p":profile["topP"],"text_chunk_size":400}}]))
}

async fn generate(snapshot: &Value, segment: &Value, output: &Path, work: &Path, engine: &Value, cancel: &CancellationToken) -> Result<(f64, u32, u16), String> {
    let request_path = work.join("request.json");
    tokio::fs::write(&request_path, request(snapshot, segment)?.to_string()).await.map_err(|error| error.to_string())?;
    let log_path = work.join("engine.log");
    let log = std::fs::File::create(&log_path).map_err(|error| error.to_string())?;
    let executable = Path::new(engine["executable"].as_str().ok_or("The native speech engine is missing.")?);
    let mut command = audiocpp::command(executable);
    command.args(["--task", "tts", "--family", "qwen3_tts", "--backend", "vulkan", "--device", engine["device"].as_str().ok_or("The Vulkan GPU is missing.")?, "--mode", "offline", "--batch-merge-audio", "concat", "--out-format", "pcm16", "--session-option", "qwen3_tts.packed_projections=true", "--session-option", "qwen3_tts.kv_cache_write=optimized", "--session-option", "qwen3_tts.kv_cache_type=f16"])
        .arg("--model").arg(install::path(MODEL_FILE)?).arg("--request-sequence").arg(&request_path).arg("--out").arg(output)
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(log);
    audiocpp::run(command, &log_path, cancel, "Qwen3-TTS").await?;
    let audio = super::reference_audio::inspect_wav(output)?;
    if audio.0 <= 0.0 { return Err("Qwen3-TTS returned empty audio. Try a shorter script.".into()) }
    Ok(audio)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile() -> Value {
        json!({"backend":BACKEND,"model":MODEL,"voiceId":"Vivian","direction":"","temperature":0.9,"topP":1.0,"language":""})
    }

    #[test]
    fn request_uses_the_segment_voice_and_detects_language_unless_pinned() {
        let segment = json!({"text":"Hallo Welt.","spokenText":"Hallo Welt.","voiceIds":["Vivian"],"referenceAssetIds":[]});
        let built = request(&json!({"profile":profile()}), &segment).unwrap();
        assert_eq!(built[0]["text"], "Hallo Welt.");
        assert_eq!(built[0]["options"]["voice_id"], "Vivian");
        assert_eq!(built[0]["options"]["language"], "auto");
        let mut pinned = profile();
        pinned["language"] = json!("German");
        pinned["direction"] = json!("Calm.");
        let built = request(&json!({"profile":pinned}), &segment).unwrap();
        assert_eq!(built[0]["options"]["language"], "German");
        assert_eq!(built[0]["options"]["instruct"], "Calm.");
    }

    #[test]
    fn profiles_require_a_built_in_voice_and_supported_settings() {
        validate_profile(&profile()).unwrap();
        for (field, value) in [("voiceId", json!("cedar")), ("model", json!("drama-3")), ("temperature", json!(0.0)), ("topP", json!(1.5)), ("language", json!("Klingon")), ("referenceAssetIds", json!(["reference"]))] {
            let mut invalid = profile();
            invalid[field] = value;
            assert!(validate_profile(&invalid).is_err(), "{field} should be rejected");
        }
    }
}
