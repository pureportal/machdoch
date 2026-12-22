use super::*;

const VOICE_ID: &str = "8a9b0c1d2e3f40516273849506a7b8c9";

fn recorded(raw: &str) -> Value { serde_json::from_str(raw).unwrap() }

fn kit_value(request: &AiKitRequest) -> Value { serde_json::to_value(request).unwrap() }

fn kit_failure(code: &str, status: Option<u16>) -> AiKitFailure {
    AiKitFailure { code: code.into(), message: "private provider content".into(), uncertain: false, status, request_id: None }
}

#[test]
fn library_requests_match_the_recorded_kit_requests() {
    let list = list_request(&json!({"page":1,"pageSize":20,"own":true,"search":"Narrator","language":"de"})).unwrap();
    assert_eq!(kit_value(&list), recorded(include_str!("../../../src/core/__test__/fixtures/ai-kit/voices-fish.json"))["input"]);
    assert_eq!(kit_value(&library(AiKitCall::Voice, json!({"voice": VOICE_ID}))), recorded(include_str!("../../../src/core/__test__/fixtures/ai-kit/voice-fish.json"))["input"]);
    let update = mutation_request("update", VOICE_ID, &json!({"name":"Erzähler 世界","visibility":"unlist"}));
    assert_eq!(kit_value(&update), recorded(include_str!("../../../src/core/__test__/fixtures/ai-kit/voice-update-fish.json"))["input"]);
    let delete = mutation_request("delete", VOICE_ID, &Value::Null);
    assert_eq!(kit_value(&delete), recorded(include_str!("../../../src/core/__test__/fixtures/ai-kit/voice-delete-fish.json"))["input"]);
}

#[test]
fn list_requests_reject_invalid_paging_and_omit_absent_filters() {
    assert!(list_request(&json!({"page":0,"pageSize":20})).unwrap_err().contains("starting at 1"));
    assert!(list_request(&json!({"page":1,"pageSize":101})).unwrap_err().contains("1 to 100"));
    assert_eq!(list_request(&json!({"page":2,"pageSize":10})).unwrap().request, json!({"page":2,"pageSize":10,"own":false,"timeoutMs":LIBRARY_TIMEOUT_MS}));
}

#[test]
fn recorded_kit_voices_normalize_into_the_app_vocabulary() {
    let page = recorded(include_str!("../../../src/core/__test__/fixtures/ai-kit/voices-fish.json"));
    let listed = super::super::voice_metadata::normalize(&page["output"]["result"]["voices"][0], false, "2026-12-22T10:00:00Z").unwrap();
    assert_eq!((listed["id"].as_str(), listed["visibility"].as_str(), listed["author"].as_str()), (Some(VOICE_ID), Some("unlist"), Some("Studio")));
    assert_eq!(listed["rights"], Value::Null);
    let detail = recorded(include_str!("../../../src/core/__test__/fixtures/ai-kit/voice-fish.json"));
    let voice = super::super::voice_metadata::normalize(&detail["output"]["result"], true, "2026-12-22T10:00:00Z").unwrap();
    assert_eq!((voice["visibility"].as_str(), voice["favorite"].as_bool()), (Some("private"), Some(true)));
    assert!(voice["rights"].as_str().unwrap().contains("licensed"));
}

#[test]
fn library_failures_name_the_recovery_without_provider_content() {
    for (failure, expected) in [
        (kit_failure("invalid_key", Some(401)), "authentication failed"),
        (kit_failure("quota_exceeded", Some(402)), "credit is insufficient"),
        (kit_failure("not_found", Some(404)), "unavailable or private"),
        (kit_failure("rate_limited", Some(429)), "concurrency is exhausted"),
        (kit_failure("invalid_request", Some(422)), "Check the voice parameters"),
        (kit_failure("provider_error", Some(500)), "could not complete"),
        (kit_failure("invalid_output", None), "malformed"),
        (kit_failure("network", None), "could not be reached"),
    ] {
        let text = message(failure);
        assert!(text.contains(expected), "{text}");
        assert!(!text.contains("private provider content"));
    }
}
