use super::super::normalize_optional_string;

pub(super) fn json_string(value: &serde_json::Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(serde_json::Value::as_str)
        .and_then(|entry| normalize_optional_string(Some(entry)))
}

pub(super) fn json_date_prefix(value: &serde_json::Value, key: &str) -> Option<String> {
    let raw = json_string(value, key)?;
    let date = raw.get(..10)?;
    let bytes = date.as_bytes();
    let looks_like_date = bytes.get(4) == Some(&b'-')
        && bytes.get(7) == Some(&b'-')
        && date
            .chars()
            .enumerate()
            .all(|(index, character)| index == 4 || index == 7 || character.is_ascii_digit());

    looks_like_date.then(|| date.to_string())
}

pub(super) fn json_bool_from_keys(
    value: Option<&serde_json::Value>,
    keys: &[&str],
) -> Option<bool> {
    let object = value?.as_object()?;

    for key in keys {
        if let Some(value) = object.get(*key).and_then(serde_json::Value::as_bool) {
            return Some(value);
        }
    }

    None
}

pub(super) fn looks_like_dated_snapshot(model_id: &str) -> bool {
    if model_id.len() >= 10 {
        let tail = &model_id[model_id.len() - 10..];
        let bytes = tail.as_bytes();
        let is_hyphenated_date = bytes.get(4) == Some(&b'-')
            && bytes.get(7) == Some(&b'-')
            && tail
                .chars()
                .enumerate()
                .all(|(index, character)| index == 4 || index == 7 || character.is_ascii_digit());

        if is_hyphenated_date {
            return true;
        }
    }

    let Some(tail) = model_id.rsplit('-').next() else {
        return false;
    };

    tail.len() == 8 && tail.chars().all(|character| character.is_ascii_digit())
}

const UNSUPPORTED_TEXT_RUNTIME_MODEL_PARTS: [&str; 24] = [
    "aqa",
    "audio",
    "banana",
    "dall",
    "deprecated",
    "embed",
    "embedding",
    "embeddings",
    "image",
    "images",
    "imagen",
    "live",
    "lyria",
    "moderation",
    "realtime",
    "rerank",
    "reranker",
    "search",
    "sora",
    "speech",
    "transcribe",
    "tts",
    "veo",
    "whisper",
];

pub(super) fn is_text_generation_runtime_model(model_id: &str) -> bool {
    let normalized = model_id.trim().to_ascii_lowercase();

    !normalized.is_empty()
        && !normalized
            .split(|character: char| !character.is_ascii_alphanumeric())
            .any(|part| UNSUPPORTED_TEXT_RUNTIME_MODEL_PARTS.contains(&part))
}

pub(super) fn is_openai_runtime_model(model_id: &str) -> bool {
    let normalized = model_id.to_ascii_lowercase();

    if looks_like_dated_snapshot(&normalized) || !is_text_generation_runtime_model(&normalized) {
        return false;
    }

    let Some(suffix) = normalized.strip_prefix("gpt-") else {
        return false;
    };

    suffix
        .chars()
        .any(|character| character.is_ascii_alphanumeric())
}

pub(super) fn is_langdock_runtime_model(model_id: &str) -> bool {
    let normalized = model_id.to_ascii_lowercase();

    !looks_like_dated_snapshot(&normalized) && is_text_generation_runtime_model(&normalized)
}

pub(super) fn runtime_model_stage(model_id: &str) -> Option<String> {
    let normalized = model_id.to_ascii_lowercase();

    if normalized.contains("deprecated") {
        return Some("deprecated".to_string());
    }

    if normalized.contains("preview") {
        return Some("preview".to_string());
    }

    None
}
