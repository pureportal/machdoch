use base64::{engine::general_purpose::STANDARD,Engine};
use serde::Deserialize;
use serde_json::{json,Value};
use std::{path::Path,sync::atomic::{AtomicBool,Ordering},time::Duration};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;
use crate::ai_kit::{self,AiKitCall,AiKitFailure,AiKitLimits,AiKitRequest};

const SPEECH_TIMEOUT_MS:u64=900_000;
const KIT_LIMITS:AiKitLimits=AiKitLimits{output_bytes:128*1024*1024,timeout:Duration::from_secs(920)};

#[derive(Debug)]
pub struct RenderResult{pub duration:f64,pub sample_rate:u32,pub channels:u16,pub provider_response:Value}

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct KitSpeech{audio:KitAudio,model:Option<String>,request_id:Option<String>}

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct KitAudio{media_type:String,data:String}

fn label(backend:&str)->&'static str{if backend=="openai"{"OpenAI"}else{"Google"}}

pub(super) fn kit_request(backend:&str,pinned:&Value)->Result<AiKitRequest,String>{
    let provider=match backend{"openai"=>"openai","google"=>"gemini",_=>return Err("Choose a supported assistant speech backend.".into())};
    let mut request=pinned.as_object().cloned().ok_or("Supply the pinned speech provider request.")?;
    request.insert("timeoutMs".into(),json!(SPEECH_TIMEOUT_MS));
    request.insert("retry".into(),json!(false));
    Ok(AiKitRequest{call:AiKitCall::Speak,provider,request:Value::Object(request)})
}

pub async fn render(backend:&str,key:&str,pinned:&Value,output:&Path,cancel:CancellationToken,dispatched:&AtomicBool)->Result<RenderResult,String>{
    if cancel.is_cancelled(){return Err("Speech cancelled.".into());}
    if key.trim().is_empty()||key.chars().any(char::is_control){return Err("Save a valid API key before rendering speech.".into());}
    let request=kit_request(backend,pinned)?;
    let file=std::fs::OpenOptions::new().create_new(true).write(true).open(output).map_err(|_|"Speech output could not be created. Check free disk space and choose an unused path.")?;
    dispatched.store(true,Ordering::SeqCst);
    let result=ai_kit::call(&request,key,KIT_LIMITS,&cancel).await;
    let saved=save(backend,result,tokio::fs::File::from_std(file),output,dispatched).await;
    if saved.is_err(){tokio::fs::remove_file(output).await.map_err(|_|"Incomplete speech audio could not be removed. Clean the speech working directory before retrying.")?;}
    saved
}

fn failure(backend:&str,failure:AiKitFailure,dispatched:&AtomicBool)->String{
    if !failure.uncertain{dispatched.store(false,Ordering::SeqCst);}
    match (failure.code.as_str(),failure.status){
        ("canceled",_)=>"Speech cancelled.".into(),
        ("timeout",_)=>"Speech request timed out. Review usage before retrying.".into(),
        (_,Some(status))=>crate::speech_error::response_error(label(backend),status),
        _ if failure.uncertain=>"The speech provider connection failed. Review usage before retrying.".into(),
        _=>format!("{} speech could not start. Check the speech settings before retrying.",label(backend)),
    }
}

pub(super) async fn save(backend:&str,result:Result<Value,AiKitFailure>,mut file:tokio::fs::File,output:&Path,dispatched:&AtomicBool)->Result<RenderResult,String>{
    let speech:KitSpeech=serde_json::from_value(result.map_err(|error|failure(backend,error,dispatched))?).map_err(|_|"The speech provider returned malformed audio data. Review usage before retrying.")?;
    if speech.audio.media_type!="audio/wav"{return Err("The speech provider returned a different audio format. Review usage before retrying.".into());}
    let audio=STANDARD.decode(speech.audio.data).map_err(|_|"The speech provider returned invalid audio encoding. Review usage before retrying.")?;
    file.write_all(&audio).await.map_err(|_|"Speech audio could not be saved. Check free disk space.")?;drop(audio);
    file.flush().await.map_err(|_|"Speech audio could not be flushed.")?;file.sync_all().await.map_err(|_|"Speech audio could not be committed.")?;drop(file);
    let path=output.to_owned();let (duration,sample_rate,channels)=tokio::task::spawn_blocking(move||super::reference_audio::inspect_wav(&path)).await.map_err(|_|"Speech audio validation could not finish.")?.map_err(|_|"The provider returned invalid or incomplete WAV audio. Review usage before retrying.".to_string())?;
    let provider_response=super::provider_response::assistant(backend,speech.model.as_deref(),speech.request_id.as_deref())?;
    Ok(RenderResult{duration,sample_rate,channels,provider_response})
}

#[cfg(test)]
#[path="assistant_transport_tests.rs"]
mod tests;
