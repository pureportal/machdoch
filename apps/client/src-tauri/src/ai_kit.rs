use std::{process::Stdio, time::Duration};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout, Command},
};
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

const MAX_DIAGNOSTIC_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum AiKitCall {
    Run,
    Verify,
    Image,
    Speak,
    Transcribe,
    Models,
    Vectorize,
    StreamSpeech,
    RealtimeSpeech,
    Voices,
    Voice,
    UpdateVoice,
    DeleteVoice,
    CreateVoice,
    DesignVoice,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AiKitFailure {
    pub(crate) code: String,
    pub(crate) message: String,
    pub(crate) uncertain: bool,
    pub(crate) status: Option<u16>,
    pub(crate) request_id: Option<String>,
}

impl AiKitFailure {
    fn local(code: &str, message: &str, uncertain: bool) -> Self {
        Self {
            code: code.to_string(),
            message: message.to_string(),
            uncertain,
            status: None,
            request_id: None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct AiKitLimits {
    pub(crate) output_bytes: usize,
    pub(crate) timeout: Duration,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct AiKitRequest {
    pub(crate) call: AiKitCall,
    pub(crate) provider: &'static str,
    #[serde(skip_serializing_if = "Value::is_null")]
    pub(crate) request: Value,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub(crate) struct AiKitConnection<'a> {
    #[serde(rename = "apiKey")]
    pub(crate) api_key: &'a str,
    #[serde(rename = "baseUrl", skip_serializing_if = "Option::is_none")]
    pub(crate) base_url: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) region: Option<&'a str>,
}

#[derive(Serialize)]
struct Exchange<'a> {
    #[serde(flatten)]
    request: &'a AiKitRequest,
    connection: AiKitConnection<'a>,
}

#[derive(Deserialize)]
struct Envelope {
    ok: bool,
    result: Option<Value>,
    error: Option<AiKitFailure>,
}

#[derive(Deserialize)]
#[serde(tag = "event", rename_all = "camelCase")]
enum StreamLine {
    Audio { data: String },
}

#[derive(Debug, PartialEq)]
pub(crate) enum AiKitEvent {
    Audio(Vec<u8>),
    Done(Value),
}

pub(crate) struct AiKitStream {
    _child: Child,
    output: BufReader<ChildStdout>,
    line_bytes: usize,
}

impl AiKitStream {
    pub(crate) async fn next(&mut self) -> Result<AiKitEvent, AiKitFailure> {
        let mut line = Zeroizing::new(Vec::new());
        (&mut self.output)
            .take(self.line_bytes as u64 + 1)
            .read_until(b'\n', &mut line)
            .await
            .map_err(|_| {
                AiKitFailure::local("failed", "The AI runtime output could not be read.", true)
            })?;
        if line.len() > self.line_bytes {
            return Err(AiKitFailure::local(
                "invalid_output",
                "The AI response exceeds its size limit.",
                true,
            ));
        }
        event(&line)
    }
}

fn event(line: &[u8]) -> Result<AiKitEvent, AiKitFailure> {
    match serde_json::from_slice::<StreamLine>(line) {
        Ok(StreamLine::Audio { data }) => {
            STANDARD.decode(data).map(AiKitEvent::Audio).map_err(|_| {
                AiKitFailure::local(
                    "invalid_output",
                    "The AI runtime returned invalid audio.",
                    true,
                )
            })
        }
        Err(_) => parse(line).map(AiKitEvent::Done),
    }
}

pub(crate) async fn call(
    request: &AiKitRequest,
    api_key: &str,
    limits: AiKitLimits,
    cancel: &CancellationToken,
) -> Result<Value, AiKitFailure> {
    let connection = AiKitConnection {
        api_key,
        base_url: None,
        region: None,
    };
    call_at(request, connection, limits, cancel).await
}

fn prepare(
    request: &AiKitRequest,
    connection: AiKitConnection<'_>,
) -> Result<(Command, Zeroizing<Vec<u8>>), AiKitFailure> {
    let input = Zeroizing::new(
        serde_json::to_vec(&Exchange {
            request,
            connection,
        })
        .map_err(|_| {
            AiKitFailure::local(
                "invalid_request",
                "The AI request could not be prepared.",
                false,
            )
        })?,
    );
    let shared = crate::shared_cli::create_shared_cli_command(&["ai-kit".to_string()])
        .map_err(|_| AiKitFailure::local("failed", "The AI runtime is unavailable.", false))?;
    Ok((Command::from(shared.command), input))
}

pub(crate) async fn call_at(
    request: &AiKitRequest,
    connection: AiKitConnection<'_>,
    limits: AiKitLimits,
    cancel: &CancellationToken,
) -> Result<Value, AiKitFailure> {
    let (command, input) = prepare(request, connection)?;
    exchange(command, input, limits, cancel).await
}

pub(crate) async fn stream(
    request: &AiKitRequest,
    api_key: &str,
    line_bytes: usize,
) -> Result<AiKitStream, AiKitFailure> {
    let connection = AiKitConnection {
        api_key,
        base_url: None,
        region: None,
    };
    let (command, input) = prepare(request, connection)?;
    let mut child = start(command, Stdio::null())?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| AiKitFailure::local("failed", "The AI runtime has no input.", false))?;
    let output = child
        .stdout
        .take()
        .ok_or_else(|| AiKitFailure::local("failed", "The AI runtime has no output.", false))?;
    stdin
        .write_all(&input)
        .await
        .map_err(|_| AiKitFailure::local("failed", "The AI request could not be sent.", true))?;
    stdin
        .shutdown()
        .await
        .map_err(|_| AiKitFailure::local("failed", "The AI request could not be sent.", true))?;
    Ok(AiKitStream {
        _child: child,
        output: BufReader::new(output),
        line_bytes,
    })
}

fn start(mut command: Command, diagnostics: Stdio) -> Result<Child, AiKitFailure> {
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(diagnostics)
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    command
        .spawn()
        .map_err(|_| AiKitFailure::local("failed", "The AI runtime could not start.", false))
}

async fn read_bounded(
    mut stream: impl AsyncRead + Unpin,
    limit: u64,
) -> Result<Zeroizing<Vec<u8>>, AiKitFailure> {
    let mut bytes = Zeroizing::new(Vec::new());
    (&mut stream)
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| {
            AiKitFailure::local("failed", "The AI runtime output could not be read.", true)
        })?;
    if bytes.len() as u64 > limit {
        return Err(AiKitFailure::local(
            "invalid_output",
            "The AI response exceeds its size limit.",
            true,
        ));
    }
    Ok(bytes)
}

async fn exchange(
    command: Command,
    input: Zeroizing<Vec<u8>>,
    limits: AiKitLimits,
    cancel: &CancellationToken,
) -> Result<Value, AiKitFailure> {
    if cancel.is_cancelled() {
        return Err(AiKitFailure::local(
            "canceled",
            "The AI request was cancelled.",
            false,
        ));
    }
    let mut child = start(command, Stdio::piped())?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| AiKitFailure::local("failed", "The AI runtime has no input.", false))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AiKitFailure::local("failed", "The AI runtime has no output.", false))?;
    let stderr = child.stderr.take().ok_or_else(|| {
        AiKitFailure::local("failed", "The AI runtime has no diagnostics.", false)
    })?;
    let work = async {
        let write = async {
            stdin.write_all(&input).await?;
            stdin.shutdown().await
        };
        let (written, output, _, status) = tokio::join!(
            write,
            read_bounded(stdout, limits.output_bytes as u64),
            read_bounded(stderr, MAX_DIAGNOSTIC_BYTES),
            child.wait()
        );
        written.map_err(|_| {
            AiKitFailure::local("failed", "The AI request could not be sent.", true)
        })?;
        let output = output?;
        status.map_err(|_| {
            AiKitFailure::local("failed", "The AI runtime stopped unexpectedly.", true)
        })?;
        parse(&output)
    };
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(AiKitFailure::local("canceled", "The AI request was cancelled.", true)),
        result = tokio::time::timeout(limits.timeout, work) => result.unwrap_or_else(|_| {
            Err(AiKitFailure::local("timeout", "The AI request timed out.", true))
        }),
    }
}

fn parse(output: &[u8]) -> Result<Value, AiKitFailure> {
    let envelope = serde_json::from_slice::<Envelope>(output)
        .map_err(|_| AiKitFailure::local("failed", "The AI runtime stopped unexpectedly.", true))?;
    match (envelope.ok, envelope.result, envelope.error) {
        (true, result, None) => Ok(result.unwrap_or(Value::Null)),
        (false, None, Some(error)) => Err(error),
        _ => Err(AiKitFailure::local(
            "failed",
            "The AI runtime returned an invalid answer.",
            true,
        )),
    }
}

#[cfg(test)]
#[path = "ai_kit_tests.rs"]
mod tests;
