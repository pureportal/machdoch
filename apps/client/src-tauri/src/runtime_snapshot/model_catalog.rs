use std::{collections::HashMap, time::Duration};

use super::{
    env::{has_configured_value, resolve_agent_cli_binary},
    ProviderModelCatalogProvider,
};
use claude_cli::fetch_claude_cli_model_catalog;
use codex_cli::fetch_codex_cli_model_catalog;
use copilot_cli::fetch_copilot_cli_model_catalog;
use provider_api::fetch_kit_model_catalog;

mod claude_cli;
mod codex_cli;
use crate::agent_cli as command;
use crate::runtime_contract_generated::AGENT_CLI_PROVIDERS;
#[cfg(test)]
mod command_tests;
mod copilot_cli;
mod normalize;
mod provider_api;
#[cfg(test)]
mod tests;

pub(super) use super::{ProviderRuntimeModel, ProviderRuntimeModelCapabilities};

fn provider_model_catalog_unavailable(provider: &str, error: &str) -> ProviderModelCatalogProvider {
    ProviderModelCatalogProvider {
        provider: provider.to_string(),
        source: "provider-probe".to_string(),
        available: false,
        error: Some(error.to_string()),
        models: Vec::new(),
    }
}

fn local_model() -> ProviderRuntimeModel {
    ProviderRuntimeModel {
        id: crate::inference::chat_server::MODEL_ID.to_string(),
        label: Some("Qwen4 35B".to_string()),
        stage: Some("open".to_string()),
        release_date: Some("2026-12-03".to_string()),
        recommended_for: vec!["coding".to_string(), "vision".to_string()],
        capabilities: ProviderRuntimeModelCapabilities {
            image_input: Some(true),
            tool_use: Some(true),
            reasoning: Some(true),
            streaming: Some(true),
            context_window_tokens: Some(crate::inference::chat_server::CONTEXT_TOKENS),
            max_output_tokens: Some(crate::inference::chat_server::CONTEXT_TOKENS),
            reasoning_modes: Some(vec!["default".to_string(), "none".to_string()]),
            default_reasoning_mode: Some("default".to_string()),
            supported_image_media_types: Some(vec![
                "image/jpeg".to_string(),
                "image/png".to_string(),
            ]),
            ..Default::default()
        },
        warnings: Vec::new(),
        source: "provider-probe".to_string(),
    }
}

pub(super) async fn fetch_provider_model_catalog(
    env: &HashMap<String, String>,
    provider: &str,
) -> ProviderModelCatalogProvider {
    let mut result = fetch_provider_model_catalog_once(env, provider).await;
    if !AGENT_CLI_PROVIDERS.contains(&provider)
        && result
            .error
            .as_deref()
            .is_some_and(is_retryable_provider_error)
    {
        tokio::time::sleep(Duration::from_secs(2)).await;
        result = fetch_provider_model_catalog_once(env, provider).await;
    }
    result
}

pub(super) fn is_retryable_provider_error(error: &str) -> bool {
    let error = error.to_ascii_lowercase();
    if [
        "http 401",
        "http 403",
        "unauthorized",
        "forbidden",
        "not configured",
        "not found",
    ]
    .iter()
    .any(|pattern| error.contains(pattern))
    {
        return false;
    }
    [
        "timed out",
        "timeout",
        "before a response was received",
        "connection",
        "temporarily unavailable",
        "http 408",
        "http 429",
        "http 500",
        "http 502",
        "http 503",
        "http 504",
    ]
    .iter()
    .any(|pattern| error.contains(pattern))
}

async fn fetch_provider_model_catalog_once(
    env: &HashMap<String, String>,
    provider: &str,
) -> ProviderModelCatalogProvider {
    let (api_key_name, fetch_result) = match provider {
        "openai" | "anthropic" | "google" | "langdock" => {
            let api_key_name = match provider {
                "openai" => "OPENAI_API_KEY",
                "anthropic" => "ANTHROPIC_API_KEY",
                "google" => "GOOGLE_API_KEY",
                _ => "LANGDOCK_API_KEY",
            };
            let Some(api_key) = env
                .get(api_key_name)
                .map(String::as_str)
                .filter(|value| has_configured_value(Some(value)))
            else {
                return provider_model_catalog_unavailable(
                    provider,
                    &format!("{api_key_name} is not configured."),
                );
            };
            (
                api_key_name,
                fetch_kit_model_catalog(provider, api_key, env).await,
            )
        }
        "codex-cli" => match tokio::task::spawn_blocking({
            let env = env.clone();
            move || fetch_codex_cli_model_catalog(&env)
        })
        .await
        .map_err(|error| format!("Codex model probe worker failed: {error}"))
        .and_then(|result| result)
        {
            Ok(models) => {
                return ProviderModelCatalogProvider {
                    provider: provider.to_string(),
                    source: "provider-probe".to_string(),
                    available: true,
                    error: None,
                    models,
                };
            }
            Err(error) => {
                return provider_model_catalog_unavailable(provider, &error);
            }
        },
        "copilot-cli" => match fetch_copilot_cli_model_catalog(env).await {
            Ok(models) => {
                return ProviderModelCatalogProvider {
                    provider: provider.to_string(),
                    source: "provider-sdk".to_string(),
                    available: true,
                    error: None,
                    models,
                };
            }
            Err(error) => {
                return provider_model_catalog_unavailable(provider, &error);
            }
        },
        "claude-cli" => match tokio::task::spawn_blocking({
            let env = env.clone();
            move || fetch_claude_cli_model_catalog(&env)
        })
        .await
        .map_err(|error| format!("Claude model probe worker failed: {error}"))
        .and_then(|result| result)
        {
            Ok(models) => {
                return ProviderModelCatalogProvider {
                    provider: provider.to_string(),
                    source: "provider-probe".to_string(),
                    available: true,
                    error: None,
                    models,
                };
            }
            Err(error) => {
                return provider_model_catalog_unavailable(provider, &error);
            }
        },
        "local" => {
            return if crate::inference::chat_server::installed() {
                ProviderModelCatalogProvider {
                    provider: provider.to_string(),
                    source: "provider-probe".to_string(),
                    available: true,
                    error: None,
                    models: vec![local_model()],
                }
            } else {
                provider_model_catalog_unavailable(
                    provider,
                    "Install Qwen4 35B-A3B under Settings > Components.",
                )
            };
        }
        _ => {
            return provider_model_catalog_unavailable(provider, "Unsupported provider.");
        }
    };

    match fetch_result {
        Ok(models) if !models.is_empty() => ProviderModelCatalogProvider {
            provider: provider.to_string(),
            source: "provider-api".to_string(),
            available: true,
            error: None,
            models,
        },
        Ok(_) => provider_model_catalog_unavailable(
            provider,
            &format!(
                "{api_key_name} is configured, but the provider returned no supported text-generation models."
            ),
        ),
        Err(error) => provider_model_catalog_unavailable(
            provider,
            &format!("{api_key_name} is configured, but {error}"),
        ),
    }
}
