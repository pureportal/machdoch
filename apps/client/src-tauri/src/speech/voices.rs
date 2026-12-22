use super::{settings, SpeechService};
use crate::ai_kit::{self,AiKitCall,AiKitFailure,AiKitLimits,AiKitRequest};
use rusqlite::OptionalExtension;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

const LIBRARY_TIMEOUT_MS:u64=60_000;
const KIT_LIMITS:AiKitLimits=AiKitLimits{output_bytes:8*1024*1024,timeout:Duration::from_secs(75)};

fn library(call:AiKitCall,mut request:Value)->AiKitRequest{
    request["timeoutMs"]=json!(LIBRARY_TIMEOUT_MS);
    AiKitRequest{call,provider:"fish",request}
}

async fn ask(request:&AiKitRequest,key:&str)->Result<Value,AiKitFailure>{
    ai_kit::call(request,key,KIT_LIMITS,&CancellationToken::new()).await
}

fn message(error:AiKitFailure)->String{
    match (error.code.as_str(),error.status){
        (_,Some(401|403))=>"Fish authentication failed. Check the API key and voice access.",
        (_,Some(402))=>"Fish credit is insufficient. Add credit before retrying.",
        (_,Some(404))=>"This Fish voice is unavailable or private. Choose an accessible voice.",
        (_,Some(429))=>"Fish concurrency is exhausted. Wait for other requests before retrying.",
        (_,Some(400|422))=>"Fish rejected this request. Check the voice parameters.",
        (_,Some(_))=>"Fish could not complete the request. Review it before retrying.",
        ("invalid_output",None)=>"Fish returned malformed response data.",
        _=>"Fish could not be reached. Check the connection and try again.",
    }.to_string()
}

pub(super) fn list_request(input:&Value)->Result<AiKitRequest,String>{
    let page=input["page"].as_u64().filter(|page|*page>=1).ok_or("Use a voice page starting at 1.")?;
    let page_size=input["pageSize"].as_u64().filter(|size|(1..=100).contains(size)).ok_or("Use a voice page size from 1 to 100.")?;
    let mut request=json!({"page":page,"pageSize":page_size,"own":input["own"]==true});
    for field in ["search","language"]{
        if let Some(value)=input[field].as_str(){request[field]=json!(value);}
    }
    Ok(library(AiKitCall::Voices,request))
}

pub(super) fn mutation_request(action:&str,id:&str,changes:&Value)->AiKitRequest{
    let mut request=json!({"voice":id,"retry":false});
    if action=="delete"{return library(AiKitCall::DeleteVoice,request);}
    if let Some(name)=changes.get("name"){request["name"]=name.clone();}
    if let Some(visibility)=changes.get("visibility"){request["visibility"]=if visibility=="unlist"{json!("unlisted")}else{visibility.clone()};}
    library(AiKitCall::UpdateVoice,request)
}

fn voice(service:&Arc<SpeechService>,value:&Value)->Result<Value,String>{
    let id=value["id"].as_str().ok_or("Fish returned a voice without an ID.")?;
    let favorite=service.with_store(|store|store.connection.query_row("SELECT 1 FROM speech_voice_favorites WHERE id=?1",[id],|_|Ok(true)).optional().map(|value|value.unwrap_or(false)).map_err(|error|error.to_string()))?;
    let normalized=super::voice_metadata::normalize(value,favorite,&super::timestamp())?;
    service.with_store(|store|super::store::SpeechStore::record_voice_observation(&store.connection,&normalized))?;
    Ok(normalized)
}

fn voice_id(input:&Value)->Result<&str,String>{
    input["id"].as_str().filter(|id|!id.is_empty()&&id.len()<=128&&id.bytes().all(|byte|byte.is_ascii_alphanumeric()||b"_-".contains(&byte))).ok_or_else(||"Enter a valid Fish voice ID.".to_string())
}

pub async fn execute(service:&Arc<SpeechService>,operation:&str,input:Value)->Result<Value,String>{
    if operation=="favoriteVoice"{return service.with_store(|store|store.execute(operation,&input));}
    let key=settings::credential("fish-cloud")?.ok_or("Save a Fish Audio API key before using its voice library.")?;
    match operation{
        "listVoices"=>{
            let data=ask(&list_request(&input)?,&key).await.map_err(message)?;
            let voices=data["voices"].as_array().ok_or("Fish returned an invalid voice page.")?.iter().map(|value|voice(service,value)).collect::<Result<Vec<_>,_>>()?;
            Ok(json!({"voices":voices,"total":data["total"]}))
        },
        "getVoice"=>{let id=voice_id(&input)?;voice(service,&ask(&library(AiKitCall::Voice,json!({"voice":id})),&key).await.map_err(message)?)},
        "deleteVoice"|"updateVoice"=>{
            let id=voice_id(&input)?;
            let action=if operation=="deleteVoice"{"delete"}else{"update"};
            let pending=service.with_store(|store|store.begin_voice_mutation(action,&input,&super::timestamp()))?;
            let attempt=pending["id"].as_str().ok_or("The voice change attempt is missing.")?;
            let status=match ask(&mutation_request(action,id,&pending["changes"]),&key).await{Ok(_)=>Some(200),Err(error)=>error.status};
            service.with_store(|store|store.finish_voice_mutation(attempt,status,&super::timestamp()))
        },
        "checkVoiceMutation"=>{
            if input.as_object().is_none_or(|fields|fields.len()!=1||!fields.contains_key("id")){return Err("Choose one voice change attempt to check.".into());}
            let attempt=voice_id(&input)?;
            let pending=service.with_store(|store|store.voice_mutation_for_check(attempt,&super::timestamp()))?;
            if pending["state"]!="uncertain"{return Ok(pending);}
            let id=pending["voiceId"].as_str().ok_or("The voice deletion target is unavailable.")?;
            let (status,observed)=match ask(&library(AiKitCall::Voice,json!({"voice":id})),&key).await{
                Ok(value)=>(200,Some(voice(service,&value)?)),
                Err(error)=>(error.status.ok_or("The voice change is still uncertain. Check again when Fish is reachable.")?,None),
            };
            service.with_store(|store|store.observe_voice_mutation(attempt,status,observed.as_ref(),&super::timestamp()))
        },
        _=>Err("Unknown speech voice operation.".to_string()),
    }
}

#[cfg(test)]
#[path="voices_tests.rs"]
mod tests;
