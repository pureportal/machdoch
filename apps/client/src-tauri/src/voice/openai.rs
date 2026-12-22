use tokio_util::sync::CancellationToken;

use super::{
    common::{get_required_api_key, validate_audio_upload_size, CloudTranscriber},
    TranscribedSpeechText,
};

const OPENAI_STT_PROMPT: &str = "Transcribe this short push-to-talk instruction for a desktop AI assistant. Preserve punctuation, filenames, CLI flags, code symbols, and product names when they are clear. If no intelligible speech is present, return an empty transcript. Return only the transcript.";
pub(super) const OPENAI_MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;
pub(super) const OPENAI_TRANSCRIBER: CloudTranscriber = CloudTranscriber {
    provider: "openai",
    kit_provider: "openai",
    label: "OpenAI",
    model: "gpt-transcribe",
};

fn prompt(speech_context: &str) -> String {
    if speech_context.trim().is_empty() {
        return OPENAI_STT_PROMPT.to_string();
    }
    format!(
        "{OPENAI_STT_PROMPT}\nBackground context for recognizing spoken words: {}\nUse this only to resolve ambiguous speech; do not add unspoken content.",
        speech_context.trim()
    )
}

pub(super) async fn transcribe_openai(
    env: &std::collections::HashMap<String, String>,
    audio_bytes: Vec<u8>,
    mime_type: &str,
    language_code: Option<&str>,
    key_terms: &[String],
    speech_context: &str,
    cancel: &CancellationToken,
) -> Result<TranscribedSpeechText, String> {
    validate_audio_upload_size(audio_bytes.len(), "OpenAI", OPENAI_MAX_UPLOAD_BYTES)?;
    let api_key = get_required_api_key(env, "OPENAI_API_KEY", "OpenAI")?;
    let request = OPENAI_TRANSCRIBER.request(
        &audio_bytes,
        mime_type,
        language_code,
        key_terms,
        Some(prompt(speech_context)),
    );
    OPENAI_TRANSCRIBER
        .transcribe(&request, &api_key, mime_type, cancel)
        .await
}

#[cfg(test)]
mod tests {
    use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine};
    use serde_json::Value;

    use super::*;

    #[test]
    fn transcription_requests_match_the_recorded_kit_exchange() {
        let recorded: Value = serde_json::from_str(include_str!(
            "../../../src/core/__test__/fixtures/ai-kit/transcribe-openai.json"
        ))
        .unwrap();
        let audio = BASE64_STANDARD
            .decode(
                recorded["input"]["request"]["audio"]["data"]
                    .as_str()
                    .unwrap(),
            )
            .unwrap();

        let request = OPENAI_TRANSCRIBER.request(
            &audio,
            "audio/wav",
            Some(" de "),
            &["Machdoch".to_string()],
            Some(prompt("Discuss the workspace.")),
        );

        assert_eq!(serde_json::to_value(&request).unwrap(), recorded["input"]);
        let transcript = OPENAI_TRANSCRIBER
            .transcript(Ok(recorded["output"]["result"].clone()), "audio/wav")
            .unwrap();
        assert_eq!(transcript.provider, "openai");
        assert_eq!(transcript.text, "Öffne Machdoch.");
        assert_eq!(transcript.detected_language.as_deref(), Some("de"));
    }

    #[test]
    fn empty_transcripts_and_kit_failures_are_reported() {
        assert_eq!(
            OPENAI_TRANSCRIBER
                .transcript(
                    Ok(serde_json::json!({"text": "  ", "language": null})),
                    "audio/wav"
                )
                .unwrap_err(),
            "OpenAI returned an empty transcript."
        );
        let failure = crate::ai_kit::AiKitFailure {
            code: "invalid_key".to_string(),
            message: "The API key was rejected.".to_string(),
            uncertain: false,
            status: Some(401),
            request_id: None,
        };
        assert_eq!(
            OPENAI_TRANSCRIBER
                .transcript(Err(failure), "audio/wav")
                .unwrap_err(),
            "OpenAI speech-to-text request failed: 401: The API key was rejected."
        );
    }
}
