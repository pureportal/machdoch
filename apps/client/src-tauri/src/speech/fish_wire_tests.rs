use super::*;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

const STREAM_FIXTURE: &str = include_str!("../../../src/core/__test__/fixtures/ai-kit/speech-stream-fish.json");
const LIVE_FIXTURE: &str = include_str!("../../../src/core/__test__/fixtures/ai-kit/speech-live-fish.json");

struct Output(PathBuf);

impl Output {
    fn new() -> Self {
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).unwrap();
        let name: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        Self(std::env::temp_dir().join(format!("speech-wire-{name}.wav")))
    }
}

impl Drop for Output {
    fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); }
}

fn recorded(raw: &str) -> Value { serde_json::from_str(raw).unwrap() }

fn library_voice_request() -> Value {
    let snapshot = json!({"profile":{"backend":"fish-cloud","model":"drama-3","direction":"","temperature":0.7,"topP":0.8,"chunkLength":300,"minChunkLength":50,"latency":"normal","dictionaryIds":["names"],"normalize":false,"language":"de"},
        "dictionaries":[{"rules":[{"text":"Machdoch","phonemes":"M AE1 K","alphabet":"arpabet","caseSensitive":true}]}],"references":{}});
    let segment = json!({"text":"Hallo Welt.","voiceIds":["8a9b0c1d2e3f40516273849506a7b8c9"],"referenceAssetIds":[]});
    super::super::fish_request::build(&snapshot, &segment, |_| panic!("Library voices must not upload references")).unwrap()
}

fn kit_failure(code: &str, status: Option<u16>, uncertain: bool) -> AiKitFailure {
    AiKitFailure { code: code.into(), message: "private provider content".into(), uncertain, status, request_id: None }
}

fn session(url: String) -> Session {
    Session { url, protocols: vec!["bearer".into(), "ek-fish-test-token".into()], start: STANDARD.encode(packed(&json!({"event": "start", "request": {"text": "", "format": "pcm"}})).unwrap()) }
}

fn accept_bearer(request: &Request, mut response: Response) -> Result<Response, tokio_tungstenite::tungstenite::handshake::server::ErrorResponse> {
    assert_eq!(request.headers()["sec-websocket-protocol"], "bearer, ek-fish-test-token");
    assert!(request.headers().get("authorization").is_none());
    assert!(!request.uri().to_string().contains("ek-fish-test-token"));
    response.headers_mut().insert("sec-websocket-protocol", HeaderValue::from_static("bearer"));
    Ok(response)
}

fn audio_frame(audio: &[u8]) -> Message {
    let value = rmpv::Value::Map(vec![("event".into(), "audio".into()), ("audio".into(), rmpv::Value::Binary(audio.to_vec()))]);
    let mut bytes = Vec::new();
    rmpv::encode::write_value(&mut bytes, &value).unwrap();
    Message::Binary(bytes.into())
}

fn finish_frame() -> Message {
    Message::Binary(rmp_serde::to_vec_named(&json!({"event":"finish","reason":"stop"})).unwrap().into())
}

#[test]
fn streamed_and_live_requests_match_the_recorded_kit_requests() {
    let request = library_voice_request();
    assert_eq!(serde_json::to_value(kit_request(request.clone(), false).unwrap()).unwrap(), recorded(STREAM_FIXTURE)["input"]);
    assert_eq!(serde_json::to_value(kit_request(request, true).unwrap()).unwrap(), recorded(LIVE_FIXTURE)["input"]);
    assert!(kit_request(json!({"text": " "}), false).unwrap_err().contains("Enter text"));
    assert!(kit_request(json!("text"), false).is_err());
}

#[test]
fn recorded_kit_results_give_word_timings_and_a_live_session() {
    let stream = recorded(STREAM_FIXTURE);
    assert_eq!(words(stream["output"]["result"].clone()).unwrap(), vec![json!({"start": 0, "end": 0.25, "text": "Hallo"}), json!({"start": 0.5, "end": 1, "text": "Welt."})]);
    assert!(stream["audio"].as_array().is_some_and(|audio| audio.len() == 2));
    assert!(words(json!({"audio": null})).is_err());
    let session: Session = serde_json::from_value(recorded(LIVE_FIXTURE)["output"]["result"].clone()).unwrap();
    assert_eq!(session.protocols, ["bearer", "ek-fish-test-token"]);
    assert!(session.url.ends_with("/v1/tts/live?model=drama-3"));
    assert_eq!(STANDARD.decode(session.start).unwrap()[..6], [0x82, 0xa5, b'e', b'v', b'e', b'n']);
}

#[test]
fn failures_keep_billing_uncertainty_only_when_fish_may_have_spoken() {
    for (failure_case, uncertain, message) in [
        (kit_failure("invalid_key", Some(401), false), false, "authentication failed"),
        (kit_failure("quota_exceeded", Some(402), false), false, "credit is insufficient"),
        (kit_failure("invalid_request", Some(422), false), false, "rejected the speech input"),
        (kit_failure("provider_error", Some(503), true), true, "service failed"),
        (kit_failure("stalled", None, true), true, "ended early"),
        (kit_failure("timeout", None, true), true, "timed out"),
        (kit_failure("invalid_request", None, false), false, "could not start"),
    ] {
        let dispatched = AtomicBool::new(true);
        let error = failure(failure_case, &dispatched);
        assert!(error.contains(message), "{error}");
        assert!(!error.contains("private provider content"));
        assert_eq!(dispatched.load(Ordering::SeqCst), uncertain, "{message}");
    }
    assert!(session_failure(kit_failure("invalid_key", Some(403), false)).contains("session tokens"));
    assert!(!session_failure(kit_failure("provider_error", Some(500), true)).contains("private provider content"));
}

#[tokio::test]
async fn live_socket_sends_the_kit_start_frame_before_text_and_stop() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/v1/tts/live?model=drama-3", listener.local_addr().unwrap());
    let expected_start = STANDARD.decode(session(url.clone()).start).unwrap();
    let server = tokio::spawn(async move {
        let (socket, _) = listener.accept().await.unwrap();
        let mut socket = tokio_tungstenite::accept_hdr_async(socket, accept_bearer).await.unwrap();
        let mut events = Vec::new();
        loop {
            let Message::Binary(bytes) = socket.next().await.unwrap().unwrap() else { panic!("Client did not send MessagePack") };
            if events.is_empty() { assert_eq!(bytes.to_vec(), expected_start); }
            let event: Value = rmp_serde::from_slice(&bytes).unwrap();
            let name = event["event"].as_str().unwrap().to_string();
            let stopping = name == "stop";
            events.push(name);
            if stopping { break }
        }
        assert_eq!(events, vec!["start", "text", "flush", "text", "flush", "stop"]);
        socket.send(audio_frame(&[1, 0, 2, 0])).await.unwrap();
        socket.send(finish_frame()).await.unwrap();
    });
    let output = Output::new();
    let dispatched = AtomicBool::new(false);
    let text = futures_util::stream::iter(["Hello ".to_string(), "世界".to_string()]);
    let rendered = tokio::time::timeout(Duration::from_secs(5), speak_live(session(url), text, &output.0, CancellationToken::new(), &dispatched)).await.unwrap().unwrap();
    assert_eq!(rendered.frames, 2);
    assert!(rendered.alignment.is_empty());
    assert!(dispatched.load(Ordering::SeqCst));
    server.await.unwrap();
}

#[tokio::test]
async fn live_socket_spools_audio_before_live_text_input_finishes() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/v1/tts/live?model=drama-3", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let (socket, _) = listener.accept().await.unwrap();
        let mut socket = tokio_tungstenite::accept_hdr_async(socket, accept_bearer).await.unwrap();
        let mut flushed = false;
        loop {
            let Message::Binary(bytes) = socket.next().await.unwrap().unwrap() else { panic!("Expected MessagePack live event") };
            let event: Value = rmp_serde::from_slice(&bytes).unwrap();
            if event["event"] == "flush" && !flushed {
                socket.send(audio_frame(&[1, 0, 2, 0])).await.unwrap();
                flushed = true;
            }
            if event["event"] == "stop" { break; }
        }
        assert!(flushed);
        socket.send(finish_frame()).await.unwrap();
    });
    let output = Output::new();
    let path = output.0.clone();
    let (sender, receiver) = tokio::sync::mpsc::channel::<String>(2);
    sender.send("First sentence. ".into()).await.unwrap();
    let dispatched = std::sync::Arc::new(AtomicBool::new(false));
    let dispatch_state = dispatched.clone();
    let worker = tokio::spawn(async move {
        let text = futures_util::stream::unfold(receiver, |mut receiver| async move { receiver.recv().await.map(|text| (text, receiver)) });
        speak_live(session(url), text, &path, CancellationToken::new(), &dispatch_state).await
    });
    tokio::time::timeout(Duration::from_secs(5), async {
        let mut interval = tokio::time::interval(Duration::from_millis(10));
        loop { interval.tick().await; if std::fs::metadata(&output.0).is_ok_and(|metadata| metadata.len() >= 48) { break; } }
    }).await.expect("PCM must be readable while the text stream remains open");
    assert!(!worker.is_finished());
    assert!(dispatched.load(Ordering::SeqCst));
    sender.send("Second sentence.".into()).await.unwrap();
    drop(sender);
    let result = tokio::time::timeout(Duration::from_secs(5), worker).await.unwrap().unwrap().unwrap();
    assert_eq!(result.frames, 2);
    assert_eq!(hound::WavReader::open(&output.0).unwrap().duration(), 2);
    server.await.unwrap();
}

#[tokio::test]
async fn oversized_live_sessions_are_rejected_before_connecting() {
    let output = Output::new();
    let oversized = Session { url: "ws://127.0.0.1:9/v1/tts/live".into(), protocols: vec!["bearer".into(), "token".into()], start: STANDARD.encode(vec![0; MAX_MESSAGE_BYTES + 1]) };
    let error = speak_live(oversized, futures_util::stream::iter(Vec::<String>::new()), &output.0, CancellationToken::new(), &AtomicBool::new(false)).await.err().unwrap();
    assert!(error.contains("transport guard"));
}
