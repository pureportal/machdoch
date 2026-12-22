use serde_json::{json,Value};
use sha2::{Digest,Sha256};

pub fn normalize(value:&Value,favorite:bool,at:&str)->Result<Value,String>{
    let id=value["id"].as_str().filter(|id|!id.is_empty()&&id.len()<=128&&id.bytes().all(|byte|byte.is_ascii_alphanumeric()||b"_-".contains(&byte))).ok_or("Fish returned an invalid voice ID.")?;
    let name=value["name"].as_str().filter(|name|!name.trim().is_empty()&&name.chars().count()<=200&&!name.chars().any(char::is_control)).ok_or("Fish returned an invalid voice name.")?;
    let visibility=match value["visibility"].as_str(){Some("private")=>"private",Some("unlisted")=>"unlist",Some("public")=>"public",_=>return Err("Fish returned an invalid voice visibility.".into())};
    let languages=value["languages"].as_array().filter(|languages|languages.len()<=256).ok_or("Fish returned an invalid voice language list.")?;
    if languages.iter().any(|language|language.as_str().is_none_or(|language|language.is_empty()||language.len()>35||language.chars().any(char::is_control))){return Err("Fish returned an invalid voice language tag.".into());}
    let preview=value["previewUrl"].as_str();
    if let Some(preview)=preview{
        let url=url::Url::parse(preview).map_err(|_|"Fish returned an invalid voice preview URL.")?;
        if url.scheme()!="https"||url.host_str().is_none()||!url.username().is_empty()||url.password().is_some(){return Err("Fish returned an unsafe voice preview URL.".into());}
    }
    let optional=|value:&Value,maximum:usize|->Result<Value,String>{
        if value.is_null(){return Ok(Value::Null);}
        let text=value.as_str().filter(|text|text.len()<=maximum&&!text.chars().any(char::is_control)).ok_or("Fish returned invalid voice source metadata.")?;Ok(json!(text))
    };
    let author=optional(&value["author"]["name"],512)?;
    let hash=format!("{:x}",Sha256::digest(serde_json::to_vec(value).map_err(|_|"Fish voice metadata could not be hashed.")?));
    Ok(json!({"id":id,"name":name,"author":author,"languages":languages,"visibility":visibility,"previewUrl":preview,
        "rights":if value["licensed"]==true{json!("Fish reports licensed voice-owner rights; verify the account's output-use terms.")}else{Value::Null},"favorite":favorite,
        "evidence":{"provider":"fish-cloud","url":format!("https://api.fish.audio/model/{id}"),"observedAt":at,"responseSha256":hash,
            "authorId":optional(&value["author"]["id"],128)?,"source":optional(&value["source"],128)?,
            "providerCreatedAt":optional(&value["createdAt"],128)?,"providerUpdatedAt":optional(&value["updatedAt"],128)?}}))
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn voice_metadata_preserves_available_source_evidence_without_inventing_rights_or_an_immutable_model_version(){
        let response=json!({"id":"voice","name":"Voice","description":"","languages":["de"],"visibility":"private","previewUrl":null,"author":{"id":"author","name":"Owner"},"source":"voice_design","licensed":false,"createdAt":"2026-10-20T00:00:00Z","updatedAt":"2026-10-20T01:00:00Z"});
        let voice=normalize(&response,false,"2026-10-20T02:00:00Z").unwrap();assert_eq!(voice["author"],"Owner");assert!(voice["rights"].is_null());assert_eq!(voice["evidence"]["source"],"voice_design");assert_eq!(voice["evidence"]["providerUpdatedAt"],response["updatedAt"]);assert_eq!(voice["evidence"]["responseSha256"].as_str().unwrap().len(),64);assert!(voice["evidence"].get("modelVersion").is_none());
        let mut public=response;public["visibility"]=json!("public");public["licensed"]=json!(true);let public=normalize(&public,true,"2026-10-20T02:00:00Z").unwrap();assert!(public["rights"].as_str().unwrap().contains("verify"));assert_ne!(voice["evidence"]["responseSha256"],public["evidence"]["responseSha256"]);
    }
    #[test]
    fn voice_metadata_keeps_the_unlisted_visibility_in_the_app_vocabulary(){
        let voice=normalize(&json!({"id":"voice","name":"Voice","languages":[],"visibility":"unlisted","previewUrl":null,"author":null}),false,"2026-10-20T00:00:00Z").unwrap();
        assert_eq!(voice["visibility"],"unlist");assert!(voice["author"].is_null());assert!(voice["evidence"]["authorId"].is_null());
    }
    #[test]
    fn voice_metadata_rejects_invalid_identity_and_unsafe_preview_urls(){
        let response=json!({"id":"voice","name":"Voice","languages":[],"visibility":"private","previewUrl":null});
        assert!(normalize(&response,false,"2026-10-20T00:00:00Z").is_ok());
        for (field,value) in [("id",json!("bad/id")),("name",json!("Voice\nName")),("visibility",json!("unlist")),("visibility",Value::Null),("previewUrl",json!("http://private.example/audio.wav")),("languages",json!(["de\nDE"]))]{let mut invalid=response.clone();invalid[field]=value;assert!(normalize(&invalid,false,"2026-10-20T00:00:00Z").is_err());}
    }
}
