use super::*;
use crate::media::{
    flow::{RemoteImageEditFlowPlan, RemoteImageEditSource},
    subject_cutout, MediaImageOutputBranch, MediaRunPlanNodeSnapshot, MediaRunPlanSnapshot,
    MediaRunPlanStepSnapshot,
};

fn request() -> GenerateMediaImagesRequest {
    GenerateMediaImagesRequest {
        image_layout: None,
        layout_method: None,
        schema_version: 1,
        run_id: "run:test".to_string(),
        flow_id: "flow:test".to_string(),
        flow_revision_id: "revision:test".to_string(),
        flow_name: "Test flow".to_string(),
        plan_id: "plan:test".to_string(),
        prompt: "A precise architectural model".to_string(),
        model_id: "openai:gpt-image-2.5-sunburst".to_string(),
        model_label: "GPT Image 2.5 Sunburst".to_string(),
        output_count: 3,
        diagnostic_count: 0,
        aspect_ratio: "16:9".to_string(),
        output_format: "webp".to_string(),
        model_policy: "quality".to_string(),
        model_addons: Vec::new(),
        sampling: Default::default(),
        transparent_background: false,
        subject_cutout_model_priority: Vec::new(),
        negative_prompt: String::new(),
        reference_images: Vec::new(),
        base_image_asset_id: None,
        edit_mask: None,
        pose_image_asset_id: None,
        control_net: None,
        pose_strength: None,
        pose_start: None,
        pose_end: None,
        seed: None,
        edit_strength: None,
        mask_strength: None,
        require_chroma_background: false,
        memory_profile: Some("auto".to_string()),
        output_branches: vec![MediaImageOutputBranch {
            id: "generate".to_string(),
            output_node_id: "generate".to_string(),
            format: "webp".to_string(),
            quality: 95,
            jpeg_background: "#ffffff".to_string(),
            operations: Vec::new(),
        }],
        plan_snapshot: MediaRunPlanSnapshot {
            schema_version: 1,
            plan_id: "plan:test".to_string(),
            flow_id: "flow:test".to_string(),
            flow_fingerprint: "digest".to_string(),
            compiled_at: "2026-07-14T00:00:00.000Z".to_string(),
            nodes: vec![MediaRunPlanNodeSnapshot {
                id: "generate".to_string(),
                r#type: "task.generate-image".to_string(),
                label: "Generate".to_string(),
                layer: "task".to_string(),
            }],
            steps: vec![MediaRunPlanStepSnapshot {
                id: "provider.generate".to_string(),
                source_node_id: "generate".to_string(),
                kind: "provider-request".to_string(),
                label: "Generate".to_string(),
                target: "remote".to_string(),
                cacheable: false,
                side_effect: None,
                review: None,
            }],
        },
    }
}

#[test]
fn maps_gpt_image_2_request_without_hidden_shape_conversion() {
    let request = request();
    let mapped = serde_json::to_value(billed_request(&request)).unwrap();
    assert_eq!(
        mapped,
        json!({
            "model": "gpt-image-2.5-sunburst-2026-09-08",
            "prompt": "A precise architectural model",
            "n": 3,
            "size": "1536x864",
            "quality": "high",
            "output_format": "webp",
            "background": "opaque"
        })
    );
    assert_eq!(image_size("4:5"), "1024x1280");
    assert_eq!(image_size("9:16"), "864x1536");
    assert_eq!(image_quality("fast"), "low");
    assert_eq!(image_quality("balanced"), "medium");
}

#[test]
fn rejects_model_addons_before_openai_submission() {
    let mut request = request();
    request.model_addons = vec![crate::media::MediaModelAddonSelection::Lora {
        addon_id: "addon:lora:test".to_string(),
        enabled: true,
        model_strength: 1.0,
        text_encoder_strength: None,
        denoising_schedule: None,
    }];

    assert!(request
        .validate()
        .expect_err("OpenAI add-ons must be rejected")
        .contains("does not accept LoRA"));
}

#[test]
fn transparent_output_keeps_the_user_prompt_and_changes_the_replay_digest() {
    let opaque = request();
    let mut transparent = opaque.clone();
    transparent.transparent_background = true;
    transparent.subject_cutout_model_priority = vec![
        subject_cutout::BIREFNET_MODEL_ID.to_string(),
        subject_cutout::BORDER_MATTE_MODEL_ID.to_string(),
    ];

    let mapped = serde_json::to_value(billed_request(&transparent)).unwrap();
    assert_eq!(mapped["background"], "opaque");
    assert_eq!(mapped["prompt"], opaque.prompt.as_str());
    assert_ne!(
        request_digest(&opaque).unwrap(),
        request_digest(&transparent).unwrap()
    );
}

#[test]
fn request_digest_is_replay_stable_and_covers_billed_parameters() {
    let original = request();
    let mut changed = original.clone();
    changed.output_count = 4;
    assert_eq!(
        request_digest(&original).unwrap(),
        request_digest(&original).unwrap()
    );
    assert_ne!(
        request_digest(&original).unwrap(),
        request_digest(&changed).unwrap()
    );
}

fn edit_plan() -> RemoteImageEditFlowPlan {
    RemoteImageEditFlowPlan {
        flow_id: "flow:edit".to_string(),
        flow_name: "Edit".to_string(),
        revision_id: "revision:edit".to_string(),
        prompt: "Place the subject in the base scene".to_string(),
        provider_prompt: "Place the subject in the base scene\n\nMachdoch reference guidance"
            .to_string(),
        task_node_id: "edit".to_string(),
        output_node_id: "output".to_string(),
        model_id: "openai:gpt-image-2.5-sunburst".to_string(),
        model_label: "GPT Image 2.5 Sunburst".to_string(),
        output_count: 2,
        aspect_ratio: "4:5".to_string(),
        output_format: "png".to_string(),
        model_policy: "balanced".to_string(),
        transparent_background: false,
        subject_cutout_model_priority: Vec::new(),
        edit_strength: 0.65,
        sources: vec![
            RemoteImageEditSource {
                node_id: "base".to_string(),
                asset_id: "asset:base".to_string(),
                role: "base".to_string(),
                influence: 1.0,
                source_digest: "a".repeat(64),
                upload_digest: "b".repeat(64),
                upload_byte_size: 12,
                upload_bytes: vec![1; 12],
                width: 64,
                height: 64,
            },
            RemoteImageEditSource {
                node_id: "style".to_string(),
                asset_id: "asset:style".to_string(),
                role: "style".to_string(),
                influence: 0.4,
                source_digest: "c".repeat(64),
                upload_digest: "d".repeat(64),
                upload_byte_size: 8,
                upload_bytes: vec![2; 8],
                width: 32,
                height: 32,
            },
        ],
        upload_bytes: 20,
    }
}

#[test]
fn maps_gpt_image_2_edit_without_unsupported_fidelity_or_private_bytes() {
    let plan = edit_plan();
    let mapped = serde_json::to_value(billed_edit_digest(&plan)).unwrap();
    assert_eq!(
        mapped,
        json!({
            "model": "gpt-image-2.5-sunburst-2026-09-08",
            "prompt": plan.provider_prompt.clone(),
            "n": 2,
            "size": "1024x1280",
            "quality": "medium",
            "output_format": "png",
            "background": "opaque",
            "images": [
                {"upload_digest": "b".repeat(64), "upload_byte_size": 12},
                {"upload_digest": "d".repeat(64), "upload_byte_size": 8}
            ]
        })
    );
    assert!(mapped.get("input_fidelity").is_none());
    assert!(!serde_json::to_string(&mapped)
        .unwrap()
        .contains("asset:base"));
    let policy = edit_policy_snapshot(&plan);
    assert_eq!(policy.upload_asset_count, 2);
    assert_eq!(policy.upload_bytes, 20);
    assert_eq!(policy.input_retention_seconds, None);
    assert_eq!(policy.output_retention_seconds, None);
}

#[test]
fn edit_digest_changes_with_ordered_upload_bytes_and_paid_output_count() {
    let original = edit_plan();
    let mut reordered = original.clone();
    reordered.sources.swap(0, 1);
    let mut more_outputs = original.clone();
    more_outputs.output_count = 3;
    assert_eq!(
        edit_request_digest(&original).unwrap(),
        edit_request_digest(&original).unwrap()
    );
    assert_ne!(
        edit_request_digest(&original).unwrap(),
        edit_request_digest(&reordered).unwrap()
    );
    assert_ne!(
        edit_request_digest(&original).unwrap(),
        edit_request_digest(&more_outputs).unwrap()
    );
}

const GENERATE_FIXTURE: &str =
    include_str!("../../../src/core/__test__/fixtures/ai-kit/image-openai-generate.json");
const EDIT_FIXTURE: &str =
    include_str!("../../../src/core/__test__/fixtures/ai-kit/image-openai-edit.json");

fn recorded(raw: &str) -> Value {
    serde_json::from_str(raw).unwrap()
}

fn rejection(failure: Result<DecodedImages, ImageGenerationFailure>) -> ImageGenerationFailure {
    match failure {
        Ok(_) => panic!("the kit answer must be rejected"),
        Err(failure) => failure,
    }
}

fn kit_failure_with(code: &str, uncertain: bool) -> AiKitFailure {
    AiKitFailure {
        code: code.to_string(),
        message: "The provider refused the request.".to_string(),
        uncertain,
        status: Some(429),
        request_id: Some("req_failed".to_string()),
    }
}

#[test]
fn generation_requests_match_the_recorded_kit_request() {
    let recorded = recorded(GENERATE_FIXTURE);
    let mut request = request();
    request.output_format = "png".to_string();

    assert_eq!(
        serde_json::to_value(generate_request(&request)).unwrap(),
        recorded["input"]
    );
    let decoded = match decode_images(
        Ok(recorded["output"]["result"].clone()),
        request.output_count,
    ) {
        Ok(decoded) => decoded,
        Err(failure) => panic!("{}", failure.diagnostic),
    };
    assert_eq!(decoded.images.len(), 3);
    assert!(decoded
        .images
        .iter()
        .all(|image| image.starts_with(b"\x89PNG")));
    assert_eq!(
        decoded.provider_request_id.as_deref(),
        Some("req_image_generate")
    );
}

#[test]
fn edit_requests_hand_each_source_to_the_kit_once() {
    let recorded = recorded(EDIT_FIXTURE);
    let mut plan = edit_plan();

    let request = edit_request(&mut plan);

    assert_eq!(serde_json::to_value(&request).unwrap(), recorded["input"]);
    assert!(plan
        .sources
        .iter()
        .all(|source| source.upload_bytes.is_empty()));
    let decoded = match decode_images(Ok(recorded["output"]["result"].clone()), plan.output_count) {
        Ok(decoded) => decoded,
        Err(failure) => panic!("{}", failure.diagnostic),
    };
    assert_eq!(decoded.images.len(), 2);
    assert_eq!(
        decoded.provider_request_id.as_deref(),
        Some("req_image_edit")
    );
}

#[test]
fn kit_failures_keep_paid_acceptance_uncertainty() {
    let rejected = rejection(decode_images(
        Err(kit_failure_with("invalid_key", false)),
        1,
    ));
    assert!(!rejected.acceptance_unknown);
    assert_eq!(
        rejected.diagnostic,
        "OpenAI provider rejected the image request: 429: The provider refused the request."
    );
    assert_eq!(rejected.provider_request_id.as_deref(), Some("req_failed"));

    let quota = rejection(decode_images(
        Err(kit_failure_with("quota_exceeded", false)),
        1,
    ));
    assert!(!quota.acceptance_unknown);
    assert!(quota
        .diagnostic
        .starts_with("OpenAI provider quota exceeded: "));

    let unknown = rejection(decode_images(
        Err(kit_failure_with("provider_error", true)),
        1,
    ));
    assert!(unknown.acceptance_unknown);
    assert!(unknown.diagnostic.starts_with(
        "OpenAI request acceptance is unknown; retry could create a duplicate provider charge: "
    ));

    let short = rejection(decode_images(
        Ok(
            json!({"images": [{"mediaType": "image/png", "data": "AQ=="}], "requestId": "req_short"}),
        ),
        2,
    ));
    assert!(short.acceptance_unknown);
    assert_eq!(short.provider_request_id.as_deref(), Some("req_short"));
    assert!(short.diagnostic.contains("received 1 after requesting 2"));
}
