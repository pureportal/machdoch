use std::path::Path;
#[cfg(test)]
use std::path::PathBuf;
use std::time::Duration;
use std::sync::atomic::{AtomicBool, Ordering};

use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{SinkExt, Stream, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::{
    client::IntoClientRequest, http::HeaderValue, protocol::WebSocketConfig, Message,
};
use tokio_util::sync::CancellationToken;

use crate::ai_kit::{self, AiKitCall, AiKitEvent, AiKitFailure, AiKitLimits, AiKitRequest};

#[path = "transport.rs"]
mod transport;

use transport::{LiveEvent, MAX_MESSAGE_BYTES};
use super::pcm_spool::PcmSpool;
use super::pcm::{CHANNELS,SAMPLE_RATE};

const MODEL: &str = "drama-3";
const IDLE_TIMEOUT: Duration = Duration::from_secs(120);
const SESSION_TIMEOUT: Duration = Duration::from_secs(900);
const STREAM_TIMEOUT: Duration = Duration::from_secs(920);
const STREAM_LINE_BYTES: usize = 32 * 1024 * 1024;
const SESSION_LIMITS: AiKitLimits = AiKitLimits { output_bytes: 4 * 1024 * 1024, timeout: Duration::from_secs(60) };

pub struct RenderResult {
    pub sample_rate: u32,
    pub channels: u16,
    pub frames: u64,
    pub alignment: Vec<Value>,
    pub first_audio_ms:Option<f64>,
}

#[derive(Deserialize)]
struct KitStream {
    words: Vec<Value>,
}

#[derive(Deserialize)]
struct Session {
    url: String,
    protocols: Vec<String>,
    start: String,
}

pub async fn render(
    key: &str,
    request: Value,
    output: &Path,
    cancel: CancellationToken,
    dispatched: &AtomicBool,
) -> Result<RenderResult, String> {
    validate_key(key, &cancel)?;
    let request = kit_request(request, false)?;
    let mut spool = PcmSpool::create(output,SAMPLE_RATE,CHANNELS)?;
    let rendered = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("Speech render cancelled.".into()),
        result = tokio::time::timeout(STREAM_TIMEOUT, receive(&request, key, &mut spool, dispatched)) => {
            result.unwrap_or_else(|_| Err("Fish speech request timed out. Review usage before retrying.".into()))
        }
    };
    settle(spool, rendered, &cancel).await
}

pub async fn render_live<S>(
    key: &str,
    request: Value,
    text: S,
    output: &Path,
    cancel: CancellationToken,
    dispatched: &AtomicBool,
) -> Result<RenderResult, String>
where
    S: Stream<Item = String> + Send,
{
    validate_key(key, &cancel)?;
    let request = kit_request(request, true)?;
    let session = ai_kit::call(&request, key, SESSION_LIMITS, &cancel).await.map_err(session_failure)?;
    let session = serde_json::from_value(session).map_err(|_| "Fish returned an invalid live session.")?;
    speak_live(session, text, output, cancel, dispatched).await
}

fn validate_key(key: &str, cancel: &CancellationToken) -> Result<(), String> {
    if cancel.is_cancelled() {
        return Err("Speech render cancelled.".into());
    }
    if key.trim().is_empty() {
        return Err("Configure a Fish Audio API key before rendering speech.".into());
    }
    Ok(())
}

fn kit_request(mut request: Value, live: bool) -> Result<AiKitRequest, String> {
    let fields = request.as_object_mut().ok_or("Fish request must be an object.")?;
    fields.insert("model".into(), json!(MODEL));
    fields.insert("format".into(), json!("pcm"));
    fields.insert("sampleRate".into(), json!(SAMPLE_RATE));
    let call = if live {
        fields.remove("text");
        AiKitCall::RealtimeSpeech
    } else {
        if fields.get("text").and_then(Value::as_str).is_none_or(|text| text.trim().is_empty()) {
            return Err("Enter text before rendering speech.".into());
        }
        fields.insert("timeoutMs".into(), json!(SESSION_TIMEOUT.as_millis() as u64));
        fields.insert("retry".into(), json!(false));
        AiKitCall::StreamSpeech
    };
    Ok(AiKitRequest { call, provider: "fish", request })
}

async fn receive(
    request: &AiKitRequest,
    key: &str,
    spool: &mut PcmSpool,
    dispatched: &AtomicBool,
) -> Result<Vec<Value>, String> {
    spool.reserve_header().await?;
    dispatched.store(true, Ordering::SeqCst);
    let mut stream = ai_kit::stream(request, key, STREAM_LINE_BYTES).await.map_err(|error| failure(error, dispatched))?;
    loop {
        match stream.next().await.map_err(|error| failure(error, dispatched))? {
            AiKitEvent::Audio(audio) => spool.append(&audio).await?,
            AiKitEvent::Done(result) => return words(result),
        }
    }
}

fn words(result: Value) -> Result<Vec<Value>, String> {
    serde_json::from_value::<KitStream>(result).map(|stream| stream.words)
        .map_err(|_| "Fish returned malformed word timings. Review usage before retrying.".into())
}

fn failure(error: AiKitFailure, dispatched: &AtomicBool) -> String {
    if !error.uncertain {
        dispatched.store(false, Ordering::SeqCst);
    }
    match (error.code.as_str(), error.status) {
        ("timeout", _) => "Fish speech request timed out. Review usage before retrying.".into(),
        (_, Some(status)) => crate::speech_error::response_error("Fish Audio", status),
        _ if error.uncertain => "The Fish Audio stream ended early. Review usage before retrying.".into(),
        _ => "Fish speech could not start. Check the speech settings before retrying.".into(),
    }
}

fn session_failure(error: AiKitFailure) -> String {
    match (error.code.as_str(), error.status) {
        ("invalid_key", _) | (_, Some(401 | 403)) => "Fish Audio live speech needs a key that can create session tokens. Check the API key.".into(),
        ("timeout", _) => "Fish Audio did not open a live session in time. Try again.".into(),
        (_, Some(status)) => crate::speech_error::response_error("Fish Audio", status),
        _ => "Fish Audio could not open a live session. Check the speech settings and try again.".into(),
    }
}

fn packed(event: &Value) -> Result<Vec<u8>, String> {
    let value = rmpv::ext::to_value(event).map_err(|_| "Fish live event could not be encoded.")?;
    let mut bytes = Vec::new();
    rmpv::encode::write_value(&mut bytes, &value).map_err(|_| "Fish live event could not be encoded.")?;
    Ok(bytes)
}

async fn speak_live<S>(
    session: Session,
    text: S,
    output: &Path,
    cancel: CancellationToken,
    dispatched: &AtomicBool,
) -> Result<RenderResult, String>
where
    S: Stream<Item = String> + Send,
{
    let start = STANDARD.decode(&session.start).map_err(|_| "Fish returned an invalid live session.")?;
    if start.len() > MAX_MESSAGE_BYTES {
        return Err(format!("Fish speech request exceeded the local {MAX_MESSAGE_BYTES} byte transport guard. Shorten the text or trim references."));
    }
    let mut handshake = session.url.as_str().into_client_request().map_err(|_| "Could not prepare Fish WebSocket connection.")?;
    let mut protocols = HeaderValue::from_str(&session.protocols.join(", "))
        .map_err(|_| "Fish returned an invalid live session.")?;
    protocols.set_sensitive(true);
    handshake.headers_mut().insert("sec-websocket-protocol", protocols);
    let mut config = WebSocketConfig::default();
    config.max_message_size = Some(MAX_MESSAGE_BYTES);
    config.max_frame_size = Some(MAX_MESSAGE_BYTES);
    let mut spool = PcmSpool::create(output,SAMPLE_RATE,CHANNELS)?;
    let work = async {
        spool.reserve_header().await?;
        let (socket, _) = tokio::time::timeout(
            IDLE_TIMEOUT,
            tokio_tungstenite::connect_async_with_config(handshake, Some(config), true),
        ).await.map_err(|_| "Fish WebSocket connection timed out.")?
            .map_err(|_| "Could not connect to Fish Audio WebSocket.")?;
        let (mut sink, mut source) = socket.split();
        let sender = async {
            dispatched.store(true,Ordering::SeqCst);
            send(&mut sink, start).await?;
            futures_util::pin_mut!(text);
            let mut sent_text = false;
            while let Some(chunk) = text.next().await {
                if chunk.is_empty() {
                    continue;
                }
                if chunk.len() > MAX_MESSAGE_BYTES / 8 {
                    return Err("Live speech text chunk exceeded the size limit.".into());
                }
                sent_text |= !chunk.trim().is_empty();
                send(&mut sink, packed(&json!({"event": "text", "text": chunk}))?).await?;
                send(&mut sink, packed(&json!({"event": "flush"}))?).await?;
            }
            if !sent_text {
                return Err("Enter text before rendering live speech.".into());
            }
            send(&mut sink, packed(&json!({"event": "stop"}))?).await
        };
        let receiver = async {
            loop {
                let message = tokio::time::timeout(IDLE_TIMEOUT, source.next()).await
                    .map_err(|_| "Fish WebSocket audio stream timed out.")?
                    .ok_or("Fish WebSocket disconnected before finish.")?
                    .map_err(|_| "Fish WebSocket audio stream failed.")?;
                match message {
                    Message::Binary(bytes) => match transport::live_event(&bytes)? {
                        LiveEvent::Audio(audio) => spool.append(&audio).await?,
                        LiveEvent::Finish => return Ok(Vec::new()),
                    },
                    Message::Ping(_) | Message::Pong(_) => {}
                    Message::Close(_) => return Err("Fish WebSocket closed before finish.".into()),
                    _ => return Err("Fish returned a non-MessagePack WebSocket message.".into()),
                }
            }
        };
        tokio::pin!(sender, receiver);
        tokio::select! {
            biased;
            sent = &mut sender => {
                sent?;
                receiver.await
            }
            received = &mut receiver => {
                received?;
                Err("Fish finished before the text stream stopped.".into())
            }
        }
    };
    let rendered = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("Speech render cancelled.".into()),
        result = tokio::time::timeout(SESSION_TIMEOUT, work) => {
            result.unwrap_or_else(|_| Err("Fish speech session timed out.".into()))
        }
    };
    settle(spool, rendered, &cancel).await
}

async fn send<S>(sink: &mut S, bytes: Vec<u8>) -> Result<(), String>
where
    S: futures_util::Sink<Message> + Unpin,
{
    if bytes.len() > MAX_MESSAGE_BYTES {
        return Err("Fish live event exceeded the size limit.".into());
    }
    tokio::time::timeout(IDLE_TIMEOUT, sink.send(Message::Binary(bytes.into()))).await
        .map_err(|_| "Fish WebSocket send timed out.")?
        .map_err(|_| "Fish WebSocket disconnected while sending text.".into())
}

async fn settle(
    mut spool: PcmSpool,
    rendered: Result<Vec<Value>, String>,
    cancel: &CancellationToken,
) -> Result<RenderResult, String> {
    let result = match rendered {
        Ok(alignment) => {
            let finalized=tokio::select! {
                biased;
                _ = cancel.cancelled() => Err("Speech render cancelled.".into()),
                result = tokio::time::timeout(IDLE_TIMEOUT, spool.finish()) => {
                    result.unwrap_or_else(|_| Err("Saving the speech WAV timed out.".into()))
                }
            };
            finalized.map(|audio|RenderResult{sample_rate:audio.sample_rate,channels:audio.channels,frames:audio.frames,alignment,first_audio_ms:audio.first_audio_ms})
        },
        Err(error) => Err(error),
    };
    match result {
        Ok(result) if !cancel.is_cancelled() => {
            spool.retain();
            Ok(result)
        }
        result => {
            let error = result.err().unwrap_or_else(|| "Speech render cancelled.".into());
            match spool.discard().await {
                Ok(()) => Err(error),
                Err(cleanup) => Err(format!("{error} {cleanup}")),
            }
        }
    }
}

#[cfg(test)]
#[path = "fish_wire_tests.rs"]
mod wire_tests;
