use super::*;

const OPENAI_FIXTURE:&str=include_str!("../../../src/core/__test__/fixtures/ai-kit/speak-openai.json");
const GOOGLE_FIXTURE:&str=include_str!("../../../src/core/__test__/fixtures/ai-kit/speak-gemini.json");

struct Output(std::path::PathBuf);
impl Output{fn new()->Self{let mut bytes=[0u8;16];getrandom::fill(&mut bytes).unwrap();Self(std::env::temp_dir().join(format!("assistant-speech-{:x}.wav",u128::from_le_bytes(bytes))))}}
impl Drop for Output{fn drop(&mut self){if self.0.exists(){std::fs::remove_file(&self.0).unwrap();}}}

fn recorded(raw:&str)->Value{serde_json::from_str(raw).unwrap()}

fn file(output:&Output)->tokio::fs::File{tokio::fs::File::from_std(std::fs::OpenOptions::new().create_new(true).write(true).open(&output.0).unwrap())}

fn kit_failure(code:&str,status:Option<u16>,uncertain:bool)->AiKitFailure{
    AiKitFailure{code:code.into(),message:"private provider content".into(),uncertain,status,request_id:None}
}

#[test]
fn pinned_requests_reach_the_kit_unchanged_with_a_single_paid_attempt(){
    let cases=[("openai",super::super::assistant_requests::openai("Hello 世界.","quiet and thoughtful"),OPENAI_FIXTURE),("google",super::super::assistant_requests::google("Hello 世界.","quiet and thoughtful",Some("de-DE")),GOOGLE_FIXTURE)];
    for (backend,pinned,fixture) in cases{
        assert_eq!(serde_json::to_value(kit_request(backend,&pinned).unwrap()).unwrap(),recorded(fixture)["input"]);
    }
    assert!(kit_request("fish-cloud",&json!({})).is_err());
    assert!(kit_request("openai",&json!("text")).is_err());
}

#[tokio::test]
async fn recorded_kit_speech_is_saved_as_validated_wav_with_identifier_evidence(){
    for (backend,fixture,evidence) in [("openai",OPENAI_FIXTURE,json!({"provider":"openai","requestId":"req_assistant_speech"})),("google",GOOGLE_FIXTURE,json!({"provider":"google","modelVersion":"gemini-3.1-flash-tts-preview","responseId":"resp_assistant_speech"}))]{
        let output=Output::new();let dispatched=AtomicBool::new(true);
        let result=save(backend,Ok(recorded(fixture)["output"]["result"].clone()),file(&output),&output.0,&dispatched).await.unwrap();
        assert_eq!(result.provider_response,evidence);super::super::provider_response::validate(&result.provider_response,backend).unwrap();
        assert_eq!(result.sample_rate,24_000);assert_eq!(result.channels,1);assert_eq!(result.duration,2.0/24_000.0);
        assert_eq!(&std::fs::read(&output.0).unwrap()[44..],&[1,0,2,0]);assert!(dispatched.load(Ordering::SeqCst));
    }
}

#[tokio::test]
async fn known_rejections_clear_billing_uncertainty_while_uncertain_failures_and_bad_audio_keep_it(){
    let cases=[
        (Err(kit_failure("invalid_key",Some(401),false)),false,"OpenAI speech authentication failed"),
        (Err(kit_failure("quota_exceeded",Some(429),false)),false,"OpenAI speech request quota is exhausted"),
        (Err(kit_failure("invalid_request",None,false)),false,"OpenAI speech could not start"),
        (Err(kit_failure("provider_error",Some(503),true)),true,"OpenAI speech service failed"),
        (Err(kit_failure("stalled",None,true)),true,"The speech provider connection failed"),
        (Err(kit_failure("timeout",None,true)),true,"Speech request timed out"),
        (Ok(json!({"audio":{"mediaType":"audio/mpeg","data":"AAAA"},"model":null,"requestId":null})),true,"different audio format"),
        (Ok(json!({"audio":{"mediaType":"audio/wav","data":"UklGRg=="},"model":null,"requestId":null})),true,"invalid or incomplete WAV"),
        (Ok(json!({"images":[]})),true,"malformed audio data"),
    ];
    for (result,uncertain,message) in cases{
        let output=Output::new();let dispatched=AtomicBool::new(true);
        let error=match save("openai",result,file(&output),&output.0,&dispatched).await{Ok(_)=>panic!("{message}"),Err(error)=>error};
        assert!(error.starts_with(message)||error.contains(message),"{error}");assert!(!error.contains("private provider content"));
        assert_eq!(dispatched.load(Ordering::SeqCst),uncertain,"{message}");
    }
}

#[tokio::test]
async fn preflight_failures_do_not_dispatch_or_overwrite(){
    let output=Output::new();let dispatched=AtomicBool::new(false);
    for key in ["","bad\nkey"]{assert!(render("openai",key,&json!({}),&output.0,CancellationToken::new(),&dispatched).await.is_err());assert!(!dispatched.load(Ordering::SeqCst));assert!(!output.0.exists());}
    assert!(render("fish-cloud","key",&json!({}),&output.0,CancellationToken::new(),&dispatched).await.is_err());assert!(!output.0.exists());
    std::fs::write(&output.0,b"preserve").unwrap();assert!(render("openai","key",&json!({}),&output.0,CancellationToken::new(),&dispatched).await.is_err());assert_eq!(std::fs::read(&output.0).unwrap(),b"preserve");assert!(!dispatched.load(Ordering::SeqCst));std::fs::remove_file(&output.0).unwrap();
    let cancelled=CancellationToken::new();cancelled.cancel();assert_eq!(render("google","key",&json!({}),&output.0,cancelled,&dispatched).await.unwrap_err(),"Speech cancelled.");assert!(!dispatched.load(Ordering::SeqCst));assert!(!output.0.exists());
}
