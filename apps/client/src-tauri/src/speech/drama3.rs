use super::{audiocpp, drama3_model, SpeechService};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

fn executable() -> Result<PathBuf, String> {
    if !drama3_model::supported() { return Err(drama3_model::UNSUPPORTED_PLATFORM.into()) }
    Ok(drama3_model::engine_directory()?.join(audiocpp::executable_name()))
}

pub async fn check() -> Result<Value, String> {
    audiocpp::vulkan_engine(&executable()?, "Drama 3").await
}

pub async fn render(service: &Arc<SpeechService>, snapshot: &Value, segment: &Value, output: &Path, cancel: CancellationToken) -> Result<(f64, u32, u16), String> {
    let _slot = tokio::select! { biased; _ = cancel.cancelled() => return Err("Speech cancelled.".into()), slot = drama3_model::GENERATION.acquire() => slot.map_err(|_| "The local speech engine is unavailable.")? };
    if !drama3_model::installed() { return Err("Download Drama 3 in Text to Speech settings before generating.".into()) }
    let engine = tokio::select! { biased; _ = cancel.cancelled() => return Err("Speech cancelled.".into()), engine = check() => engine? };
    let work = output.with_extension("drama3");
    tokio::fs::create_dir(&work).await.map_err(|error| format!("Speech working storage could not be created: {error}"))?;
    let result = generate(service, snapshot, segment, output, &work, &engine, &cancel).await;
    tokio::fs::remove_dir_all(&work).await.map_err(|error| format!("Speech working files could not be removed: {error}"))?;
    result
}

async fn generate(service: &Arc<SpeechService>, snapshot: &Value, segment: &Value, output: &Path, work: &Path, engine: &Value, cancel: &CancellationToken) -> Result<(f64, u32, u16), String> {
    let profile = &snapshot["profile"];
    let text = super::contracts::provider_text(segment, profile)?;
    let direction = profile["direction"].as_str().ok_or("The speech direction is missing.")?;
    let text = if direction.is_empty() { text } else { format!("[{direction}]{text}") };
    let ids = segment["referenceAssetIds"].as_array().ok_or("The reference list is missing.")?;
    let mut references = Vec::new();
    for (index, id) in ids.iter().enumerate() {
        let id = id.as_str().ok_or("The reference identity is invalid.")?;
        let transcript = snapshot["references"][id]["transcript"].as_str().ok_or("The pinned reference transcript is missing.")?;
        let mut asset = super::asset_io::open(service, id, Some(cancel))?;
        let target = work.join(format!("reference-{index}.wav"));
        tokio::fs::write(&target, asset.read_bytes(16 * 1024 * 1024)?).await.map_err(|error| error.to_string())?;
        let speaker = segment["referenceGroups"].as_array().and_then(|groups| groups.iter().position(|group| group.as_array().is_some_and(|group| group.iter().any(|value| value.as_str() == Some(id)))));
        let text = speaker.map_or_else(|| transcript.to_string(), |speaker| format!("<|speaker:{speaker}|> {transcript}"));
        references.push(json!({"audio_path":target,"text":text}));
    }
    let mut options = json!({"temperature":profile["temperature"],"top_p":profile["topP"],"max_tokens":500,"text_chunk_size":128,"text_chunk_mode":"tag_aware"});
    if !references.is_empty() { options["multi_reference_cond"] = json!(serde_json::to_string(&references).map_err(|_| "The voice references could not be encoded.")?); }
    let request = work.join("request.json");
    tokio::fs::write(&request, json!([{"text":text,"options":options}]).to_string()).await.map_err(|error| error.to_string())?;
    let log_path = work.join("engine.log");
    let log = std::fs::File::create(&log_path).map_err(|error| error.to_string())?;
    let executable = Path::new(engine["executable"].as_str().ok_or("The native speech engine is missing.")?);
    let mut command = audiocpp::command(executable);
    command.args(["--task", "tts", "--family", "fish_drama3", "--backend", "vulkan", "--device", engine["device"].as_str().ok_or("The Vulkan GPU is missing.")?, "--model-spec-override", "embedded", "--mode", "offline", "--batch-merge-audio", "concat", "--out-format", "pcm16", "--threads", "8", "--session-option", "fish_drama3.cpu_expert_layers=8", "--session-option", "fish_drama3.context_length=2048", "--session-option", "fish_drama3.codec_encoder_f32_accumulation=true"])
        .arg("--model").arg(drama3_model::path()?).arg("--request-sequence").arg(request).arg("--out").arg(output)
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(log);
    audiocpp::run(command, &log_path, cancel, "Drama 3").await?;
    let audio = super::reference_audio::inspect_wav(output)?;
    if audio.0 <= 0.0 { return Err("Drama 3 returned empty audio. Try a shorter script.".into()) }
    Ok(audio)
}
