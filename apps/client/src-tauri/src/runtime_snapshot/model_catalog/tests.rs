#[cfg(test)]
mod model_catalog_parser_tests {
    use super::super::{
        claude_cli::{
            parse_claude_cli_initialize_output, parse_claude_cli_model_catalog,
            CLAUDE_CLI_DISCOVERY_ARGS,
        },
        codex_cli::{
            apply_codex_cli_features, parse_codex_cli_features, parse_codex_cli_model_catalog,
        },
        copilot_cli::create_copilot_cli_runtime_model,
    };

    fn string_values(values: Option<&[String]>) -> Option<Vec<&str>> {
        values.map(|entries| entries.iter().map(String::as_str).collect())
    }

    #[test]
    fn codex_cli_model_catalog_keeps_the_cli_priority_order_and_features() {
        let raw = serde_json::json!({
            "models": [
                { "slug": "gpt-5.6-luna", "priority": 9, "multi_agent_version": "v1" },
                { "slug": "gpt-6-astra", "priority": 2, "multi_agent_version": "v2" },
                { "slug": "gpt-reserve", "priority": 4, "visibility": "hide" },
                { "slug": "gpt-6.1-sol", "priority": 1, "multi_agent_version": "v2" },
                { "slug": "gpt-6-luna", "priority": 5 },
                { "slug": "gpt-5.3-codex-spark" }
            ]
        })
        .to_string();
        let mut models = parse_codex_cli_model_catalog(&raw).expect("models should parse");

        assert_eq!(
            models
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            vec![
                "gpt-6.1-sol",
                "gpt-6-astra",
                "gpt-6-luna",
                "gpt-5.6-luna",
                "gpt-5.3-codex-spark"
            ]
        );

        let features = parse_codex_cli_features(
            "goals                                    stable             true\n\
             multi_agent                              stable             true\n\
             multi_agent_mode                         removed            false\n\
             fast_mode                                stable             false\n",
        );
        assert_eq!(features, vec!["goals", "multi_agent", "fast_mode"]);
        apply_codex_cli_features(&mut models, Some(&features));
        assert!(models
            .iter()
            .all(|model| model.capabilities.native_goal == Some(true)));
        assert_eq!(
            models
                .iter()
                .map(|model| model.capabilities.native_subagents)
                .collect::<Vec<_>>(),
            vec![Some(true), Some(true), Some(false), Some(true), Some(false)]
        );

        apply_codex_cli_features(&mut models, Some(&["goals".to_string()]));
        assert!(models
            .iter()
            .all(|model| model.capabilities.native_subagents == Some(false)));

        apply_codex_cli_features(&mut models, None);
        assert!(models.iter().all(|model| {
            model.capabilities.native_goal.is_none()
                && model.capabilities.native_subagents.is_none()
        }));
    }

    #[test]
    fn codex_cli_model_catalog_reports_the_fast_service_tier() {
        let raw = serde_json::json!({
            "models": [
                { "slug": "gpt-6.1-sol", "priority": 1, "service_tiers": [{ "id": "priority", "name": "Fast" }] },
                { "slug": "gpt-6-astra", "priority": 2, "serviceTiers": [{ "id": "priority", "name": "Fast" }] },
                { "slug": "gpt-6-luna", "priority": 3, "service_tiers": [] },
                { "slug": "gpt-5.3-codex-spark", "priority": 4 }
            ]
        })
        .to_string();
        let models = parse_codex_cli_model_catalog(&raw).expect("models should parse");

        assert_eq!(
            models
                .iter()
                .map(|model| model.capabilities.fast_mode)
                .collect::<Vec<_>>(),
            vec![Some(true), Some(true), Some(false), None]
        );
    }

    #[test]
    fn claude_cli_discovery_runs_bare_so_it_cannot_refresh_the_saved_login() {
        assert!(CLAUDE_CLI_DISCOVERY_ARGS.contains(&"--bare"));
    }

    #[test]
    fn claude_cli_model_catalog_reports_fast_mode_support() {
        let models = parse_claude_cli_model_catalog(&serde_json::json!([
            { "value": "opus", "displayName": "Opus 5.5", "supportsFastMode": true },
            { "value": "haiku", "displayName": "Haiku 5.5", "supportsFastMode": false },
            { "value": "sonnet", "displayName": "Sonnet 5.5" }
        ]))
        .expect("models should parse");

        assert_eq!(
            models
                .iter()
                .map(|model| model.capabilities.fast_mode)
                .collect::<Vec<_>>(),
            vec![Some(true), Some(false), None]
        );
    }

    #[test]
    fn codex_cli_model_catalog_parser_uses_catalog_availability() {
        let raw = r#"
        {
            "models": [
                {
                    "slug": "gpt-6-astra",
                    "display_name": "GPT-6-Astra",
                    "visibility": "list"
                },
                { "slug": "gpt-5.5", "display_name": "GPT-5.5" },
                {
                    "slug": "gpt-5.6-sol",
                    "display_name": "GPT-5.6 Sol",
                    "input_modalities": ["text", "image"],
                    "context_window": 400000,
                    "max_context_window": 1050000,
                    "maxOutputTokens": 128000,
                    "supportsComputerUse": true,
                    "supported_reasoning_levels": [
                        { "effort": "none", "description": "No reasoning" },
                        { "effort": "low", "description": "Low" },
                        { "effort": "medium", "description": "Medium" },
                        { "effort": "high", "description": "High" },
                        { "effort": "xhigh", "description": "Extra high" },
                        { "effort": "max", "description": "Maximum" }
                    ],
                    "default_reasoning_level": "medium"
                },
                { "slug": "gpt-5.6-terra", "display_name": "GPT-5.6 Terra" },
                { "slug": "gpt-5.6-luna", "display_name": "GPT-5.6 Luna" },
                { "slug": "gpt-5.3-codex-spark", "display_name": "GPT-5.3 Codex Spark" },
                { "slug": "gpt-5.3-codex", "display_name": "GPT-5.3 Codex" },
                { "slug": "gpt-5.2", "display_name": "GPT-5.2" },
                { "slug": "gpt-5.1", "display_name": "GPT-5.1", "status": "deprecated" },
                { "slug": "gpt-5.7", "display_name": "GPT-5.7", "visibility": "hide" },
                {
                    "slug": "future-coding-model",
                    "display_name": "Future Coding Model",
                    "visibility": "list"
                },
                { "slug": "gpt-reserve", "display_name": "GPT Reserve", "visibility": "hide" },
                { "slug": "codex-auto-review", "display_name": "Codex Auto Review", "visibility": "hide" }
            ]
        }
        "#;
        let models = parse_codex_cli_model_catalog(raw)
            .expect("Codex CLI catalog should include supported model IDs");
        let model_ids = models
            .iter()
            .map(|model| model.id.as_str())
            .collect::<Vec<_>>();

        assert_eq!(
            model_ids,
            vec![
                "future-coding-model",
                "gpt-5.2",
                "gpt-5.3-codex",
                "gpt-5.3-codex-spark",
                "gpt-5.5",
                "gpt-5.6-luna",
                "gpt-5.6-sol",
                "gpt-5.6-terra",
                "gpt-6-astra"
            ]
        );
        let sol = models
            .iter()
            .find(|model| model.id == "gpt-5.6-sol")
            .expect("Sol metadata should be present");
        assert_eq!(sol.capabilities.image_input, Some(true));
        assert_eq!(sol.capabilities.computer_use, Some(true));
        assert_eq!(sol.capabilities.context_window_tokens, Some(400_000));
        assert_eq!(sol.capabilities.long_context_window_tokens, Some(1_050_000));
        assert_eq!(sol.capabilities.max_output_tokens, Some(128_000));
        assert_eq!(
            string_values(sol.capabilities.reasoning_modes.as_deref()),
            Some(vec![
                "default", "none", "low", "medium", "high", "xhigh", "max"
            ])
        );
        assert_eq!(
            sol.capabilities.default_reasoning_mode.as_deref(),
            Some("medium")
        );
        assert_eq!(
            models
                .iter()
                .find(|model| model.id == "gpt-5.6-terra")
                .and_then(|model| model.capabilities.image_input),
            None
        );
    }

    #[test]
    fn codex_cli_model_catalog_maps_persistent_reasoning_to_aeon() {
        let raw = r#"
        {
            "models": [
                {
                    "slug": "gpt-6-astra",
                    "display_name": "GPT-6 Astra",
                    "supported_reasoning_levels": [
                        { "effort": "low", "description": "Low" },
                        { "effort": "medium", "description": "Medium" },
                        { "effort": "high", "description": "High" },
                        { "effort": "xhigh", "description": "Extra high" },
                        { "effort": "max", "description": "Maximum" },
                        { "effort": "ultra", "description": "Ultra" },
                        { "effort": "persistent", "description": "Persistent" }
                    ],
                    "default_reasoning_level": "persistent"
                }
            ]
        }
        "#;
        let models = parse_codex_cli_model_catalog(raw)
            .expect("Codex CLI persistent reasoning metadata should parse");
        let astra = models
            .iter()
            .find(|model| model.id == "gpt-6-astra")
            .expect("Astra metadata should be present");

        assert_eq!(
            string_values(astra.capabilities.reasoning_modes.as_deref()),
            Some(vec![
                "default", "low", "medium", "high", "xhigh", "max", "ultra", "aeon"
            ])
        );
        assert_eq!(
            astra.capabilities.default_reasoning_mode.as_deref(),
            Some("aeon")
        );
    }

    #[test]
    fn copilot_sdk_models_list_accepts_protocol_v4_payload() {
        let models: Vec<github_copilot_sdk::Model> = serde_json::from_value(serde_json::json!([
            {
                "id": "auto",
                "name": "Auto",
                "capabilities": {},
                "provider": { "id": "copilot", "label": "GitHub Copilot", "kind": "copilot" },
                "billing": {}
            },
            {
                "id": "claude-sonnet-5.5",
                "name": "Claude Sonnet 5.5",
                "capabilities": {
                    "family": "claude-sonnet-5.5",
                    "limits": {
                        "max_context_window_tokens": 1000000,
                        "max_non_streaming_output_tokens": 16000,
                        "max_output_tokens": 128000,
                        "max_prompt_tokens": 936000,
                        "vision": {
                            "max_prompt_image_size": 3145728,
                            "max_prompt_images": 5,
                            "supported_media_types": ["image/jpeg", "image/png"]
                        }
                    },
                    "object": "model_capabilities",
                    "supports": {
                        "adaptive_thinking": "adaptive_only",
                        "parallel_tool_calls": true,
                        "reasoning_effort": ["low", "medium", "high", "xhigh", "max"],
                        "streaming": true,
                        "structured_outputs": true,
                        "tool_calls": true,
                        "vision": true,
                        "reasoningEffort": true
                    },
                    "tokenizer": "o200k_base",
                    "type": "chat"
                },
                "provider": { "id": "copilot", "label": "GitHub Copilot", "kind": "copilot" },
                "policy": { "state": "enabled", "terms": "" },
                "supportedReasoningEfforts": ["low", "medium", "high", "xhigh", "max"],
                "billing": {
                    "tokenPrices": {
                        "inputPrice": 200,
                        "outputPrice": 1000,
                        "maxPromptTokens": 200000,
                        "longContext": { "maxPromptTokens": 936000 }
                    }
                },
                "vendor": "Anthropic",
                "modelPickerCategory": "versatile",
                "modelPickerPriceCategory": "medium"
            }
        ]))
        .expect("Copilot protocol v4 models.list payload should deserialize");
        let runtime_models = models
            .iter()
            .filter_map(create_copilot_cli_runtime_model)
            .collect::<Vec<_>>();

        assert_eq!(
            runtime_models
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            vec!["auto", "claude-sonnet-5.5"]
        );
        let sonnet = &runtime_models[1];
        assert_eq!(sonnet.capabilities.image_input, Some(true));
        assert_eq!(sonnet.capabilities.context_window_tokens, Some(1_000_000));
        assert_eq!(
            string_values(sonnet.capabilities.reasoning_modes.as_deref()),
            Some(vec!["default", "low", "medium", "high", "xhigh", "max"])
        );
    }

    #[test]
    fn copilot_sdk_model_conversion_preserves_live_metadata() {
        let model = serde_json::from_value(serde_json::json!({
            "id": "mai-code-1-flash",
            "name": "MAI-Code-1-Flash",
            "capabilities": {
                "supports": {
                    "reasoningEffort": true,
                    "vision": true
                },
                "limits": {
                    "max_context_window_tokens": 200000,
                    "max_output_tokens": 32000,
                    "vision": {
                        "max_prompt_image_size": 20971520,
                        "max_prompt_images": 5,
                        "supported_media_types": ["image/png", "image/jpeg"]
                    }
                }
            },
            "billing": {
                "tokenPrices": {
                    "maxPromptTokens": 168000,
                    "longContext": {
                        "maxPromptTokens": 968000
                    }
                }
            },
            "defaultReasoningEffort": "low",
            "supportedReasoningEfforts": ["none", "minimal", "low", "high"]
        }))
        .expect("Copilot SDK model fixture should deserialize");
        let runtime_model =
            create_copilot_cli_runtime_model(&model).expect("Copilot SDK model should convert");

        assert_eq!(runtime_model.id, "mai-code-1-flash");
        assert_eq!(runtime_model.label.as_deref(), Some("MAI-Code-1-Flash"));
        assert_eq!(runtime_model.source, "provider-sdk");
        assert_eq!(runtime_model.capabilities.image_input, Some(true));
        assert_eq!(
            runtime_model.capabilities.context_window_tokens,
            Some(200000)
        );
        assert_eq!(runtime_model.capabilities.max_output_tokens, Some(32000));
        assert_eq!(
            runtime_model.capabilities.long_context_window_tokens,
            Some(1_000_000)
        );
        assert_eq!(
            string_values(runtime_model.capabilities.reasoning_modes.as_deref()),
            Some(vec!["default", "none", "minimal", "low", "high"])
        );
        assert_eq!(
            runtime_model.capabilities.default_reasoning_mode.as_deref(),
            Some("low")
        );
        assert_eq!(
            runtime_model
                .capabilities
                .supported_image_media_types
                .as_deref(),
            Some(["image/png".to_string(), "image/jpeg".to_string()].as_slice())
        );
    }

    #[test]
    fn claude_cli_initialize_output_lists_the_cli_model_picker() {
        let all_efforts = ["low", "medium", "high", "xhigh", "max"];
        let response = serde_json::json!({
            "type": "control_response",
            "response": {
                "subtype": "success",
                "request_id": "machdoch-model-catalog",
                "response": {
                    "commands": [{ "name": "goal" }, { "name": "effort" }],
                    "agents": [{ "name": "Explore" }],
                    "models": [
                        { "value": "default", "resolvedModel": "claude-opus-5-5", "displayName": "Default (recommended)", "supportsEffort": true, "supportedEffortLevels": all_efforts },
                        { "value": "opus", "resolvedModel": "claude-opus-5-5", "displayName": "Opus 5.5", "supportsEffort": true, "supportedEffortLevels": all_efforts },
                        { "value": "fable", "resolvedModel": "claude-fable-5-1", "displayName": "Fable 5.1", "supportsEffort": true, "supportedEffortLevels": all_efforts },
                        { "value": "sonnet", "resolvedModel": "claude-sonnet-5-5", "displayName": "Sonnet 5.5", "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high", "ultra"] },
                        { "value": "haiku", "resolvedModel": "claude-haiku-5-5", "displayName": "Haiku 5.5" },
                        { "value": "claude-opus-4-6", "displayName": "Opus 4.6", "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high", "max"] },
                        { "value": "claude-opus-4-1", "displayName": "Opus 4.1", "disabled": true }
                    ]
                }
            }
        });
        // The CLI writes one JSON message per line, after any startup events.
        let stdout = format!("{{\"type\":\"system\",\"subtype\":\"hook_started\"}}\n{response}\n");
        let stdout = stdout.as_str();
        let models = parse_claude_cli_initialize_output(stdout, true).expect("models should parse");

        assert_eq!(
            models
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            vec![
                "default",
                "opus",
                "fable",
                "sonnet",
                "haiku",
                "claude-opus-4-6"
            ]
        );
        assert_eq!(models[1].label.as_deref(), Some("Opus 5.5"));
        assert_eq!(models[2].label.as_deref(), Some("Fable 5.1"));
        assert_eq!(
            string_values(models[1].capabilities.reasoning_modes.as_deref()),
            Some(vec!["default", "low", "medium", "high", "xhigh", "max"])
        );
        assert_eq!(
            string_values(models[3].capabilities.reasoning_modes.as_deref()),
            Some(vec!["default", "low", "medium", "high"])
        );
        assert_eq!(
            string_values(models[4].capabilities.reasoning_modes.as_deref()),
            Some(vec!["default"])
        );
        assert_eq!(models[4].capabilities.reasoning, Some(false));
        assert!(models[4].recommended_for.contains(&"cheap".to_string()));
        assert!(models.iter().all(|model| {
            model.capabilities.image_input == Some(true)
                && string_values(model.capabilities.supported_image_media_types.as_deref())
                    == Some(vec!["image/gif", "image/jpeg", "image/png", "image/webp"])
        }));
        assert!(models
            .iter()
            .all(|model| model.capabilities.long_context_window_tokens.is_none()));
        assert!(models.iter().all(|model| {
            model.capabilities.native_subagents == Some(true)
                && model.capabilities.native_goal == Some(true)
        }));

        let models =
            parse_claude_cli_initialize_output(stdout, false).expect("models should parse");
        assert_eq!(models[0].capabilities.native_subagents, Some(false));
    }

    #[test]
    fn claude_cli_model_catalog_folds_1m_rows_into_long_context_tiers() {
        let models = parse_claude_cli_model_catalog(&serde_json::json!([
            { "value": "opus", "displayName": "Opus 5.5" },
            { "value": "opus[1m]", "displayName": "Opus 5.5 (1M context)" },
            { "value": "sonnet", "displayName": "Sonnet 5.5" },
            { "value": "claude-sonnet-4-6[1m]", "displayName": "Sonnet 4.6 (1M context)" }
        ]))
        .expect("models should parse");

        assert_eq!(
            models
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            vec!["opus", "sonnet", "claude-sonnet-4-6[1m]"]
        );
        assert_eq!(
            models[0].capabilities.long_context_window_tokens,
            Some(1_000_000)
        );
        assert_eq!(models[1].capabilities.long_context_window_tokens, None);
        assert_eq!(
            models[2].capabilities.context_window_tokens,
            Some(1_000_000)
        );
    }

    #[test]
    fn claude_cli_initialize_output_reports_missing_or_rejected_responses() {
        let rejected = r#"{"type":"control_response","response":{"subtype":"error","request_id":"machdoch-model-catalog","error":"Unknown request"}}"#;
        let error = parse_claude_cli_initialize_output(rejected, true).unwrap_err();
        assert!(error.contains("Unknown request"), "{error}");

        let error = parse_claude_cli_initialize_output("not json\n", true).unwrap_err();
        assert!(error.contains("did not answer"), "{error}");

        let empty = r#"{"type":"control_response","response":{"subtype":"success","request_id":"machdoch-model-catalog","response":{"models":[]}}}"#;
        assert!(parse_claude_cli_initialize_output(empty, true).is_err());

        let older_cli = r#"{"type":"control_response","response":{"subtype":"success","request_id":"machdoch-model-catalog","response":{"models":[{"value":"sonnet","displayName":"Sonnet"}]}}}"#;
        let models = parse_claude_cli_initialize_output(older_cli, true).unwrap();
        assert_eq!(models[0].capabilities.native_subagents, Some(false));
        assert_eq!(models[0].capabilities.native_goal, Some(false));
    }

    #[test]
    fn copilot_sdk_model_conversion_ignores_contradictory_reasoning_defaults() {
        let model = serde_json::from_value(serde_json::json!({
            "id": "non-reasoning-model",
            "name": "Non-reasoning model",
            "capabilities": {
                "supports": {
                    "reasoningEffort": false,
                    "vision": false
                }
            },
            "defaultReasoningEffort": "high",
            "supportedReasoningEfforts": ["high"]
        }))
        .expect("Copilot SDK model fixture should deserialize");
        let runtime_model =
            create_copilot_cli_runtime_model(&model).expect("Copilot SDK model should convert");

        assert_eq!(
            string_values(runtime_model.capabilities.reasoning_modes.as_deref()),
            Some(vec!["default"])
        );
        assert_eq!(runtime_model.capabilities.default_reasoning_mode, None);
    }

    #[test]
    fn copilot_sdk_model_conversion_ignores_zero_token_limits() {
        let model = serde_json::from_value(serde_json::json!({
            "id": "zero-limit-model",
            "name": "Zero limit model",
            "capabilities": {
                "limits": {
                    "max_context_window_tokens": 0,
                    "max_output_tokens": 0
                }
            },
            "billing": {
                "tokenPrices": {
                    "maxPromptTokens": 0,
                    "longContext": { "maxPromptTokens": 0 }
                }
            }
        }))
        .expect("Copilot SDK model fixture should deserialize");
        let runtime_model =
            create_copilot_cli_runtime_model(&model).expect("Copilot SDK model should convert");

        assert_eq!(runtime_model.capabilities.context_window_tokens, None);
        assert_eq!(runtime_model.capabilities.long_context_window_tokens, None);
        assert_eq!(runtime_model.capabilities.max_output_tokens, None);
    }
}
