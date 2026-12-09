use keyring::Entry;
use serde::{Deserialize, Serialize};

use super::{http, sign_in::SignInSecrets};

const KEYCHAIN_SERVICE: &str = "machdoch.cloud";
const ENROLLMENT_RESOURCE: &str = "/api/enroll";
const ENROLLMENT_SCOPE: &str = "mcp:write";
const MAX_OAUTH_RESPONSE_BYTES: usize = 16 * 1024;

#[derive(Deserialize)]
struct RegisteredClient {
    client_id: String,
}

#[derive(Deserialize)]
pub(super) struct CloudTokens {
    pub(super) access_token: String,
    refresh_token: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredCredential<'a> {
    client_id: &'a str,
    refresh_token: &'a str,
}

pub(super) fn loopback_redirect_uri(port: u16) -> String {
    format!("http://127.0.0.1:{port}/callback")
}

pub(super) async fn register_client(
    client: &reqwest::Client,
    origin: &url::Url,
    redirect_uri: &str,
) -> Result<String, String> {
    let endpoint = endpoint(origin, "/oauth/register")?;
    let response = client
        .post(endpoint)
        .json(&serde_json::json!({
            "client_name": "Machdoch",
            "application_type": "native",
            "redirect_uris": [redirect_uri],
            "token_endpoint_auth_method": "none",
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
        }))
        .send()
        .await
        .map_err(|error| format!("machdoch.cloud sign-in failed: {error}"))?;
    let registered: RegisteredClient =
        read_json(response, "machdoch.cloud rejected the app registration").await?;
    Ok(registered.client_id)
}

pub(super) fn authorize_url(
    origin: &url::Url,
    client_id: &str,
    redirect_uri: &str,
    secrets: &SignInSecrets,
) -> Result<url::Url, String> {
    let mut url = endpoint(origin, "/oauth/authorize")?;
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("state", &secrets.state)
        .append_pair("code_challenge", &secrets.challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("resource", &resource(origin)?)
        .append_pair("scope", ENROLLMENT_SCOPE);
    Ok(url)
}

pub(super) async fn exchange_code(
    client: &reqwest::Client,
    origin: &url::Url,
    client_id: &str,
    redirect_uri: &str,
    code: &str,
    secrets: &SignInSecrets,
) -> Result<CloudTokens, String> {
    let response = client
        .post(endpoint(origin, "/oauth/token")?)
        .form(&[
            ("grant_type", "authorization_code"),
            ("client_id", client_id),
            ("redirect_uri", redirect_uri),
            ("code", code),
            ("code_verifier", secrets.verifier.as_str()),
            ("resource", resource(origin)?.as_str()),
        ])
        .send()
        .await
        .map_err(|error| format!("machdoch.cloud sign-in failed: {error}"))?;
    read_json(response, "machdoch.cloud rejected the sign-in").await
}

pub(super) fn store_credential(
    origin: &url::Url,
    client_id: &str,
    tokens: &CloudTokens,
) -> Result<(), String> {
    let credential = serde_json::to_string(&StoredCredential {
        client_id,
        refresh_token: &tokens.refresh_token,
    })
    .map_err(|error| format!("The sign-in could not be saved: {error}"))?;
    keychain_entry(origin)?
        .set_password(&credential)
        .map_err(|_| {
            "The OS credential store could not be written. Unlock it and try again.".to_string()
        })
}

pub(super) fn delete_credential(origin: &url::Url) -> Result<(), String> {
    match keychain_entry(origin)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(
            "The OS credential store could not be updated. Unlock it and try again.".to_string(),
        ),
    }
}

fn keychain_entry(origin: &url::Url) -> Result<Entry, String> {
    Entry::new(KEYCHAIN_SERVICE, &origin.origin().ascii_serialization())
        .map_err(|_| "The OS credential store is unavailable. Unlock it and try again.".to_string())
}

fn endpoint(origin: &url::Url, path: &str) -> Result<url::Url, String> {
    origin
        .join(path)
        .map_err(|error| format!("machdoch.cloud sign-in URL is invalid: {error}"))
}

fn resource(origin: &url::Url) -> Result<String, String> {
    Ok(endpoint(origin, ENROLLMENT_RESOURCE)?.to_string())
}

async fn read_json<T: for<'de> Deserialize<'de>>(
    response: reqwest::Response,
    fallback: &str,
) -> Result<T, String> {
    if !response.status().is_success() {
        return Err(http::manager_response_error(response, fallback).await);
    }
    let body = http::read_bounded_response(response, MAX_OAUTH_RESPONSE_BYTES)
        .await
        .map_err(|_| format!("{fallback}."))?;
    serde_json::from_slice(&body).map_err(|_| format!("{fallback}."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authorize_url_requests_pkce_for_the_enrollment_resource() {
        let origin = url::Url::parse("https://cloud.example").unwrap();
        let secrets = SignInSecrets::new().unwrap();
        let redirect_uri = loopback_redirect_uri(4711);
        let url = authorize_url(&origin, "dcr_client", &redirect_uri, &secrets).unwrap();
        let parameter = |name: &str| {
            url.query_pairs()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.into_owned())
        };
        assert_eq!(url.path(), "/oauth/authorize");
        assert_eq!(parameter("client_id").as_deref(), Some("dcr_client"));
        assert_eq!(
            parameter("redirect_uri").as_deref(),
            Some("http://127.0.0.1:4711/callback")
        );
        assert_eq!(parameter("code_challenge_method").as_deref(), Some("S256"));
        assert_eq!(parameter("code_challenge"), Some(secrets.challenge.clone()));
        assert_eq!(parameter("state"), Some(secrets.state.clone()));
        assert_eq!(
            parameter("resource").as_deref(),
            Some("https://cloud.example/api/enroll")
        );
        assert_eq!(parameter("scope").as_deref(), Some("mcp:write"));
    }
}
