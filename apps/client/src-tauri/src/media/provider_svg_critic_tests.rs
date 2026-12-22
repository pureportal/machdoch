use super::*;
use serde_json::json;

const REPAIR_FIXTURE: &str =
    include_str!("../../../src/core/__test__/fixtures/ai-kit/svg-critic-repair.json");
const VERIFY_FIXTURE: &str =
    include_str!("../../../src/core/__test__/fixtures/ai-kit/svg-critic-verify.json");
const CANDIDATE_SVG: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="#1d4ed8"/></svg>"##;

fn fixture(raw: &str) -> Value {
    serde_json::from_str(raw).unwrap()
}

fn candidate() -> EvaluatedCandidate {
    evaluate_candidate(CANDIDATE_SVG.to_vec(), 0).unwrap()
}

fn with_recorded_content(request: &ai_kit::AiKitRequest, recorded: &Value) -> Value {
    let mut sent = serde_json::to_value(request).unwrap();
    sent["request"]["prompt"] = recorded["input"]["request"]["prompt"].clone();
    let images = sent["request"]["images"].as_array_mut().unwrap();
    for (image, recorded_image) in images
        .iter_mut()
        .zip(recorded["input"]["request"]["images"].as_array().unwrap())
    {
        image["data"] = recorded_image["data"].clone();
    }
    sent
}

fn kit_result(recorded: &Value) -> Result<Value, ai_kit::AiKitFailure> {
    assert_eq!(recorded["output"]["ok"], json!(true));
    Ok(recorded["output"]["result"].clone())
}

fn failure(code: &str, uncertain: bool) -> ai_kit::AiKitFailure {
    ai_kit::AiKitFailure {
        code: code.to_string(),
        message: "The provider is out of credit.".to_string(),
        uncertain,
        status: Some(429),
        request_id: Some("req_failed".to_string()),
    }
}

#[test]
fn repair_requests_match_the_recorded_kit_request() {
    let recorded = fixture(REPAIR_FIXTURE);
    let candidate = candidate();

    let request = repair_request("A blue tile", "flat", &candidate, "gpt-5.6").unwrap();

    let prompt = request.request["prompt"].as_str().unwrap();
    assert!(prompt.contains("Brief: A blue tile\nStyle: flat\n"));
    assert!(prompt.ends_with(std::str::from_utf8(&candidate.document.bytes).unwrap()));
    assert_eq!(
        request.request["images"][0]["data"],
        json!(BASE64_STANDARD.encode(&candidate.preview_png))
    );
    assert_eq!(
        with_recorded_content(&request, &recorded),
        recorded["input"]
    );
}

#[test]
fn verification_requests_send_both_renders_in_order() {
    let recorded = fixture(VERIFY_FIXTURE);
    let original = candidate();
    let mut repaired = candidate();
    repaired.preview_png = vec![1, 2, 3];

    let request = verify_request("A blue tile", "flat", &original, &repaired, "gpt-5.6");

    assert_eq!(
        request.request["images"][1]["data"],
        json!(BASE64_STANDARD.encode([1_u8, 2, 3]))
    );
    assert_eq!(
        with_recorded_content(&request, &recorded),
        recorded["input"]
    );
}

#[test]
fn recorded_repairs_become_evaluated_candidates() {
    let recorded = fixture(REPAIR_FIXTURE);
    let original = candidate();

    let answer = critic_answer(kit_result(&recorded), "SVG critic").unwrap();
    let response = repair_response(&original, answer);

    let repaired = response.candidate.unwrap();
    assert_eq!(repaired.repair_rounds, 1);
    assert!(std::str::from_utf8(&repaired.document.bytes)
        .unwrap()
        .contains("<rect"));
    assert_eq!(
        response.provider_request_id.as_deref(),
        Some("req_svg_repair")
    );
    assert!(response.diagnostic.is_none());
}

#[test]
fn recorded_verdicts_are_accepted_within_range() {
    let recorded = fixture(VERIFY_FIXTURE);

    let answer = critic_answer(kit_result(&recorded), "SVG render verification").unwrap();
    let response = verification_response(answer);

    let verdict = response.verdict.unwrap();
    assert_eq!(verdict.semantic_fidelity_after, 8.5);
    assert!(!verdict.regression_detected);
    assert_eq!(
        response.provider_request_id.as_deref(),
        Some("req_svg_verify")
    );

    let out_of_range = critic_answer(
        Ok(json!({
            "structured": {
                "semanticFidelityBefore": 8,
                "semanticFidelityAfter": 11,
                "visualQualityBefore": 6,
                "visualQualityAfter": 8,
                "regressionDetected": false,
                "rationale": "Better."
            },
            "requestId": "req_range"
        })),
        "SVG render verification",
    )
    .unwrap();
    let response = verification_response(out_of_range);
    assert!(response.verdict.is_none());
    assert_eq!(
        response.diagnostic.as_deref(),
        Some("SVG render verification returned scores outside 0 to 10")
    );
}

#[test]
fn kit_failures_keep_their_acceptance_state() {
    let unusable = critic_answer(Err(failure("invalid_output", true)), "SVG critic").unwrap();
    let response = repair_response(&candidate(), unusable);
    assert!(response.candidate.is_none());
    assert_eq!(response.provider_request_id.as_deref(), Some("req_failed"));
    assert!(response
        .diagnostic
        .unwrap()
        .starts_with("SVG critic returned no structured answer"));

    let Err(rejected) = critic_answer(Err(failure("quota_exceeded", false)), "SVG critic") else {
        panic!("quota failures must stop the critic");
    };
    assert!(!rejected.acceptance_unknown);
    assert_eq!(
        rejected.diagnostic,
        "SVG critic failed: The provider is out of credit."
    );

    let Err(unknown) = critic_answer(Err(failure("timeout", true)), "SVG critic") else {
        panic!("timeouts must stop the critic");
    };
    assert!(unknown.acceptance_unknown);
    assert_eq!(unknown.provider_request_id.as_deref(), Some("req_failed"));
}
