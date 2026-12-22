use super::*;
use serde_json::json;

const MODE: &str = "MACHDOCH_AI_KIT_TEST_CHILD_MODE";

fn child(mode: &str) -> Command {
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .args([
            "--exact",
            "ai_kit::tests::ai_kit_test_entrypoint",
            "--nocapture",
        ])
        .env(MODE, mode);
    command
}

fn limits(output_bytes: usize, timeout: Duration) -> AiKitLimits {
    AiKitLimits {
        output_bytes,
        timeout,
    }
}

#[test]
fn ai_kit_test_entrypoint() {
    match std::env::var(MODE).as_deref() {
        Ok("hold") => std::thread::sleep(Duration::from_secs(60)),
        Ok("flood") => println!("{}", "x".repeat(4096)),
        _ => {}
    }
}

#[test]
fn the_key_travels_only_in_the_request_body() {
    let request = AiKitRequest {
        call: AiKitCall::Run,
        provider: "openai",
        request: json!({"prompt": "A lighthouse"}),
    };
    let body = serde_json::to_value(Exchange {
        request: &request,
        connection: AiKitConnection {
            api_key: "secret-key",
            base_url: None,
            region: None,
        },
    })
    .unwrap();
    assert_eq!(
        body,
        json!({
            "call": "run",
            "provider": "openai",
            "request": {"prompt": "A lighthouse"},
            "connection": {"apiKey": "secret-key"}
        })
    );
}

#[test]
fn endpoint_settings_travel_with_the_key() {
    let request = AiKitRequest {
        call: AiKitCall::Models,
        provider: "langdock",
        request: Value::Null,
    };
    let body = serde_json::to_value(Exchange {
        request: &request,
        connection: AiKitConnection {
            api_key: "secret-key",
            base_url: Some("https://langdock.example/openai/us/v1"),
            region: Some("us"),
        },
    })
    .unwrap();
    assert_eq!(
        body,
        json!({
            "call": "models",
            "provider": "langdock",
            "connection": {
                "apiKey": "secret-key",
                "baseUrl": "https://langdock.example/openai/us/v1",
                "region": "us"
            }
        })
    );
}

#[test]
fn verify_requests_match_the_recorded_kit_request() {
    let recorded: Value = serde_json::from_str(include_str!(
        "../../src/core/__test__/fixtures/ai-kit/verify-openai.json"
    ))
    .unwrap();
    let request = AiKitRequest {
        call: AiKitCall::Verify,
        provider: "openai",
        request: Value::Null,
    };
    let mut expected = recorded["input"].clone();
    expected["connection"] = json!({"apiKey": "test-key"});
    assert_eq!(
        serde_json::to_value(Exchange {
            request: &request,
            connection: AiKitConnection {
                api_key: "test-key",
                base_url: None,
                region: None,
            },
        })
        .unwrap(),
        expected
    );
    assert_eq!(
        parse(recorded["output"].to_string().as_bytes()).unwrap(),
        Value::Null
    );
}

#[test]
fn envelopes_return_results_or_kit_failures() {
    assert_eq!(
        parse(br#"{"ok":true,"result":{"images":[]}}"#).unwrap(),
        json!({"images": []})
    );
    assert_eq!(parse(br#"{"ok":true,"result":null}"#).unwrap(), Value::Null);
    let failure = parse(
        br#"{"ok":false,"error":{"code":"quota_exceeded","message":"Add credit.","uncertain":false,"status":429,"requestId":"req_1"}}"#,
    )
    .unwrap_err();
    assert_eq!(failure.code, "quota_exceeded");
    assert_eq!(failure.status, Some(429));
    assert_eq!(failure.request_id.as_deref(), Some("req_1"));
    assert!(!failure.uncertain);
    for output in [&b""[..], b"running 1 test", br#"{"ok":true,"error":{"code":"x","message":"","uncertain":false,"status":null,"requestId":null}}"#] {
        let failure = parse(output).unwrap_err();
        assert!(failure.uncertain);
        assert_eq!(failure.code, "failed");
    }
}

#[tokio::test]
async fn cancellation_and_timeouts_stop_the_runtime_and_stay_uncertain() {
    let cancel = CancellationToken::new();
    let stopper = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(200)).await;
        stopper.cancel();
    });
    let failure = exchange(
        child("hold"),
        Zeroizing::new(b"{}".to_vec()),
        limits(1024, Duration::from_secs(30)),
        &cancel,
    )
    .await
    .unwrap_err();
    assert_eq!(failure.code, "canceled");
    assert!(failure.uncertain);

    let failure = exchange(
        child("hold"),
        Zeroizing::new(b"{}".to_vec()),
        limits(1024, Duration::from_millis(200)),
        &CancellationToken::new(),
    )
    .await
    .unwrap_err();
    assert_eq!(failure.code, "timeout");
    assert!(failure.uncertain);

    let cancelled = CancellationToken::new();
    cancelled.cancel();
    let failure = exchange(
        child("hold"),
        Zeroizing::new(b"{}".to_vec()),
        limits(1024, Duration::from_secs(30)),
        &cancelled,
    )
    .await
    .unwrap_err();
    assert_eq!(failure.code, "canceled");
    assert!(!failure.uncertain);
}

#[test]
fn streamed_lines_carry_audio_before_the_envelope() {
    assert_eq!(
        event(br#"{"event":"audio","data":"AQI="}"#).unwrap(),
        AiKitEvent::Audio(vec![1, 2])
    );
    assert_eq!(
        event(b"{\"ok\":true,\"result\":{\"words\":[]}}\n").unwrap(),
        AiKitEvent::Done(json!({"words": []}))
    );
    let failure = event(br#"{"event":"audio","data":"not base64"}"#).unwrap_err();
    assert_eq!(failure.code, "invalid_output");
    assert!(failure.uncertain);
    let failure = event(
        br#"{"ok":false,"error":{"code":"invalid_key","message":"Check the key.","uncertain":false,"status":401,"requestId":null}}"#,
    )
    .unwrap_err();
    assert_eq!(failure.status, Some(401));
    assert!(event(b"").unwrap_err().uncertain);
}

#[tokio::test]
async fn oversized_output_is_rejected() {
    let failure = exchange(
        child("flood"),
        Zeroizing::new(b"{}".to_vec()),
        limits(1024, Duration::from_secs(30)),
        &CancellationToken::new(),
    )
    .await
    .unwrap_err();
    assert_eq!(failure.code, "invalid_output");
    assert!(failure.uncertain);
}
