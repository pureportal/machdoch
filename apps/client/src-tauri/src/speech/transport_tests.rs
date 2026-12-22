use super::*;
use serde_json::json;

fn packed(metadata: Value, audio: Option<&[u8]>) -> Vec<u8> {
    let encoded = rmp_serde::to_vec_named(&metadata).unwrap();
    let mut value = rmpv::decode::read_value(&mut Cursor::new(encoded)).unwrap();
    if let Some(audio) = audio {
        let rmpv::Value::Map(fields) = &mut value else {
            panic!("Expected a MessagePack object");
        };
        fields.push((
            rmpv::Value::from("audio"),
            rmpv::Value::Binary(audio.to_vec()),
        ));
    }
    let mut encoded = Vec::new();
    rmpv::encode::write_value(&mut encoded, &value).unwrap();
    encoded
}

#[test]
fn wav_header_describes_exact_pcm_sample_count() {
    let header = wav_header_for(48_000, SAMPLE_RATE, CHANNELS).unwrap();
    assert_eq!(&header[0..4], b"RIFF");
    assert_eq!(u32::from_le_bytes(header[4..8].try_into().unwrap()), 48_036);
    assert_eq!(&header[8..16], b"WAVEfmt ");
    assert_eq!(u32::from_le_bytes(header[16..20].try_into().unwrap()), 16);
    assert_eq!(u16::from_le_bytes(header[20..22].try_into().unwrap()), 1);
    assert_eq!(u16::from_le_bytes(header[22..24].try_into().unwrap()), 1);
    assert_eq!(u32::from_le_bytes(header[24..28].try_into().unwrap()), 24_000);
    assert_eq!(u32::from_le_bytes(header[28..32].try_into().unwrap()), 48_000);
    assert_eq!(u16::from_le_bytes(header[32..34].try_into().unwrap()), 2);
    assert_eq!(u16::from_le_bytes(header[34..36].try_into().unwrap()), 16);
    assert_eq!(&header[36..40], b"data");
    assert_eq!(u32::from_le_bytes(header[40..44].try_into().unwrap()), 48_000);
}

#[test]
fn wav_rejects_empty_partial_and_overflowing_audio() {
    for bytes in [0, 1, 3, u64::from(u32::MAX - 35), u64::MAX] {
        assert!(wav_header_for(bytes, SAMPLE_RATE, CHANNELS).is_err());
    }
    assert!(wav_header_for(2, SAMPLE_RATE, CHANNELS).is_ok());
    assert!(wav_header_for(u64::from(u32::MAX - 37), SAMPLE_RATE, CHANNELS).is_ok());
}

#[test]
fn sse_handles_bytewise_crlf_utf8_comments_and_metadata_fields() {
    let wire = ": heartbeat\r\nid: 1\r\nretry: 1000\r\nevent: message\r\ndata: {\"audio_base64\":\"AQI=\",\"content\":\"Grüße\"}\r\n\r\n";
    let mut decoder = SseDecoder::default();
    let mut messages = Vec::new();
    for byte in wire.as_bytes() {
        messages.extend(decoder.push(&[*byte]).unwrap());
    }
    decoder.finish().unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["content"], "Grüße");
    assert_eq!(messages[0]["audio_base64"], "AQI=");
}

#[test]
fn sse_handles_multiline_data_and_bare_carriage_returns() {
    let mut decoder = SseDecoder::default();
    let messages = decoder.push(b"data: {\"audio_base64\":\rdata: \"AQI=\"}\r\r").unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["audio_base64"], "AQI=");
    decoder.finish().unwrap();
}

#[test]
fn sse_appends_each_audio_packet_in_arrival_order() {
    let mut decoder = SseDecoder::default();
    let messages = decoder.push(
        b"data: {\"audio_base64\":\"AQ==\"}\n\ndata: {\"audio_base64\":\"AgM=\"}\n\n",
    ).unwrap();
    let audio: Vec<_> = messages.iter().map(|message| message["audio_base64"].clone()).collect();
    assert_eq!(audio, ["AQ==", "AgM="]);
}

#[test]
fn sse_rejects_incomplete_events_even_after_valid_audio() {
    for tail in ["data: {", "data: {\"audio_base64\":\"AQI=\"}\n", "data:\n", "event: message\n"] {
        let mut decoder = SseDecoder::default();
        assert_eq!(decoder.push(b"data: {\"audio_base64\":\"AQI=\"}\n\n").unwrap().len(), 1);
        decoder.push(tail.as_bytes()).unwrap();
        assert!(decoder.finish().is_err());
    }
}

#[test]
fn sse_rejects_malformed_json_empty_data_invalid_utf8_and_oversized_events() {
    for wire in [
        b"data: nope\n\n".as_slice(),
        b"data: []\n\n".as_slice(),
        b"data:\n\n".as_slice(),
        b"data: \xff\n\n".as_slice(),
    ] {
        assert!(SseDecoder::default().push(wire).is_err());
    }
    assert!(SseDecoder::default().push(&vec![b'x'; MAX_MESSAGE_BYTES + 1]).is_err());
}

#[test]
fn sse_provider_errors_do_not_expose_provider_content() {
    let secret = "private-source-and-key";
    let mut decoder = SseDecoder::default();
    let error = decoder.push(format!("event: error\ndata: {{\"error\":\"{secret}\"}}\n\n").as_bytes()).unwrap_err();
    assert!(!error.contains(secret));
}

#[test]
fn live_audio_uses_messagepack_binary() {
    let wire = packed(json!({"event": "audio"}), Some(&[1, 2, 3, 4]));
    match live_event(&wire).unwrap() {
        LiveEvent::Audio(bytes) => assert_eq!(bytes, [1, 2, 3, 4]),
        LiveEvent::Finish => panic!("Expected binary audio"),
    }
    assert!(live_event(&packed(json!({"event": "audio", "audio": [1, 2]}), None)).is_err());
    assert!(live_event(&packed(json!({"event": "audio"}), None)).is_err());
}

#[test]
fn live_only_accepts_finish_with_stop_reason() {
    assert!(matches!(
        live_event(&packed(json!({"event": "finish", "reason": "stop"}), None)).unwrap(),
        LiveEvent::Finish
    ));
    for metadata in [
        json!({"event": "finish"}),
        json!({"event": "finish", "reason": "error"}),
        json!({"event": "finish", "reason": "unknown"}),
        json!({"event": "error", "error": "private-source-and-key"}),
        json!({"event": "unexpected"}),
    ] {
        let error = live_event(&packed(metadata, None)).err().unwrap();
        assert!(!error.contains("private-source-and-key"));
    }
}

#[test]
fn live_rejects_malformed_trailing_duplicate_and_oversized_frames() {
    assert!(live_event(&[]).is_err());
    assert!(live_event(&[0xc1]).is_err());
    let mut nested = vec![0x91; 64];
    nested.push(0xc0);
    assert!(live_event(&nested).is_err());
    assert!(live_event(&[0xdf, 0xff, 0xff, 0xff, 0xff]).is_err());
    assert!(live_event(&vec![0; MAX_MESSAGE_BYTES + 1]).is_err());
    let mut wire = packed(json!({"event": "finish", "reason": "stop"}), None);
    wire.push(0xc0);
    assert!(live_event(&wire).is_err());
    let duplicate = rmpv::Value::Map(vec![
        (rmpv::Value::from("event"), rmpv::Value::from("finish")),
        (rmpv::Value::from("event"), rmpv::Value::from("finish")),
        (rmpv::Value::from("reason"), rmpv::Value::from("stop")),
    ]);
    let mut wire = Vec::new();
    rmpv::encode::write_value(&mut wire, &duplicate).unwrap();
    assert!(live_event(&wire).is_err());
}
