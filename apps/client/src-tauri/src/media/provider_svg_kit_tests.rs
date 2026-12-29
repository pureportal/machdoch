use super::*;
use crate::media::MediaRunPlanSnapshot;

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

fn recorded(raw: &str) -> Value {
    serde_json::from_str(raw).unwrap()
}

fn svg_request(model_id: &str, mode: &str) -> GenerateMediaSvgRequest {
    GenerateMediaSvgRequest {
        schema_version: 1,
        run_id: "run-1".to_string(),
        flow_id: "flow-1".to_string(),
        flow_revision_id: "revision:svg-kit".to_string(),
        flow_name: "SVG kit".to_string(),
        plan_id: "plan-1".to_string(),
        prompt: "A blue tile".to_string(),
        model_id: model_id.to_string(),
        image_model_id: None,
        model_label: "SVG".to_string(),
        output_count: 1,
        candidate_count: 2,
        diagnostic_count: 0,
        aspect_ratio: "1:1".to_string(),
        model_policy: "quality".to_string(),
        transparent_background: false,
        mode: mode.to_string(),
        auto_crop: true,
        target_size: 2_048,
        style: "illustration".to_string(),
        text_policy: "avoid".to_string(),
        critic_enabled: false,
        reference_images: Vec::new(),
        allow_remote_upload: true,
        plan_snapshot: MediaRunPlanSnapshot {
            schema_version: 1,
            plan_id: "plan-1".to_string(),
            flow_id: "flow-1".to_string(),
            flow_fingerprint: "fingerprint".to_string(),
            compiled_at: "2026-12-22T10:00:00Z".to_string(),
            nodes: Vec::new(),
            steps: Vec::new(),
        },
    }
}

fn vectorization_plan() -> SvgReferencePlan {
    SvgReferencePlan {
        sources: vec![PreparedSvgReference {
            asset_id: "asset-1".to_string(),
            role: "source".to_string(),
            influence: 1.0,
            source_digest: "source".to_string(),
            upload_digest: "upload".to_string(),
            upload_byte_size: PNG_SIGNATURE.len() as u64,
            width: 1_200,
            height: 800,
            upload_bytes: PNG_SIGNATURE.to_vec(),
        }],
        upload_bytes: PNG_SIGNATURE.len() as u64,
    }
}

fn kit_value(request: &AiKitRequest) -> Value {
    serde_json::to_value(request).unwrap()
}

#[test]
fn svg_requests_match_the_recorded_kit_requests() {
    let empty = SvgReferencePlan::default();
    assert_eq!(
        kit_value(&quiver_request(
            &svg_request("quiver:arrow-1.1-max", "generate"),
            &empty
        )),
        recorded(include_str!(
            "../../../src/core/__test__/fixtures/ai-kit/image-quiver.json"
        ))["input"]
    );
    assert_eq!(
        kit_value(&recraft_request(&svg_request(
            "recraft:recraftv4_1_pro_vector",
            "generate"
        ))),
        recorded(include_str!(
            "../../../src/core/__test__/fixtures/ai-kit/image-recraft.json"
        ))["input"]
    );
    let plan = vectorization_plan();
    assert_eq!(
        kit_value(
            &quiver_vectorize_request(&svg_request("quiver:arrow-1.1", "vectorize"), &plan)
                .unwrap()
        ),
        recorded(include_str!(
            "../../../src/core/__test__/fixtures/ai-kit/vectorize-quiver.json"
        ))["input"]
    );
    assert_eq!(
        kit_value(&recraft_vectorize_request(&plan).unwrap()),
        recorded(include_str!(
            "../../../src/core/__test__/fixtures/ai-kit/vectorize-recraft.json"
        ))["input"]
    );
}

#[test]
fn vectorization_without_a_source_is_rejected_before_dispatch() {
    let empty = SvgReferencePlan::default();
    let failure = quiver_vectorize_request(&svg_request("quiver:arrow-1.1", "vectorize"), &empty)
        .unwrap_err();
    assert!(!failure.acceptance_unknown);
    assert!(failure.diagnostic.contains("one source image"));
    assert!(recraft_vectorize_request(&empty).is_err());
}

#[test]
fn recorded_kit_results_become_svg_candidates_with_credits() {
    let quiver = recorded(include_str!(
        "../../../src/core/__test__/fixtures/ai-kit/image-quiver.json"
    ));
    let batch = svg_batch(Ok(quiver["output"]["result"].clone()), "Quiver").unwrap();
    assert_eq!(batch.candidates.len(), 2);
    assert!(batch.candidates.iter().all(|svg| svg.starts_with(b"<svg")));
    assert_eq!(batch.provider_request_id.as_deref(), Some("req_quiver_svg"));
    assert_eq!(batch.provider_credits, Some(4));
    let recraft = recorded(include_str!(
        "../../../src/core/__test__/fixtures/ai-kit/vectorize-recraft.json"
    ));
    let batch = svg_batch(Ok(recraft["output"]["result"].clone()), "Recraft").unwrap();
    assert_eq!(batch.candidates.len(), 1);
    assert_eq!(batch.provider_request_id, None);
    assert_eq!(batch.provider_credits, None);
}

#[test]
fn kit_failures_keep_acceptance_uncertainty_and_request_ids() {
    let rejected = svg_batch(
        Err(AiKitFailure {
            code: "invalid_request".into(),
            message: "prompt rejected".into(),
            uncertain: false,
            status: Some(400),
            request_id: Some("req_rejected".into()),
        }),
        "Quiver",
    )
    .unwrap_err();
    assert!(!rejected.acceptance_unknown);
    assert_eq!(
        rejected.diagnostic,
        "Quiver returned HTTP 400: prompt rejected"
    );
    assert_eq!(
        rejected.provider_request_id.as_deref(),
        Some("req_rejected")
    );
    let interrupted = svg_batch(
        Err(AiKitFailure {
            code: "network".into(),
            message: "connection reset".into(),
            uncertain: true,
            status: None,
            request_id: None,
        }),
        "Recraft",
    )
    .unwrap_err();
    assert!(interrupted.acceptance_unknown);
    assert_eq!(interrupted.diagnostic, "Recraft failed: connection reset");
    let empty = svg_batch(
        Ok(json!({"images": [{"mediaType": "image/png", "data": "iVBORw0KGgo="}], "requestId": "req_empty"})),
        "Quiver",
    )
    .unwrap_err();
    assert!(empty.acceptance_unknown);
    assert_eq!(empty.provider_request_id.as_deref(), Some("req_empty"));
}
