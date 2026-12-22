use super::*;

const DESIGN_FIXTURE: &str = include_str!("../../../src/core/__test__/fixtures/ai-kit/voice-design-fish.json");
const CREATE_FIXTURE: &str = include_str!("../../../src/core/__test__/fixtures/ai-kit/voice-create-fish.json");
const REFERENCE: &[u8] = b"Cleared synthetic WAV bytes";

fn recorded(raw: &str) -> Value { serde_json::from_str(raw).unwrap() }

fn design() -> Value { json!({"operation":"designVoice","input":{"description":"Warm narrator","text":"Hallo 世界."}}) }

fn create(candidate: Value) -> Value {
    let hash = format!("{:x}", Sha256::digest(REFERENCE));
    json!({"operation":"createVoice","input":{"name":"Private voice","rightsEvidence":"private-permission-record"},"references":[{"asset":{"id":hash,"sha256":hash},"transcript":"Exact candidate transcript"}],"candidate":candidate})
}

fn designed() -> Value { recorded(DESIGN_FIXTURE)["output"]["result"].clone() }

fn kit_failure(code: &str, status: Option<u16>, uncertain: bool) -> AiKitFailure {
    AiKitFailure { code: code.into(), message: "private-provider-detail".into(), uncertain, status, request_id: None }
}

#[test]
fn design_and_create_requests_match_the_recorded_kit_requests() {
    let design = kit_request(&design(), |_| panic!("Design must not upload references")).unwrap();
    assert_eq!(serde_json::to_value(design).unwrap(), recorded(DESIGN_FIXTURE)["input"]);
    let hash = format!("{:x}", Sha256::digest(REFERENCE));
    let create = kit_request(&create(json!({"signature":"provider-authenticity-signature"})), |id| { assert_eq!(id, hash); Ok(REFERENCE.to_vec()) }).unwrap();
    let sent = serde_json::to_value(create).unwrap();
    assert_eq!(sent, recorded(CREATE_FIXTURE)["input"]);
    assert!(!sent.to_string().contains("private-permission-record"));
}

#[test]
fn create_requests_reject_changed_references_and_omit_absent_signatures() {
    assert!(kit_request(&create(json!({"signature":"signed"})), |_| Ok(vec![9])).unwrap_err().contains("changed"));
    assert!(kit_request(&create(json!({})), |_| Ok(Vec::new())).unwrap_err().contains("upload guards"));
    let unsigned = kit_request(&create(json!({"signature":null})), |_| Ok(REFERENCE.to_vec())).unwrap();
    assert!(unsigned.request.get("signatures").is_none());
    assert!(kit_request(&json!({"operation":"renameVoice"}), |_| unreachable!()).unwrap_err().contains("supported"));
}

#[test]
fn recorded_design_keeps_both_candidates_in_order_with_signatures_and_a_response_hash() {
    let hash = format!("{:x}", Sha256::digest(serde_json::to_vec(&designed()).unwrap()));
    let saved = candidates(designed(), &design()).unwrap();
    for (position, candidate) in saved["candidates"].as_array().unwrap().iter().enumerate() {
        assert_eq!(candidate["id"], format!("candidate-{position}"));
        assert_eq!(candidate["signature"], format!("signed-{position}"));
        assert_eq!(candidate["responseSha256"], hash);
    }
}

#[test]
fn candidates_accept_optional_preview_metadata_without_inventing_signatures() {
    let mut response = designed();
    for candidate in response["candidates"].as_array_mut().unwrap() {
        let fields = candidate.as_object_mut().unwrap();
        fields.remove("text");
        fields.remove("signature");
    }
    let saved = candidates(response, &design()).unwrap();
    assert!(saved["candidates"][0].get("text").is_none());
    assert!(saved["candidates"][0].get("signature").is_none());
}

#[test]
fn candidates_reject_incomplete_or_mismatched_designs() {
    let mut single = designed();
    single["candidates"].as_array_mut().unwrap().pop();
    assert!(candidates(single, &design()).unwrap_err().contains("both requested candidates"));
    let mut sentence = designed();
    sentence["candidates"][0]["text"] = json!("Another sentence.");
    assert!(candidates(sentence, &design()).unwrap_err().contains("different preview sentence"));
    let mut duplicate = designed();
    duplicate["candidates"][1]["id"] = duplicate["candidates"][0]["id"].clone();
    assert!(candidates(duplicate, &design()).unwrap_err().contains("duplicate candidate identities"));
    let mut silent = designed();
    silent["candidates"][0]["audio"]["data"] = json!("");
    assert!(candidates(silent, &design()).unwrap_err().contains("size guard"));
}

#[test]
fn failures_keep_charge_uncertainty_only_when_fish_may_have_worked() {
    for (failure_case, uncertain, expected) in [
        (kit_failure("canceled", None, true), true, "cancelled"),
        (kit_failure("timeout", None, true), true, "timed out"),
        (kit_failure("quota_exceeded", Some(402), false), false, "credit is insufficient"),
        (kit_failure("provider_error", Some(503), true), true, "service failed"),
        (kit_failure("network", None, true), true, "interrupted"),
        (kit_failure("invalid_request", None, false), false, "could not start"),
    ] {
        let dispatched = AtomicBool::new(true);
        let error = failure(failure_case, &dispatched);
        assert!(error.contains(expected), "{error}");
        assert!(!error.contains("private-provider-detail"));
        assert_eq!(dispatched.load(Ordering::SeqCst), uncertain, "{expected}");
    }
}

#[tokio::test]
async fn requests_stop_before_dispatch_without_a_key_or_after_cancellation() {
    let dispatched = AtomicBool::new(false);
    assert!(request(" ", &design(), |_| unreachable!(), CancellationToken::new(), &dispatched).await.unwrap_err().contains("API key"));
    let cancel = CancellationToken::new();
    cancel.cancel();
    assert!(request("wire-key", &design(), |_| unreachable!(), cancel, &dispatched).await.unwrap_err().contains("cancelled"));
    assert!(!dispatched.load(Ordering::SeqCst));
}
