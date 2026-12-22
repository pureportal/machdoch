use super::*;

const OPENAI: &str =
    include_str!("../../../../src/core/__test__/fixtures/ai-kit/models-openai.json");
const ANTHROPIC: &str =
    include_str!("../../../../src/core/__test__/fixtures/ai-kit/models-anthropic.json");
const GOOGLE: &str =
    include_str!("../../../../src/core/__test__/fixtures/ai-kit/models-gemini.json");
const LANGDOCK: &str =
    include_str!("../../../../src/core/__test__/fixtures/ai-kit/models-langdock.json");

fn recorded(raw: &str) -> Value {
    serde_json::from_str(raw).unwrap()
}

fn catalog(provider: &str, raw: &str) -> Vec<ProviderRuntimeModel> {
    runtime_models(provider, Ok(recorded(raw)["output"]["result"].clone())).unwrap()
}

fn ids(models: &[ProviderRuntimeModel]) -> Vec<&str> {
    models.iter().map(|model| model.id.as_str()).collect()
}

fn find<'a>(models: &'a [ProviderRuntimeModel], id: &str) -> &'a ProviderRuntimeModel {
    models.iter().find(|model| model.id == id).unwrap()
}

#[test]
fn model_requests_match_the_recorded_kit_requests() {
    for (provider, raw) in [
        ("openai", OPENAI),
        ("anthropic", ANTHROPIC),
        ("google", GOOGLE),
        ("langdock", LANGDOCK),
    ] {
        assert_eq!(
            serde_json::to_value(kit_request(provider).unwrap()).unwrap(),
            recorded(raw)["input"],
            "{provider}"
        );
    }
    assert!(kit_request("codex-cli").is_none());
}

#[test]
fn openai_catalogs_keep_text_models_with_kit_reasoning_modes() {
    let models = catalog("openai", OPENAI);

    assert_eq!(
        ids(&models),
        ["gpt-4.1-mini", "gpt-5.4-mini", "gpt-5.6-sol"]
    );
    let sol = find(&models, "gpt-5.6-sol");
    assert_eq!(sol.label, None);
    assert_eq!(sol.release_date.as_deref(), Some("2026-09-21"));
    assert_eq!(sol.capabilities.reasoning, Some(true));
    assert_eq!(
        sol.capabilities.reasoning_modes.as_deref(),
        Some(
            ["low", "medium", "high", "xhigh", "max"]
                .map(String::from)
                .as_slice()
        )
    );
    assert_eq!(sol.capabilities.image_input, Some(true));
    assert_eq!(sol.capabilities.tool_use, Some(true));
    assert_eq!(sol.capabilities.supported_image_media_types, None);
    assert!(sol.recommended_for.is_empty());
    let mini = find(&models, "gpt-4.1-mini");
    assert_eq!(mini.capabilities.reasoning, Some(false));
    assert_eq!(mini.capabilities.reasoning_modes, None);
}

#[test]
fn anthropic_and_google_catalogs_keep_labels_limits_and_image_types() {
    let anthropic = catalog("anthropic", ANTHROPIC);
    assert_eq!(ids(&anthropic), ["claude-haiku-4-5", "claude-sonnet-5"]);
    assert_eq!(
        find(&anthropic, "claude-haiku-4-5").recommended_for,
        ["fast", "cheap", "vision"]
    );
    let sonnet = find(&anthropic, "claude-sonnet-5");
    assert_eq!(sonnet.label.as_deref(), Some("Claude Sonnet 5"));
    assert_eq!(sonnet.recommended_for, ["coding", "fast", "vision"]);
    assert_eq!(
        sonnet.capabilities.supported_image_media_types.as_deref(),
        Some(ANTHROPIC_IMAGE_MEDIA_TYPES.map(String::from).as_slice())
    );

    let google = catalog("google", GOOGLE);
    assert_eq!(ids(&google), ["gemini-3.5-flash"]);
    let flash = &google[0];
    assert_eq!(flash.capabilities.context_window_tokens, Some(1_048_576));
    assert_eq!(flash.capabilities.max_output_tokens, Some(65_536));
    assert_eq!(flash.recommended_for, ["coding", "vision"]);
    assert_eq!(
        flash.capabilities.reasoning_modes.as_deref(),
        Some(
            ["low", "medium", "high", "xhigh"]
                .map(String::from)
                .as_slice()
        )
    );
}

#[test]
fn langdock_catalogs_list_every_family_from_the_kit() {
    let models = catalog("langdock", LANGDOCK);

    assert_eq!(
        ids(&models),
        ["claude-sonnet-5", "gpt-5.5", "mistral-large-2512"]
    );
    assert_eq!(find(&models, "gpt-5.5").label.as_deref(), Some("GPT-5.5"));
    assert_eq!(find(&models, "gpt-5.5").recommended_for, ["coding"]);
    assert!(find(&models, "mistral-large-2512")
        .recommended_for
        .is_empty());
}

#[test]
fn kit_failures_become_retry_aware_discovery_errors() {
    let failure = |code: &str, status: Option<u16>| AiKitFailure {
        code: code.to_string(),
        message: "The provider returned no models.".to_string(),
        uncertain: false,
        status,
        request_id: None,
    };
    for (code, status, expected) in [
        (
            "invalid_key",
            Some(401),
            "Provider model discovery returned HTTP 401.",
        ),
        (
            "rate_limited",
            Some(429),
            "Provider model discovery returned HTTP 429.",
        ),
        ("timeout", None, "Provider model discovery timed out."),
        (
            "unreachable",
            None,
            "Provider model discovery failed before a response was received.",
        ),
        (
            "invalid_output",
            None,
            "Provider model discovery failed: The provider returned no models.",
        ),
    ] {
        assert_eq!(
            runtime_models("openai", Err(failure(code, status))).unwrap_err(),
            expected
        );
    }
    assert!(!super::super::is_retryable_provider_error(
        "Provider model discovery returned HTTP 401."
    ));
    assert!(super::super::is_retryable_provider_error(
        "Provider model discovery returned HTTP 429."
    ));
}
