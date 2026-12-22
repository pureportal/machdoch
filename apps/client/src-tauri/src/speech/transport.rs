use std::io::Cursor;

use serde_json::{Map, Value};

#[cfg(test)]
use super::super::pcm::{wav_header_for, CHANNELS, SAMPLE_RATE};
pub(super) const MAX_MESSAGE_BYTES: usize = 2 * 1024 * 1024;

#[cfg(test)]
use super::super::sse::SseDecoder;

pub(super) enum LiveEvent {
    Audio(Vec<u8>),
    Finish,
}

pub(super) fn live_event(bytes: &[u8]) -> Result<LiveEvent, String> {
    if bytes.is_empty() || bytes.len() > MAX_MESSAGE_BYTES {
        return Err("Fish WebSocket message exceeded the size limit or was empty.".into());
    }
    let mut cursor = Cursor::new(bytes);
    let decoded = rmpv::decode::read_value_with_max_depth(&mut cursor, 32)
        .map_err(|_| "Fish returned malformed MessagePack.")?;
    if cursor.position() != bytes.len() as u64 {
        return Err("Fish returned trailing MessagePack data.".into());
    }
    let fields = decoded.as_map().ok_or("Fish returned an invalid WebSocket event.")?;
    let mut audio = None;
    let mut metadata = Map::new();
    for (key, value) in fields {
        let key = key.as_str().ok_or("Fish returned an invalid WebSocket field.")?;
        if key == "audio" {
            if audio.is_some() {
                return Err("Fish returned a duplicate WebSocket field.".into());
            }
            let rmpv::Value::Binary(bytes) = value else {
                return Err("Fish returned invalid binary audio.".into());
            };
            audio = Some(bytes.clone());
        } else if metadata.insert(key.to_owned(), messagepack_json(value, 0)?).is_some() {
            return Err("Fish returned a duplicate WebSocket field.".into());
        }
    }
    match metadata.get("event").and_then(Value::as_str) {
        Some("audio") => Ok(LiveEvent::Audio(audio.ok_or("Fish WebSocket event is missing audio.")?)),
        Some("finish") if metadata.get("reason").and_then(Value::as_str) == Some("stop") => {
            if audio.is_some() {
                return Err("Fish returned audio in a finish event.".into());
            }
            Ok(LiveEvent::Finish)
        }
        Some("finish") | Some("error") => Err("Fish speech session failed.".into()),
        _ => Err("Fish returned an unexpected WebSocket event.".into()),
    }
}

fn messagepack_json(value: &rmpv::Value, depth: usize) -> Result<Value, String> {
    if depth > 32 {
        return Err("Fish MessagePack nesting exceeded the limit.".into());
    }
    match value {
        rmpv::Value::Nil => Ok(Value::Null),
        rmpv::Value::Boolean(value) => Ok(Value::Bool(*value)),
        rmpv::Value::Integer(value) => value.as_u64().map(Value::from)
            .or_else(|| value.as_i64().map(Value::from))
            .ok_or_else(|| "Fish returned an invalid MessagePack integer.".into()),
        rmpv::Value::F32(value) => finite_number(f64::from(*value)),
        rmpv::Value::F64(value) => finite_number(*value),
        rmpv::Value::String(value) => value.as_str().map(|value| Value::String(value.to_owned()))
            .ok_or_else(|| "Fish returned invalid MessagePack text.".into()),
        rmpv::Value::Array(values) => values.iter()
            .map(|value| messagepack_json(value, depth + 1))
            .collect::<Result<Vec<_>, _>>().map(Value::Array),
        rmpv::Value::Map(fields) => {
            let mut object = Map::new();
            for (key, value) in fields {
                let key = key.as_str().ok_or("Fish returned an invalid MessagePack key.")?;
                if object.insert(key.to_owned(), messagepack_json(value, depth + 1)?).is_some() {
                    return Err("Fish returned a duplicate MessagePack field.".into());
                }
            }
            Ok(Value::Object(object))
        }
        _ => Err("Fish returned an unsupported MessagePack value.".into()),
    }
}

fn finite_number(value: f64) -> Result<Value, String> {
    serde_json::Number::from_f64(value).map(Value::Number)
        .ok_or_else(|| "Fish returned a nonfinite MessagePack number.".into())
}

#[cfg(test)]
#[path = "transport_tests.rs"]
mod tests;
