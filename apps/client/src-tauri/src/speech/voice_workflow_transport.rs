use base64::{engine::general_purpose::STANDARD,Engine};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::sync::atomic::{AtomicBool,Ordering};
use std::time::Duration;
use tokio_util::sync::CancellationToken;
use crate::ai_kit::{self,AiKitCall,AiKitFailure,AiKitLimits,AiKitRequest};

const WORKFLOW_TIMEOUT_MS:u64=180_000;
const KIT_LIMITS:AiKitLimits=AiKitLimits{output_bytes:96*1024*1024,timeout:Duration::from_secs(200)};

pub async fn request(key:&str,snapshot:&Value,read:impl FnMut(&str)->Result<Vec<u8>,String>,cancel:CancellationToken,dispatched:&AtomicBool)->Result<Value,String>{
    if cancel.is_cancelled(){return Err("Voice request cancelled.".into());}
    if key.trim().is_empty()||key.chars().any(char::is_control){return Err("Save a valid Fish Audio API key before starting voice work.".into());}
    let request=kit_request(snapshot,read)?;
    dispatched.store(true,Ordering::SeqCst);
    let result=ai_kit::call(&request,key,KIT_LIMITS,&cancel).await.map_err(|error|failure(error,dispatched))?;
    if request.call==AiKitCall::DesignVoice{candidates(result,snapshot)}else{Ok(result)}
}

pub(super) fn kit_request(snapshot:&Value,mut read:impl FnMut(&str)->Result<Vec<u8>,String>)->Result<AiKitRequest,String>{
    if snapshot["operation"]=="designVoice"{
        return Ok(AiKitRequest{call:AiKitCall::DesignVoice,provider:"fish",request:json!({"model":"voice-design-1","description":snapshot["input"]["description"],"text":snapshot["input"]["text"],"count":2,"timeoutMs":WORKFLOW_TIMEOUT_MS,"retry":false})});
    }
    if snapshot["operation"]!="createVoice"{return Err("Choose a supported Fish voice operation.".into());}
    let name=snapshot["input"]["name"].as_str().ok_or("The pinned voice name is missing.")?;
    let mut samples=Vec::new();let mut total=0usize;
    for (index,reference) in snapshot["references"].as_array().ok_or("The pinned voice references are missing.")?.iter().enumerate(){
        let id=reference["asset"]["id"].as_str().ok_or("The reference identity is missing.")?;
        let bytes=read(id)?;total+=bytes.len();
        if bytes.is_empty()||bytes.len()>16*1024*1024||total>128*1024*1024{return Err("The voice references exceed their admitted upload guards.".into());}
        if format!("{:x}",Sha256::digest(&bytes))!=reference["asset"]["sha256"].as_str().ok_or("The pinned reference hash is missing.")?{return Err("A voice reference changed after admission. Reimport it before creating a voice.".into());}
        let transcript=reference["transcript"].as_str().ok_or("The pinned reference transcript is missing.")?;
        samples.push(json!({"audio":{"name":format!("reference-{index}.wav"),"mediaType":"audio/wav","data":STANDARD.encode(&bytes)},"text":transcript}));
    }
    let mut request=json!({"name":name,"samples":samples,"visibility":"private","enhanceAudio":false,"generatePreview":false,"timeoutMs":WORKFLOW_TIMEOUT_MS,"retry":false});
    if let Some(signature)=snapshot["candidate"]["signature"].as_str(){request["signatures"]=json!([signature]);}
    Ok(AiKitRequest{call:AiKitCall::CreateVoice,provider:"fish",request})
}

fn failure(error:AiKitFailure,dispatched:&AtomicBool)->String{
    if !error.uncertain{dispatched.store(false,Ordering::SeqCst);}
    match (error.code.as_str(),error.status){
        ("canceled",_)=>"Voice request cancelled.".into(),
        ("timeout",_)=>"The Fish voice request timed out. Review saved results and usage before retrying.".into(),
        (_,Some(status))=>crate::speech_error::response_error("Fish Audio",status),
        _ if error.uncertain=>"The Fish voice connection was interrupted. Review saved results and account usage before retrying.".into(),
        _=>"Fish voice work could not start. Check the voice request before retrying.".into(),
    }
}

pub(super) fn candidates(mut value:Value,snapshot:&Value)->Result<Value,String>{
    let response_hash=format!("{:x}",Sha256::digest(serde_json::to_vec(&value).map_err(|_|"Fish voice data could not be hashed.")?));
    let candidates=value["candidates"].as_array_mut().filter(|candidates|candidates.len()==2).ok_or("Fish did not return both requested candidates. Review account usage before generating again.")?;
    let mut ids=std::collections::HashSet::new();let mut indexes=std::collections::HashSet::new();
    for candidate in candidates.iter_mut(){
        let id=candidate["id"].as_str().filter(|id|!id.is_empty()&&id.len()<=128&&id.bytes().all(|byte|byte.is_ascii_alphanumeric()||b"_-".contains(&byte))).ok_or("Fish returned an invalid candidate identity.")?;
        if !ids.insert(id.to_owned()){return Err("Fish returned duplicate candidate identities.".into());}
        if candidate.get("text").is_some_and(|text|!text.is_null()&&*text!=snapshot["input"]["text"]){return Err("Fish returned a different preview sentence. Review the request before generating again.".into());}
        let index=candidate["index"].as_u64().ok_or("Fish returned an invalid candidate index.")?;
        if !indexes.insert(index){return Err("Fish returned duplicate candidate indices.".into());}
        let audio=candidate["audio"]["data"].as_str().filter(|audio|audio.len()<=24*1024*1024).ok_or("Fish returned invalid or oversized candidate audio.")?;
        let decoded=STANDARD.decode(audio).map_err(|_|"Fish returned invalid candidate audio encoding.")?;
        if decoded.is_empty()||decoded.len()>16*1024*1024{return Err("Fish candidate audio exceeded its local size guard.".into());}
        candidate["responseSha256"]=json!(response_hash);
        let mut metadata=candidate.clone();metadata.as_object_mut().ok_or("The candidate metadata is invalid.")?.remove("audio");
        if serde_json::to_vec(&metadata).map_err(|_|"The candidate metadata could not be encoded.")?.len()>65536{return Err("The candidate metadata exceeded its local size guard.".into());}
    }
    candidates.sort_by_key(|candidate|candidate["index"].as_u64().unwrap());
    Ok(value)
}

#[cfg(test)]
#[path="voice_workflow_transport_tests.rs"]
mod tests;
