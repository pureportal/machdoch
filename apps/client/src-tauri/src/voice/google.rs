use tokio_util::sync::CancellationToken;

use super::{
    common::{get_required_api_key, validate_audio_upload_size, CloudTranscriber},
    TranscribedSpeechText,
};

pub(super) const GOOGLE_MAX_INLINE_AUDIO_BYTES: usize = 14 * 1024 * 1024;
pub(super) const GOOGLE_TRANSCRIBER: CloudTranscriber = CloudTranscriber {
    provider: "google",
    kit_provider: "gemini",
    label: "Google Gemini",
    model: "gemini-3.5-transcribe",
};

pub(super) async fn transcribe_google(
    env: &std::collections::HashMap<String, String>,
    audio_bytes: Vec<u8>,
    mime_type: &str,
    language_code: Option<&str>,
    key_terms: &[String],
    cancel: &CancellationToken,
) -> Result<TranscribedSpeechText, String> {
    validate_audio_upload_size(audio_bytes.len(), "Google", GOOGLE_MAX_INLINE_AUDIO_BYTES)?;
    let api_key = get_required_api_key(env, "GOOGLE_API_KEY", "Google")?;
    let request =
        GOOGLE_TRANSCRIBER.request(&audio_bytes, mime_type, language_code, key_terms, None);
    GOOGLE_TRANSCRIBER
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
            "../../../src/core/__test__/fixtures/ai-kit/transcribe-gemini.json"
        ))
        .unwrap();
        let audio = BASE64_STANDARD
            .decode(
                recorded["input"]["request"]["audio"]["data"]
                    .as_str()
                    .unwrap(),
            )
            .unwrap();

        let request = GOOGLE_TRANSCRIBER.request(
            &audio,
            "audio/wav",
            Some("de"),
            &["Machdoch".to_string()],
            None,
        );

        assert_eq!(serde_json::to_value(&request).unwrap(), recorded["input"]);
        let transcript = GOOGLE_TRANSCRIBER
            .transcript(Ok(recorded["output"]["result"].clone()), "audio/wav")
            .unwrap();
        assert_eq!(transcript.provider, "google");
        assert_eq!(transcript.text, "Öffne Machdoch.");
        assert_eq!(transcript.detected_language, None);
    }
}
