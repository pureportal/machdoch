use std::{process::Stdio, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::Command,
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

pub(crate) async fn call_at(
    request: &AiKitRequest,
    connection: AiKitConnection<'_>,
    limits: AiKitLimits,
    cancel: &CancellationToken,
) -> Result<Value, AiKitFailure> {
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
    exchange(Command::from(shared.command), input, limits, cancel).await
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
    mut command: Command,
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
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let mut child = command
        .spawn()
        .map_err(|_| AiKitFailure::local("failed", "The AI runtime could not start.", false))?;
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
