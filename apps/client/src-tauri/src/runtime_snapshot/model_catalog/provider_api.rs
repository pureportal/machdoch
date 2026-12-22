use std::{
    collections::{BTreeMap, HashMap},
    time::Duration,
};

use serde::Deserialize;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use super::{
    normalize::{
        is_langdock_runtime_model, is_openai_runtime_model, is_text_generation_runtime_model,
        runtime_model_stage,
    },
    ProviderRuntimeModel, ProviderRuntimeModelCapabilities,
};
use crate::ai_kit::{self, AiKitCall, AiKitConnection, AiKitFailure, AiKitLimits, AiKitRequest};

pub(super) const ANTHROPIC_IMAGE_MEDIA_TYPES: [&str; 4] =
    ["image/gif", "image/jpeg", "image/png", "image/webp"];
const GOOGLE_IMAGE_MEDIA_TYPES: [&str; 5] = [
    "image/heic",
    "image/heif",
    "image/jpeg",
    "image/png",
    "image/webp",
];
const CANONICAL_REASONING_MODES: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
const KIT_LIMITS: AiKitLimits = AiKitLimits {
    output_bytes: 8 * 1024 * 1024,
    timeout: Duration::from_secs(60),
};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct KitModel {
    id: String,
    label: String,
    efforts: Vec<String>,
    default_effort: Option<String>,
    capabilities: Vec<String>,
    context_tokens: Option<u64>,
    output_tokens: Option<u64>,
    release_date: Option<String>,
}

impl KitModel {
    fn supports(&self, capability: &str) -> bool {
        self.capabilities.iter().any(|entry| entry == capability)
    }
}

pub(super) fn kit_request(provider: &str) -> Option<AiKitRequest> {
    let provider = match provider {
        "openai" => "openai",
        "anthropic" => "anthropic",
        "google" => "gemini",
        "langdock" => "langdock",
        _ => return None,
    };
    Some(AiKitRequest {
        call: AiKitCall::Models,
        provider,
        request: Value::Null,
    })
}

fn configured(env: &HashMap<String, String>, name: &str) -> Option<String> {
    env.get(name)
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

pub(super) async fn fetch_kit_model_catalog(
    provider: &str,
    api_key: &str,
    env: &HashMap<String, String>,
) -> Result<Vec<ProviderRuntimeModel>, String> {
    let request = kit_request(provider).ok_or("Unsupported provider.")?;
    let (base_url, region) = if provider == "langdock" {
        (
            configured(env, "MACHDOCH_LANGDOCK_BASE_URL"),
            configured(env, "MACHDOCH_LANGDOCK_REGION").map(|value| value.to_ascii_lowercase()),
        )
    } else {
        (None, None)
    };
    let connection = AiKitConnection {
        api_key,
        base_url: base_url.as_deref(),
        region: region.as_deref(),
    };
    let result = ai_kit::call_at(&request, connection, KIT_LIMITS, &CancellationToken::new()).await;
    runtime_models(provider, result)
}

fn discovery_error(failure: AiKitFailure) -> String {
    match (failure.code.as_str(), failure.status) {
        ("timeout" | "stalled", _) => "Provider model discovery timed out.".to_string(),
        (_, Some(status)) => format!("Provider model discovery returned HTTP {status}."),
        ("unreachable", _) => {
            "Provider model discovery failed before a response was received.".to_string()
        }
        _ => format!("Provider model discovery failed: {}", failure.message),
    }
}

pub(super) fn runtime_models(
    provider: &str,
    result: Result<Value, AiKitFailure>,
) -> Result<Vec<ProviderRuntimeModel>, String> {
    let models = serde_json::from_value::<Vec<KitModel>>(result.map_err(discovery_error)?)
        .map_err(|error| format!("Failed to parse the {provider} model list: {error}"))?;
    let unique = models
        .into_iter()
        .filter(|model| model.supports("text") && lists_text_model(provider, &model.id))
        .map(|model| (model.id.clone(), runtime_model(provider, model)))
        .collect::<BTreeMap<_, _>>();
    Ok(unique.into_values().collect())
}

fn lists_text_model(provider: &str, id: &str) -> bool {
    match provider {
        "openai" => is_openai_runtime_model(id),
        "langdock" => is_langdock_runtime_model(id),
        _ => is_text_generation_runtime_model(id),
    }
}

fn recommendations(provider: &str, id: &str, reasoning: bool, image_input: bool) -> Vec<String> {
    let id = id.to_ascii_lowercase();
    let has = |parts: &[&str]| parts.iter().any(|part| id.contains(part));
    let mut recommended = Vec::new();
    let mut add = |enabled: bool, name: &str| {
        if enabled {
            recommended.push(name.to_string());
        }
    };
    match provider {
        "anthropic" => {
            add(has(&["opus", "sonnet"]), "coding");
            add(has(&["sonnet", "haiku"]), "fast");
            add(has(&["haiku"]), "cheap");
        }
        "google" => add(reasoning, "coding"),
        "langdock" => {
            let coding = ["gpt-", "claude-", "gemini-"]
                .iter()
                .any(|prefix| id.starts_with(prefix))
                || has(&["codestral", "deepseek", "qwen"]);
            let light = has(&["mini", "nano", "flash", "haiku", "llama", "ollama"]);
            add(coding, "coding");
            add(light, "fast");
            add(light, "cheap");
        }
        _ => {}
    }
    add(
        image_input && provider != "openai" && provider != "langdock",
        "vision",
    );
    recommended
}

fn image_media_types(provider: &str) -> Option<Vec<String>> {
    let types: &[&str] = match provider {
        "anthropic" => &ANTHROPIC_IMAGE_MEDIA_TYPES,
        "google" => &GOOGLE_IMAGE_MEDIA_TYPES,
        _ => return None,
    };
    Some(types.iter().map(|entry| entry.to_string()).collect())
}

fn runtime_model(provider: &str, model: KitModel) -> ProviderRuntimeModel {
    let image_input = model.supports("imagesIn");
    let tool_use = model.supports("functionTools");
    let streaming = model.supports("streaming");
    let reasoning_modes = model
        .efforts
        .iter()
        .filter(|effort| CANONICAL_REASONING_MODES.contains(&effort.as_str()))
        .cloned()
        .collect::<Vec<_>>();
    let reasoning = !model.efforts.is_empty();
    ProviderRuntimeModel {
        label: (model.label != model.id).then(|| model.label.clone()),
        stage: runtime_model_stage(&model.id),
        release_date: model.release_date,
        recommended_for: recommendations(provider, &model.id, reasoning, image_input),
        capabilities: ProviderRuntimeModelCapabilities {
            image_input: Some(image_input),
            tool_use: Some(tool_use),
            reasoning: Some(reasoning),
            streaming: Some(streaming),
            context_window_tokens: model.context_tokens,
            long_context_window_tokens: None,
            max_output_tokens: model.output_tokens,
            default_reasoning_mode: model
                .default_effort
                .filter(|effort| reasoning_modes.contains(effort)),
            reasoning_modes: (!reasoning_modes.is_empty()).then_some(reasoning_modes),
            supported_image_media_types: image_input.then(|| image_media_types(provider)).flatten(),
            voice: None,
            computer_use: None,
            native_subagents: None,
            native_goal: None,
            fast_mode: None,
        },
        warnings: Vec::new(),
        source: "provider-api".to_string(),
        id: model.id,
    }
}

#[cfg(test)]
#[path = "provider_api_tests.rs"]
mod tests;
