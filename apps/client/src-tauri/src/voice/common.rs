use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use super::TranscribedSpeechText;
use crate::{
    ai_kit::{self, AiKitCall, AiKitFailure, AiKitLimits, AiKitRequest},
    runtime_snapshot::normalize_optional_string,
};

const TRANSCRIPTION_TIMEOUT_MS: u64 = 45_000;
const KIT_LIMITS: AiKitLimits = AiKitLimits {
    output_bytes: 4 * 1024 * 1024,
    timeout: Duration::from_secs(60),
};

#[derive(Debug, Deserialize)]
struct KitTranscription {
    text: String,
    language: Option<String>,
}

pub(super) struct CloudTranscriber {
    pub(super) provider: &'static str,
    pub(super) kit_provider: &'static str,
    pub(super) label: &'static str,
    pub(super) model: &'static str,
}

impl CloudTranscriber {
    pub(super) fn request(
        &self,
        audio_bytes: &[u8],
        mime_type: &str,
        language_code: Option<&str>,
        key_terms: &[String],
        prompt: Option<String>,
    ) -> AiKitRequest {
        let mut request = json!({
            "model": self.model,
            "audio": {
                "name": create_upload_filename(mime_type),
                "mediaType": mime_type,
                "data": BASE64_STANDARD.encode(audio_bytes),
            },
            "timeoutMs": TRANSCRIPTION_TIMEOUT_MS,
            "retry": false,
        });
        if let Some(prompt) = prompt {
            request["prompt"] = json!(prompt);
        }
        if !key_terms.is_empty() {
            request["keywords"] = json!(key_terms);
        }
        if let Some(language_code) = normalize_language_code(language_code) {
            request["language"] = json!(language_code);
        }
        AiKitRequest {
            call: AiKitCall::Transcribe,
            provider: self.kit_provider,
            request,
        }
    }

    pub(super) async fn transcribe(
        &self,
        request: &AiKitRequest,
        api_key: &str,
        mime_type: &str,
        cancel: &CancellationToken,
    ) -> Result<TranscribedSpeechText, String> {
        let result = ai_kit::call(request, api_key, KIT_LIMITS, cancel).await;
        self.transcript(result, mime_type)
    }

    pub(super) fn transcript(
        &self,
        result: Result<Value, AiKitFailure>,
        mime_type: &str,
    ) -> Result<TranscribedSpeechText, String> {
        let label = self.label;
        let value = result.map_err(|failure| match failure.status {
            Some(status) => format!(
                "{label} speech-to-text request failed: {status}: {}",
                failure.message
            ),
            None => format!("{label} speech-to-text request failed: {}", failure.message),
        })?;
        let parsed = serde_json::from_value::<KitTranscription>(value)
            .map_err(|error| format!("Failed to parse {label} speech-to-text response: {error}"))?;
        let text = parsed.text.trim();
        if text.is_empty() {
            return Err(format!("{label} returned an empty transcript."));
        }
        Ok(TranscribedSpeechText {
            provider: self.provider.to_string(),
            text: text.to_string(),
            mime_type: mime_type.to_string(),
            detected_language: normalize_language_code(parsed.language.as_deref()),
        })
    }
}

pub(super) fn normalize_mime_type(value: &str) -> Result<String, String> {
    let normalized = value
        .split(';')
        .next()
        .map(str::trim)
        .unwrap_or_default()
        .to_lowercase();

    if normalized.is_empty() || !normalized.starts_with("audio/") {
        return Err("Expected an audio MIME type.".to_string());
    }

    Ok(normalized)
}

fn normalize_audio_base64(value: &str) -> Result<&str, String> {
    let normalized = value.trim();

    if normalized.is_empty() {
        return Err("Expected non-empty audio data.".to_string());
    }

    Ok(normalized)
}

pub(super) fn validate_audio_base64_encoded_size(
    value: &str,
    provider_label: &str,
    max_size_bytes: usize,
) -> Result<(), String> {
    let normalized = normalize_audio_base64(value)?;

    validate_audio_base64_encoded_len(normalized.len(), provider_label, max_size_bytes)
}

pub(super) fn validate_audio_base64_encoded_len(
    encoded_len: usize,
    provider_label: &str,
    max_size_bytes: usize,
) -> Result<(), String> {
    let max_encoded_len = max_base64_encoded_len_for_decoded_size(max_size_bytes);

    if encoded_len > max_encoded_len {
        return audio_upload_size_error(provider_label, max_size_bytes);
    }

    Ok(())
}

fn max_base64_encoded_len_for_decoded_size(max_size_bytes: usize) -> usize {
    (max_size_bytes / 3)
        .saturating_mul(4)
        .saturating_add(if max_size_bytes.is_multiple_of(3) {
            0
        } else {
            4
        })
}

pub(super) fn decode_audio_base64(value: &str) -> Result<Vec<u8>, String> {
    let normalized = normalize_audio_base64(value)?;
    let decoded = BASE64_STANDARD
        .decode(normalized)
        .map_err(|error| format!("Failed to decode audio payload: {error}"))?;

    if decoded.is_empty() {
        return Err("Expected non-empty audio data.".to_string());
    }

    Ok(decoded)
}

pub(super) fn normalize_language_code(value: Option<&str>) -> Option<String> {
    normalize_optional_string(value)
}

pub(super) fn create_upload_filename(mime_type: &str) -> String {
    let extension = match mime_type {
        "audio/wav" => "wav",
        "audio/webm" => "webm",
        "audio/mp4" | "audio/m4a" | "audio/x-m4a" => "m4a",
        "audio/mp3" | "audio/mpeg" | "audio/mpga" => "mp3",
        "audio/ogg" => "ogg",
        "audio/flac" => "flac",
        "audio/aiff" => "aiff",
        "audio/aac" => "aac",
        _ => "bin",
    };

    format!("speech-input.{extension}")
}

pub(super) fn validate_audio_upload_size(
    size_bytes: usize,
    provider_label: &str,
    max_size_bytes: usize,
) -> Result<(), String> {
    if size_bytes > max_size_bytes {
        return audio_upload_size_error(provider_label, max_size_bytes);
    }

    Ok(())
}

fn audio_upload_size_error(provider_label: &str, max_size_bytes: usize) -> Result<(), String> {
    let max_size_mb = max_size_bytes / (1024 * 1024);

    Err(format!(
        "{provider_label} speech-to-text uploads are limited to {max_size_mb} MB. Record a shorter clip and try again."
    ))
}

pub(super) fn get_required_api_key(
    env: &std::collections::HashMap<String, String>,
    key_name: &str,
    provider_label: &str,
) -> Result<String, String> {
    normalize_optional_string(env.get(key_name).map(String::as_str))
        .ok_or_else(|| format!("{provider_label} is not configured. Save an API key first."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_audio_base64_encoded_size_allows_boundary_encoded_lengths() {
        assert!(validate_audio_base64_encoded_size("AAAA", "Test", 3).is_ok());
        assert!(validate_audio_base64_encoded_size(" AA== ", "Test", 1).is_ok());
        assert!(validate_audio_base64_encoded_size("AAA=", "Test", 2).is_ok());
    }

    #[test]
    fn validate_audio_base64_encoded_size_rejects_lengths_that_cannot_fit_decoded_limit() {
        let error = validate_audio_base64_encoded_size("AAAAA", "Test", 3).unwrap_err();

        assert!(error.contains("Test speech-to-text uploads are limited to 0 MB"));
    }

    #[test]
    fn max_base64_encoded_len_for_decoded_size_rounds_up_to_base64_blocks() {
        assert_eq!(max_base64_encoded_len_for_decoded_size(0), 0);
        assert_eq!(max_base64_encoded_len_for_decoded_size(1), 4);
        assert_eq!(max_base64_encoded_len_for_decoded_size(2), 4);
        assert_eq!(max_base64_encoded_len_for_decoded_size(3), 4);
        assert_eq!(max_base64_encoded_len_for_decoded_size(4), 8);
    }
}
