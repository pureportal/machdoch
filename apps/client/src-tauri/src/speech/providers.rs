use super::reference_audio::inspect_wav;
use super::{fish, identifier, settings, SpeechService};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::params;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;
use std::sync::atomic::{AtomicBool,Ordering};
use crate::ai_kit;


pub async fn render(service:&Arc<SpeechService>,snapshot:&Value,segment:&Value,cancel:CancellationToken,dispatched:&AtomicBool)->Result<(Value,Value,Value),String>{
    render_input(service,snapshot,segment,cancel,dispatched,None).await
}

pub async fn render_live(service:&Arc<SpeechService>,snapshot:&Value,segment:&Value,cancel:CancellationToken,dispatched:&AtomicBool)->Result<(Value,Value,Value),String>{
    let id=snapshot["jobId"].as_str().ok_or("The live job ID is missing.")?.to_owned();
    let direction=snapshot["profile"]["direction"].as_str().ok_or("The live direction is invalid.")?.to_owned();
    let stream=super::live_jobs::text(service.clone(),id,cancel.clone(),direction);
    render_input(service,snapshot,segment,cancel,dispatched,Some(Box::pin(stream))).await
}

type LiveText=std::pin::Pin<Box<dyn futures_util::Stream<Item=String>+Send>>;

async fn render_input(service:&Arc<SpeechService>,snapshot:&Value,segment:&Value,cancel:CancellationToken,dispatched:&AtomicBool,live:Option<LiveText>)->Result<(Value,Value,Value),String>{
    let started=std::time::Instant::now();
    let mut first_audio_ms=None;
    let profile=&snapshot["profile"];let backend=profile["backend"].as_str().ok_or("Choose a speech backend.")?;
    let text=super::contracts::provider_text(segment,profile)?;
    let temporary=service.with_store(|store|{let root=store.root.join("temporary");std::fs::create_dir_all(&root).map_err(|_|"Speech working storage is unavailable.")?;Ok(root.join(format!("{}.wav",identifier()?)))})?;
    let stream_key=format!("{}:{}",snapshot["jobId"].as_str().ok_or("The speech job ID is missing.")?,segment["id"].as_str().ok_or("The speech segment ID is missing.")?);
    if matches!(backend,"fish-cloud"|"sglang"){service.stream_files.lock().map_err(|_|"The speech stream registry is unavailable.")?.insert(stream_key.clone(),super::stream_read::StreamFile{path:temporary.clone(),sample_rate:if backend=="fish-cloud"{Some(24000)}else{None},channels:if backend=="fish-cloud"{Some(1)}else{None}});}
    let rendering=async{
        let (alignment,duration,rate,channels,provider_response)=match backend{
            "fish-cloud"=>{
                let key=settings::credential(backend)?.ok_or("Save a Fish Audio API key before rendering.")?;
                let mut request=super::fish_request::build(snapshot,segment,|id|reference_audio(service,id))?;
                let result=if let Some(text)=live{
                    request["text"]=json!("");
                    fish::render_live(&key,request,text,&temporary,cancel.clone(),dispatched).await?
                }else{fish::render(&service.client,&key,request,&temporary,cancel.clone(),dispatched).await?};
                first_audio_ms=result.first_audio_ms;
                (json!(result.alignment),result.frames as f64/result.sample_rate as f64,result.sample_rate,result.channels,Value::Null)
            },
            "openai"|"google"=>{
                let model=if backend=="openai"{"gpt-4o-mini-tts"}else{"gemini-3.1-flash-tts-preview"};
                let voice=if backend=="openai"{"cedar"}else{"Kore"};
                if profile["model"]!=model||profile["voiceId"]!=voice{return Err("This provider profile must use its configured assistant model and voice.".to_string())}
                if super::assistant_requests::prepare_segment(segment,profile)?!=*segment{return Err("The pinned assistant request is missing. Submit a new render.".into());}
                let key=settings::credential(backend)?.ok_or("Save the selected speech provider's API key before rendering.")?;
                let rendered=super::assistant_transport::render(&service.client,backend,&key,&segment["assistantRequest"],&temporary,cancel.clone(),dispatched).await?;
                (json!([]),rendered.duration,rendered.sample_rate,rendered.channels,rendered.provider_response)
            },
            "drama3"=>{
                let (duration,rate,channels)=super::drama3::render(service,snapshot,segment,&temporary,cancel.clone()).await?;
                (json!([]),duration,rate,channels,Value::Null)
            },
            super::qwen3_tts::BACKEND=>{
                let (duration,rate,channels)=super::qwen3_tts::render(snapshot,segment,&temporary,cancel.clone()).await?;
                (json!([]),duration,rate,channels,Value::Null)
            },
            "sglang"=>{
                let connection=&snapshot["connection"];let url=connection["url"].as_str().ok_or("Set a self-hosted speech URL.")?;
                if connection["runtimeVersion"].as_str().unwrap_or("").is_empty(){return Err("Pin the self-hosted runtime version before rendering.".to_string())}
                let mut body=json!({"model":"fishaudio/drama-3","input":text,"temperature":profile["temperature"],"top_p":profile["topP"]});
                let direction=profile["direction"].as_str().ok_or("The speech direction is invalid.")?;
                if !direction.is_empty(){body["input"]=json!(format!("[{direction}]{text}"));}
                if !profile["dictionaryIds"].as_array().ok_or("The dictionary selection is invalid.")?.is_empty(){return Err("This runtime's pronunciation-dictionary contract is unverified. Use inline phonemes or the Fish cloud profile.".into());}
                let mut references=Vec::new();
                let mut reference_bytes=0usize;
                for id in segment["referenceAssetIds"].as_array().ok_or("The reference selection is invalid.")? {
                    let id=id.as_str().ok_or("The reference ID is invalid.")?;
                    let pinned=snapshot["references"].get(id).ok_or("The immutable reference transcript is missing.")?;
                    let audio=reference_audio(service,id)?;
                    reference_bytes+=audio.len();
                    if reference_bytes>24*1024*1024{return Err("Trim self-hosted references below the local 24 MiB aggregate upload guard.".into());}
                    references.push(json!({"audio_path":format!("data:audio/wav;base64,{}",STANDARD.encode(audio)),"text":pinned["transcript"]}));
                }
                if !references.is_empty(){body["references"]=json!(references);}
                let key=settings::credential(backend)?;
                let rendered=super::sglang_transport::render(&service.client,url,key.as_deref(),body,&temporary,cancel.clone(),dispatched,|rate,channels|{
                    let mut streams=service.stream_files.lock().map_err(|_|"The speech stream registry is unavailable.")?;
                    let stream=streams.get_mut(&stream_key).ok_or("The active speech stream is missing.")?;stream.sample_rate=Some(rate);stream.channels=Some(channels);Ok(())
                }).await?;
                first_audio_ms=rendered.first_audio_ms;
                (json!([]),rendered.audio.frames as f64/rendered.audio.sample_rate as f64,rendered.audio.sample_rate,rendered.audio.channels,rendered.provider_response)
            },
            _=>return Err("Choose a supported speech backend.".to_string()),
        };
        let asset=super::asset_commit::import(service,&temporary,duration,rate,channels,Some(&cancel),|store,asset| {
            let job_id=snapshot["jobId"].as_str().ok_or("The speech job identity is missing.")?;
            let state:String=store.connection.query_row("SELECT state FROM jobs WHERE id=?1",[job_id],|row|row.get(0)).map_err(|error|error.to_string())?;
            if state!="running" { return Err("The speech job is no longer running.".into()); }
            store.connection.execute("INSERT INTO speech_request_assets(job_id,asset_id) VALUES(?1,?2) ON CONFLICT DO NOTHING",params![job_id,asset["id"].as_str()]).map_err(|error|error.to_string())?;
            Ok(asset)
        })?;
        if matches!(backend,"fish-cloud"|"sglang") {
            let mut streams=service.stream_files.lock().map_err(|_|"The speech stream registry is unavailable.")?;
            if let Some(stream)=streams.get_mut(&stream_key) {
                stream.path=std::path::PathBuf::from(asset["path"].as_str().ok_or("The committed speech audio path is missing.")?);
            }
        }
        Ok((asset,alignment,provider_response))
    };
    let result=if super::runs_on_device(backend){rendering.await}else{tokio::select!{biased;_=cancel.cancelled()=>Err("Speech cancelled.".to_string()),result=rendering=>result}};
    let elapsed=started.elapsed().as_secs_f64()*1000.0;
    if result.is_err(){service.stream_files.lock().map_err(|_|"The speech stream registry is unavailable.")?.remove(&stream_key);}
    if temporary.exists(){std::fs::remove_file(&temporary).map_err(|_|"Speech working audio could not be cleaned up.".to_string())?;}
    let duration=result.as_ref().ok().and_then(|(asset,_,_)|asset["duration"].as_f64());
    service.with_store(|store|store.record_request_measurement(snapshot,segment,"provider",elapsed,first_audio_ms,duration,if result.is_ok(){"completed"}else if cancel.is_cancelled(){"cancelled"}else{"failed"},dispatched.load(Ordering::SeqCst)))?;
    result
}


fn reference_audio(service:&Arc<SpeechService>,id:&str)->Result<Vec<u8>,String>{
    super::asset_io::open(service,id,None)?.read_bytes(16*1024*1024)
}

pub fn import_reference(service:&Arc<SpeechService>,input:&Value)->Result<Value,String>{
    let path=input["path"].as_str().ok_or("Choose a reference recording.")?;
    let transcript=input["transcript"].as_str().filter(|value|!value.trim().is_empty()).ok_or("Add an accurate reference transcript.")?;
    let rights=input["rightsEvidence"].as_str().filter(|value|!value.trim().is_empty()).ok_or("Record the voice owner's permission or applicable rights.")?;
    let path=Path::new(path);let metadata=std::fs::metadata(path).map_err(|_|"The reference recording could not be read.")?;if metadata.len()>64*1024*1024{return Err("Trim the reference below the local 64 MiB import guard.".to_string())}
    let(duration,rate,channels)=inspect_wav(path)?;
    super::asset_commit::import(service,path,duration,rate,channels,None,|store,asset|{store.connection.execute("INSERT INTO speech_references(asset_id,transcript,rights) VALUES(?1,?2,?3) ON CONFLICT(asset_id) DO UPDATE SET transcript=excluded.transcript,rights=excluded.rights",params![asset["id"].as_str(),transcript,rights]).map_err(|error|error.to_string())?;Ok(asset)})
}

const VERIFY_LIMITS:ai_kit::AiKitLimits=ai_kit::AiKitLimits{output_bytes:64*1024,timeout:std::time::Duration::from_secs(120)};

fn kit_provider(backend:&str)->Option<&'static str>{
    match backend{"openai"=>Some("openai"),"google"=>Some("gemini"),"fish-cloud"=>Some("fish"),_=>None}
}

fn kit_connection_error(error:&ai_kit::AiKitFailure)->String{
    match (error.code.as_str(),error.status){
        ("unreachable"|"timeout"|"blocked_endpoint",_)=>"The speech backend could not be reached. Check its URL and network connection.".to_string(),
        (_,Some(status))=>format!("Connection test failed (HTTP {status}). Check the key and account access."),
        _=>"Connection test failed. Check the key and account access.".to_string(),
    }
}

async fn verify_with_kit(provider:&'static str,key:Option<String>)->Result<(),String>{
    let key=key.ok_or("Save the speech provider's API key before testing the connection.")?;
    let request=ai_kit::AiKitRequest{call:ai_kit::AiKitCall::Verify,provider,request:Value::Null};
    ai_kit::call(&request,&key,VERIFY_LIMITS,&CancellationToken::new()).await.map(|_|()).map_err(|error|kit_connection_error(&error))
}

async fn verify_self_hosted(service:&Arc<SpeechService>,backend:&str,connection:&Value)->Result<(),String>{
    if backend!="sglang"{return Err("Choose a supported speech backend.".to_string())}
    let url=format!("{}/v1/models",connection["url"].as_str().ok_or("Set the runtime URL.")?);
    let mut request=service.client.get(url).timeout(std::time::Duration::from_secs(30));
    if let Some(key)=settings::credential(backend)?{request=request.bearer_auth(key)}
    match request.send().await{
        Ok(response) if response.status().is_success()=>Ok(()),
        Ok(response)=>Err(format!("Connection test failed (HTTP {}). Check the key and account access.",response.status().as_u16())),
        Err(_)=>Err("The speech backend could not be reached. Check its URL and network connection.".to_string()),
    }
}

pub async fn test_connection(service:&Arc<SpeechService>,input:&Value)->Result<Value,String>{
    let backend=input["backend"].as_str().ok_or("Choose a speech connection.")?;
    if backend=="drama3"{super::drama3::check().await?;return Ok(super::drama3_model::connection());}
    if backend==super::qwen3_tts::BACKEND{super::qwen3_tts::check().await?;return Ok(super::qwen3_tts::connection());}
    let current=service.with_store(|store|settings::settings(store))?;
    let mut connection=current["connections"].as_array().and_then(|values|values.iter().find(|value|value["backend"]==backend)).cloned().ok_or("Choose a supported speech backend.")?;
    let outcome=match kit_provider(backend){Some(provider)=>verify_with_kit(provider,settings::credential(backend)?).await,None=>verify_self_hosted(service,backend,&connection).await};
    connection["healthy"]=json!(outcome.is_ok());
    connection["error"]=match outcome{Ok(())=>Value::Null,Err(error)=>json!(error)};
    Ok(connection)
}

#[cfg(test)]
mod tests{
    use super::*;

    fn failure(code:&str,status:Option<u16>)->ai_kit::AiKitFailure{
        ai_kit::AiKitFailure{code:code.into(),message:"Provider said no.".into(),uncertain:false,status,request_id:None}
    }

    #[test]
    fn speech_api_backends_verify_through_the_kit_providers(){
        assert_eq!(kit_provider("openai"),Some("openai"));
        assert_eq!(kit_provider("google"),Some("gemini"));
        assert_eq!(kit_provider("fish-cloud"),Some("fish"));
        assert_eq!(kit_provider("sglang"),None);
    }

    #[test]
    fn fish_probes_match_the_recorded_kit_request(){
        let recorded:Value=serde_json::from_str(include_str!("../../../src/core/__test__/fixtures/ai-kit/verify-fish.json")).unwrap();
        let request=ai_kit::AiKitRequest{call:ai_kit::AiKitCall::Verify,provider:kit_provider("fish-cloud").unwrap(),request:Value::Null};
        assert_eq!(serde_json::to_value(&request).unwrap(),recorded["input"]);
        assert_eq!(recorded["output"],json!({"ok":true,"result":null}));
    }

    #[test]
    fn recorded_kit_rejections_become_connection_errors(){
        let recorded:Value=serde_json::from_str(include_str!("../../../src/core/__test__/fixtures/ai-kit/verify-gemini-invalid-key.json")).unwrap();
        let failure:ai_kit::AiKitFailure=serde_json::from_value(recorded["output"]["error"].clone()).unwrap();
        assert_eq!(kit_connection_error(&failure),"Connection test failed (HTTP 400). Check the key and account access.");
    }

    #[test]
    fn kit_failures_become_connection_errors_without_provider_text(){
        assert_eq!(kit_connection_error(&failure("invalid_key",Some(401))),"Connection test failed (HTTP 401). Check the key and account access.");
        assert_eq!(kit_connection_error(&failure("unreachable",None)),"The speech backend could not be reached. Check its URL and network connection.");
        assert_eq!(kit_connection_error(&failure("missing_key",None)),"Connection test failed. Check the key and account access.");
        for code in ["invalid_key","unreachable","missing_key"]{assert!(!kit_connection_error(&failure(code,Some(403))).contains("Provider said no"));}
    }
}
