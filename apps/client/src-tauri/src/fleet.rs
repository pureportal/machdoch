use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::Manager;
use tokio_util::sync::CancellationToken;

mod cloud_oauth;
mod config;
mod gateway;
mod http;
mod managed_prompts;
pub(crate) mod preview;
mod settings;
mod sign_in;

pub use machdoch_fleet_protocol::FleetManagedSettingsDelivery;

use config::{
    delete_fleet_connection_config, load_fleet_connection_config, validate_cloud_server_url,
    write_fleet_connection_config, FleetConnectionConfig,
};

#[derive(Clone, Default)]
pub struct FleetConnectionState {
    inner: Arc<Mutex<FleetConnectionInner>>,
    monitor_stop: CancellationToken,
    sign_in: Arc<Mutex<Option<(u64, CancellationToken)>>>,
}

impl FleetConnectionState {
    pub(crate) fn shutdown(&self) {
        self.monitor_stop.cancel();
    }
}

#[derive(Default)]
struct FleetConnectionInner {
    generation: u64,
    config: Option<FleetConnectionConfig>,
    phase: FleetConnectionPhase,
    last_error: Option<String>,
    settings_sync: Option<FleetSettingsSyncStatus>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum FleetConnectionPhase {
    #[default]
    Disabled,
    Connecting,
    Connected,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum FleetSettingsSyncPhase {
    Syncing,
    Applied,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FleetSettingsSyncStatus {
    phase: FleetSettingsSyncPhase,
    #[serde(skip_serializing_if = "Option::is_none")]
    profile_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    profile_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    revision: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    layers: Option<Vec<machdoch_fleet_protocol::FleetManagedSettingsLayer>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    warnings: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    snapshot_captured_at: Option<u64>,
    /// Schema of the last delivery; decides which report body machdoch.cloud accepts.
    #[serde(skip)]
    schema_version: Option<u8>,
    last_attempt_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_applied_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FleetConnectionStatus {
    enabled: bool,
    phase: FleetConnectionPhase,
    #[serde(skip_serializing_if = "Option::is_none")]
    manager_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manager_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    instance_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    settings_sync: Option<FleetSettingsSyncStatus>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct EnrollmentResponse {
    manager_id: String,
    manager_url: String,
    instance_id: String,
}

const MAX_ENROLLMENT_RESPONSE_BYTES: usize = 64 * 1024;
const SIGN_IN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10 * 60);

struct FleetConnectionUpdate {
    gateway_config: Option<FleetConnectionConfig>,
    generation: u64,
}

type FleetConnectionObservation = Result<Option<FleetConnectionConfig>, String>;

pub fn initialize(app_handle: &tauri::AppHandle) -> Result<(), String> {
    let state = app_handle.state::<FleetConnectionState>();
    let observation = load_fleet_connection_config();
    let initial_error = observation.as_ref().err().cloned();
    synchronize_connection_config(app_handle.clone(), state.inner.clone(), observation)?;
    spawn_config_monitor(
        app_handle.clone(),
        state.inner.clone(),
        state.monitor_stop.clone(),
    );
    initial_error.map_or(Ok(()), Err)
}

#[tauri::command]
pub async fn get_fleet_connection_status(
    state: tauri::State<'_, FleetConnectionState>,
) -> Result<FleetConnectionStatus, String> {
    status(&state)
}

#[tauri::command]
pub async fn get_fleet_managed_settings(
    state: tauri::State<'_, FleetConnectionState>,
    known_etag: Option<String>,
) -> Result<Option<FleetManagedSettingsDelivery>, String> {
    settings::fetch(&state, known_etag.as_deref()).await
}

#[tauri::command]
pub async fn export_fleet_local_settings(
    workspace_root: Option<String>,
) -> Result<machdoch_fleet_protocol::FleetManagedSettingsDocument, String> {
    tokio::task::spawn_blocking(move || {
        let mut args = vec![
            "fleet".to_string(),
            "settings-export".to_string(),
            "--json".to_string(),
        ];
        if let Some(workspace) = workspace_root {
            args.extend(["--cwd".to_string(), workspace]);
        }
        let value = crate::shared_cli::run_shared_cli_json_command(
            &args,
            zeroize::Zeroizing::new(Vec::new()),
            std::time::Duration::from_secs(60),
        )?;
        serde_json::from_value(value)
            .map_err(|error| format!("Device settings are invalid: {error}"))
    })
    .await
    .map_err(|error| format!("Device settings export failed: {error}"))?
}

#[tauri::command]
pub async fn capture_fleet_enrollment_settings(
    state: tauri::State<'_, FleetConnectionState>,
    manager_id: String,
    instance_id: String,
    document: machdoch_fleet_protocol::FleetManagedSettingsDocument,
) -> Result<(), String> {
    settings::capture_enrollment(&state, &manager_id, &instance_id, document).await
}

#[tauri::command]
pub async fn fleet_enrollment_capture_required(
    state: tauri::State<'_, FleetConnectionState>,
) -> Result<bool, String> {
    settings::enrollment_capture_required(&state).await
}

#[tauri::command]
pub async fn report_fleet_managed_settings_applied(
    state: tauri::State<'_, FleetConnectionState>,
    manager_id: String,
    profile_id: Option<String>,
    revision: Option<u64>,
    layers: Option<Vec<machdoch_fleet_protocol::FleetManagedSettingsLayerIdentity>>,
    warnings: Option<Vec<String>>,
) -> Result<(), String> {
    settings::report_applied(
        &state,
        &manager_id,
        profile_id.as_deref(),
        revision,
        layers,
        warnings.unwrap_or_default(),
    )
    .await
}

#[tauri::command]
pub async fn report_fleet_managed_settings_failure(
    state: tauri::State<'_, FleetConnectionState>,
    manager_id: String,
    profile_id: Option<String>,
    revision: Option<u64>,
    error: String,
    layers: Option<Vec<machdoch_fleet_protocol::FleetManagedSettingsLayerIdentity>>,
) -> Result<(), String> {
    settings::report_failure(
        &state,
        &manager_id,
        profile_id.as_deref(),
        revision,
        &error,
        layers,
    )
    .await
}

#[tauri::command]
pub async fn get_fleet_settings_snapshot_status(
    state: tauri::State<'_, FleetConnectionState>,
) -> Result<Option<settings::FleetSnapshotStatus>, String> {
    settings::snapshot_status(&state).await
}

#[tauri::command]
pub async fn upload_fleet_settings_snapshot(
    state: tauri::State<'_, FleetConnectionState>,
    manager_id: String,
    instance_id: String,
    document: machdoch_fleet_protocol::FleetManagedSettingsDocument,
) -> Result<bool, String> {
    settings::upload_snapshot(&state, &manager_id, &instance_id, document).await
}

#[tauri::command]
pub async fn propose_fleet_setting(
    state: tauri::State<'_, FleetConnectionState>,
    manager_id: String,
    instance_id: String,
    proposal: serde_json::Value,
) -> Result<String, String> {
    settings::propose(&state, &manager_id, &instance_id, proposal).await
}

/// Managed secrets split by policy: defaults only fill keys the user has not set.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct ManagedSecretOverlay {
    pub(crate) defaults: std::collections::HashMap<String, String>,
    pub(crate) enforced: std::collections::HashMap<String, String>,
}

impl ManagedSecretOverlay {
    /// Applies the overlay around the user's own values.
    pub(crate) fn apply(
        &self,
        own: std::collections::HashMap<String, String>,
        accepts: impl Fn(&str) -> bool,
    ) -> std::collections::HashMap<String, String> {
        let mut merged = std::collections::HashMap::new();
        for (id, value) in &self.defaults {
            if accepts(id) {
                merged.insert(id.clone(), value.clone());
            }
        }
        merged.extend(own);
        for (id, value) in &self.enforced {
            if accepts(id) {
                merged.insert(id.clone(), value.clone());
            }
        }
        merged
    }
}

/// Reads managed secrets from the cached delivery of the current connection.
/// Any problem yields an empty overlay so the user's own keys keep working.
pub(crate) fn managed_secret_overlay() -> ManagedSecretOverlay {
    let Ok(Some(delivery)) = config::load_managed_settings_cache() else {
        return ManagedSecretOverlay::default();
    };
    let Some(profile) = delivery.profile else {
        return ManagedSecretOverlay::default();
    };
    let mut overlay = ManagedSecretOverlay::default();
    for (id, value) in profile.secrets {
        if profile.document.is_enforced(&format!("secret:{id}")) {
            overlay.enforced.insert(id, value);
        } else {
            overlay.defaults.insert(id, value);
        }
    }
    overlay
}

#[tauri::command]
pub async fn synchronize_fleet_managed_prompts(
    manager_id: String,
    prompts: Vec<machdoch_fleet_protocol::FleetManagedPrompt>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || managed_prompts::synchronize(&manager_id, &prompts))
        .await
        .map_err(|error| format!("Managed prompt synchronization stopped unexpectedly: {error}"))?
}

#[tauri::command]
pub async fn enroll_cloud_server(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, FleetConnectionState>,
    manager_url: String,
    enrollment_key: String,
    display_name: String,
) -> Result<FleetConnectionStatus, String> {
    ensure_unbound(&state)?;
    let manager_url = requested_manager_url(&manager_url)?;
    let enrollment_key = enrollment_key.trim();
    if !valid_prefixed_secret(enrollment_key, "mch_enroll") {
        return Err("Enrollment key is invalid.".to_string());
    }
    let display_name = validate_display_name(&display_name)?;
    enroll(
        &app_handle,
        &state,
        &manager_url,
        enrollment_key,
        display_name,
    )
    .await
}

#[tauri::command]
pub async fn sign_in_cloud_server(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, FleetConnectionState>,
    manager_url: String,
    display_name: String,
) -> Result<FleetConnectionStatus, String> {
    use tauri_plugin_opener::OpenerExt;

    ensure_unbound(&state)?;
    let manager_url = requested_manager_url(&manager_url)?;
    let display_name = validate_display_name(&display_name)?;
    let secrets = sign_in::SignInSecrets::new()?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|error| format!("Sign-in could not start: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Sign-in could not start: {error}"))?
        .port();
    let redirect_uri = cloud_oauth::loopback_redirect_uri(port);
    let client = cloud_client(&app_handle)?;
    let client_id = cloud_oauth::register_client(&client, &manager_url, &redirect_uri).await?;
    let start = cloud_oauth::authorize_url(&manager_url, &client_id, &redirect_uri, &secrets)?;
    static SIGN_IN_ATTEMPTS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let attempt = SIGN_IN_ATTEMPTS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let cancel = CancellationToken::new();
    if let Some((_, previous)) = state
        .sign_in
        .lock()
        .map_err(|_| "Sign-in state is unavailable.".to_string())?
        .replace((attempt, cancel.clone()))
    {
        previous.cancel();
    }
    let result = async {
        app_handle
            .opener()
            .open_url(start.as_str(), None::<&str>)
            .map_err(|error| format!("The browser could not open: {error}"))?;
        let (stream, callback) = tokio::select! {
            _ = cancel.cancelled() => return Err("Sign-in was canceled.".to_string()),
            _ = tokio::time::sleep(SIGN_IN_TIMEOUT) => return Err("Sign-in timed out. Try again.".to_string()),
            callback = sign_in::await_callback(&listener, &secrets.state) => callback?,
        };
        let landing = |result: &str| {
            manager_url
                .join(&format!("/cloud/signed-in?result={result}"))
                .map(|url| url.to_string())
                .unwrap_or_default()
        };
        let sign_in::CallbackResult::Code(code) = callback else {
            sign_in::redirect_browser(stream, &landing("canceled")).await;
            return Err("Sign-in was canceled.".to_string());
        };
        let enrolled = async {
            let tokens = cloud_oauth::exchange_code(
                &client,
                &manager_url,
                &client_id,
                &redirect_uri,
                &code,
                &secrets,
            )
            .await?;
            cloud_oauth::store_credential(&manager_url, &client_id, &tokens)?;
            enroll(
                &app_handle,
                &state,
                &manager_url,
                &tokens.access_token,
                display_name,
            )
            .await
        }
        .await;
        sign_in::redirect_browser(
            stream,
            &landing(if enrolled.is_ok() { "signed-in" } else { "failed" }),
        )
        .await;
        enrolled
    }
    .await;
    if let Ok(mut current) = state.sign_in.lock() {
        if current.as_ref().is_some_and(|(current_attempt, _)| *current_attempt == attempt) {
            current.take();
        }
    }
    result
}

#[tauri::command]
pub fn cancel_cloud_sign_in(state: tauri::State<'_, FleetConnectionState>) -> Result<(), String> {
    if let Some((_, cancel)) = state
        .sign_in
        .lock()
        .map_err(|_| "Sign-in state is unavailable.".to_string())?
        .take()
    {
        cancel.cancel();
    }
    Ok(())
}

#[tauri::command]
pub fn default_cloud_client_name() -> String {
    sysinfo::System::host_name()
        .map(|name| name.trim().chars().take(80).collect::<String>())
        .filter(|name| !name.is_empty() && !name.chars().any(http::is_unsafe_text_character))
        .unwrap_or_else(|| "Machdoch".to_string())
}

fn requested_manager_url(manager_url: &str) -> Result<url::Url, String> {
    if manager_url.len() > 2_048 {
        return Err("machdoch.cloud URL is too long.".to_string());
    }
    validate_cloud_server_url(manager_url)
}

fn cloud_client(app_handle: &tauri::AppHandle) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(30))
        .user_agent(format!("Machdoch/{}", app_handle.package_info().version))
        .build()
        .map_err(|error| format!("Unable to configure machdoch.cloud client: {error}"))
}

async fn enroll(
    app_handle: &tauri::AppHandle,
    state: &FleetConnectionState,
    manager_url: &url::Url,
    credential: &str,
    display_name: String,
) -> Result<FleetConnectionStatus, String> {
    let instance_secret = create_secret("mch_instance")?;
    let client = cloud_client(app_handle)?;
    let endpoint = manager_url
        .join("/api/enroll")
        .map_err(|error| format!("machdoch.cloud enrollment URL is invalid: {error}"))?;
    let body = serde_json::json!({
        "displayName": display_name,
        "instanceSecret": instance_secret,
        "productVersion": app_handle.package_info().version.to_string(),
        "protocolVersion": machdoch_fleet_protocol::GATEWAY_PROTOCOL_VERSION,
    });
    let response = client
        .post(endpoint)
        .bearer_auth(credential)
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("machdoch.cloud enrollment failed: {error}"))?;
    if !response.status().is_success() {
        return Err(
            http::manager_response_error(response, "machdoch.cloud rejected enrollment").await,
        );
    }
    let response_body = http::read_bounded_response(response, MAX_ENROLLMENT_RESPONSE_BYTES)
        .await
        .map_err(|error| match error {
            http::ResponseBodyError::TooLarge => {
                "machdoch.cloud enrollment response exceeded the size limit.".to_string()
            }
            http::ResponseBodyError::Read(error) => {
                format!("machdoch.cloud enrollment response could not be read: {error}")
            }
        })?;
    let enrollment =
        serde_json::from_slice::<EnrollmentResponse>(&response_body).map_err(|error| {
            format!("machdoch.cloud returned an invalid enrollment response: {error}")
        })?;
    let returned_url = validate_cloud_server_url(&enrollment.manager_url)?;
    let enrolled_manager_url = enrolled_manager_url(manager_url, returned_url)?;
    if !valid_identifier(&enrollment.manager_id, "manager")
        || !valid_identifier(&enrollment.instance_id, "instance")
    {
        return Err(
            "machdoch.cloud enrollment identity did not match the requested installation."
                .to_string(),
        );
    }
    let config = FleetConnectionConfig {
        schema_version: config::FLEET_CONNECTION_SCHEMA_VERSION,
        enabled: true,
        manager_url: enrolled_manager_url.origin().ascii_serialization(),
        manager_id: enrollment.manager_id,
        instance_id: enrollment.instance_id,
        display_name,
        instance_secret,
    };
    write_fleet_connection_config(&config)?;
    let generation = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "Fleet connection state is unavailable.".to_string())?;
        inner.config = Some(config.clone());
        inner.phase = FleetConnectionPhase::Connecting;
        inner.last_error = None;
        inner.settings_sync = None;
        inner.generation = inner.generation.saturating_add(1);
        inner.generation
    };
    spawn_gateway(app_handle.clone(), state.inner.clone(), config, generation);
    status(state)
}

#[tauri::command]
pub async fn reconnect_cloud_server(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, FleetConnectionState>,
) -> Result<FleetConnectionStatus, String> {
    let (config, generation) = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "Fleet connection state is unavailable.".to_string())?;
        let config = inner
            .config
            .clone()
            .filter(|config| config.enabled)
            .ok_or_else(|| "machdoch.cloud is not connected.".to_string())?;
        inner.generation = inner.generation.saturating_add(1);
        inner.phase = FleetConnectionPhase::Connecting;
        inner.last_error = None;
        (config, inner.generation)
    };
    spawn_gateway(app_handle, state.inner.clone(), config, generation);
    status(&state)
}

#[tauri::command]
pub async fn reset_cloud_server_connection(
    state: tauri::State<'_, FleetConnectionState>,
) -> Result<FleetConnectionStatus, String> {
    let manager_url = state
        .inner
        .lock()
        .map_err(|_| "Fleet connection state is unavailable.".to_string())?
        .config
        .as_ref()
        .and_then(|config| url::Url::parse(&config.manager_url).ok());
    if let Some(manager_url) = manager_url {
        cloud_oauth::delete_credential(&manager_url)?;
    }
    delete_fleet_connection_config()?;
    {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "Fleet connection state is unavailable.".to_string())?;
        inner.generation = inner.generation.saturating_add(1);
        inner.config = None;
        inner.phase = FleetConnectionPhase::Disabled;
        inner.last_error = None;
        inner.settings_sync = None;
    }
    status(&state)
}

fn ensure_unbound(state: &FleetConnectionState) -> Result<(), String> {
    let inner = state
        .inner
        .lock()
        .map_err(|_| "Fleet connection state is unavailable.".to_string())?;
    if inner.config.is_some() {
        return Err(
            "Reset the current machdoch.cloud connection before enrolling again.".to_string(),
        );
    }
    Ok(())
}

fn status(state: &FleetConnectionState) -> Result<FleetConnectionStatus, String> {
    let inner = state
        .inner
        .lock()
        .map_err(|_| "Fleet connection state is unavailable.".to_string())?;
    let config = inner.config.as_ref();
    Ok(FleetConnectionStatus {
        enabled: config.is_some_and(|config| config.enabled),
        phase: inner.phase,
        manager_url: config.map(|config| config.manager_url.clone()),
        manager_id: config.map(|config| config.manager_id.clone()),
        instance_id: config.map(|config| config.instance_id.clone()),
        display_name: config.map(|config| config.display_name.clone()),
        last_error: inner.last_error.clone(),
        settings_sync: inner.settings_sync.clone(),
    })
}

fn spawn_gateway(
    app_handle: tauri::AppHandle,
    state: Arc<Mutex<FleetConnectionInner>>,
    config: FleetConnectionConfig,
    generation: u64,
) {
    tauri::async_runtime::spawn(async move {
        gateway::run(app_handle, state, config, generation).await;
    });
}

fn spawn_config_monitor(
    app_handle: tauri::AppHandle,
    state: Arc<Mutex<FleetConnectionInner>>,
    stop: CancellationToken,
) {
    tauri::async_runtime::spawn(async move {
        monitor_config_updates(
            stop,
            || tokio::time::sleep(std::time::Duration::from_secs(1)),
            || {
                synchronize_connection_config(
                    app_handle.clone(),
                    state.clone(),
                    load_fleet_connection_config(),
                )
            },
        )
        .await;
    });
}

async fn monitor_config_updates<Wait, WaitFuture, Synchronize>(
    stop: CancellationToken,
    mut wait_for_next_update: Wait,
    mut synchronize: Synchronize,
) where
    Wait: FnMut() -> WaitFuture,
    WaitFuture: std::future::Future<Output = ()>,
    Synchronize: FnMut() -> Result<(), String>,
{
    loop {
        tokio::select! {
            biased;
            _ = stop.cancelled() => return,
            _ = wait_for_next_update() => {}
        }
        if stop.is_cancelled() {
            return;
        }
        if let Err(error) = synchronize() {
            eprintln!("Failed to synchronize Fleet connection configuration: {error}");
        }
    }
}

fn synchronize_connection_config(
    app_handle: tauri::AppHandle,
    state: Arc<Mutex<FleetConnectionInner>>,
    observation: FleetConnectionObservation,
) -> Result<(), String> {
    let observation = observation.map(|config| {
        config.map(|mut config| {
            config.enabled &= crate::billing::has(crate::billing::REMOTE_CLOUD);
            config
        })
    });
    let update = {
        let mut inner = state
            .lock()
            .map_err(|_| "Fleet connection state is unavailable.".to_string())?;
        update_connection_inner(&mut inner, observation)
    };
    if let Some(FleetConnectionUpdate {
        gateway_config: Some(config),
        generation,
    }) = update
    {
        spawn_gateway(app_handle, state, config, generation);
    }
    Ok(())
}

fn update_connection_inner(
    inner: &mut FleetConnectionInner,
    observation: FleetConnectionObservation,
) -> Option<FleetConnectionUpdate> {
    let unchanged = match &observation {
        Ok(config) => {
            inner.config == *config
                && (config.as_ref().is_some_and(|config| config.enabled)
                    || inner.phase == FleetConnectionPhase::Disabled)
        }
        Err(error) => {
            inner.config.is_none()
                && inner.phase == FleetConnectionPhase::Error
                && inner.last_error.as_ref() == Some(error)
        }
    };
    if unchanged {
        return None;
    }

    inner.generation = inner.generation.saturating_add(1);
    match observation {
        Ok(config) => {
            let gateway_config = config.clone().filter(|config| config.enabled);
            inner.config = config;
            inner.phase = if gateway_config.is_some() {
                FleetConnectionPhase::Connecting
            } else {
                FleetConnectionPhase::Disabled
            };
            inner.last_error = None;
            inner.settings_sync = None;
            Some(FleetConnectionUpdate {
                gateway_config,
                generation: inner.generation,
            })
        }
        Err(error) => {
            inner.config = None;
            inner.phase = FleetConnectionPhase::Error;
            inner.last_error = Some(error);
            inner.settings_sync = None;
            Some(FleetConnectionUpdate {
                gateway_config: None,
                generation: inner.generation,
            })
        }
    }
}

fn enrolled_manager_url(
    requested_url: &url::Url,
    returned_url: url::Url,
) -> Result<url::Url, String> {
    if returned_url.origin() == requested_url.origin() {
        return Ok(returned_url);
    }
    if cfg!(debug_assertions) && requested_url.scheme() == "http" {
        return Ok(requested_url.clone());
    }
    Err("machdoch.cloud enrollment identity did not match the requested installation.".to_string())
}

fn validate_display_name(value: &str) -> Result<String, String> {
    let normalized = value.trim();
    if normalized.is_empty()
        || normalized.chars().count() > 80
        || normalized.chars().any(http::is_unsafe_text_character)
    {
        return Err("Instance name must contain between 1 and 80 characters.".to_string());
    }
    Ok(normalized.to_string())
}

fn valid_prefixed_secret(value: &str, prefix: &str) -> bool {
    let Some(encoded) = value.strip_prefix(&format!("{prefix}_")) else {
        return false;
    };
    base64::Engine::decode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, encoded)
        .is_ok_and(|bytes| bytes.len() == 32)
}

fn valid_identifier(value: &str, prefix: &str) -> bool {
    let Some(encoded) = value.strip_prefix(&format!("{prefix}_")) else {
        return false;
    };
    base64::Engine::decode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, encoded)
        .is_ok_and(|bytes| bytes.len() == 18)
}

fn create_secret(prefix: &str) -> Result<String, String> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes)
        .map_err(|error| format!("Unable to generate instance credentials: {error}"))?;
    Ok(format!(
        "{prefix}_{}",
        base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, bytes)
    ))
}

fn now_seconds() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_status_omits_credentials_and_binding_fields() {
        let status = FleetConnectionStatus {
            enabled: false,
            phase: FleetConnectionPhase::Disabled,
            manager_url: None,
            manager_id: None,
            instance_id: None,
            display_name: None,
            last_error: None,
            settings_sync: None,
        };
        let value = serde_json::to_value(status).expect("status should serialize");

        assert_eq!(
            value,
            serde_json::json!({ "enabled": false, "phase": "disabled" })
        );
    }

    #[test]
    fn enrolled_manager_url_only_uses_requested_http_origin_in_development() {
        let requested_url = url::Url::parse("http://127.0.0.1:43188").expect("URL should parse");
        let returned_url = url::Url::parse("https://fleet.example.test").expect("URL should parse");
        let result = enrolled_manager_url(&requested_url, returned_url);

        assert_eq!(result.is_ok(), cfg!(debug_assertions));
        if cfg!(debug_assertions) {
            assert_eq!(
                result.expect("development URL should resolve").as_str(),
                "http://127.0.0.1:43188/"
            );
        }
    }

    #[test]
    fn enrolled_manager_url_preserves_matching_https_origin() {
        let requested_url =
            url::Url::parse("https://fleet.example.test").expect("URL should parse");
        let returned_url = requested_url.clone();

        assert_eq!(
            enrolled_manager_url(&requested_url, returned_url)
                .expect("matching URL should resolve")
                .as_str(),
            "https://fleet.example.test/"
        );
    }

    #[test]
    fn display_names_reject_directional_controls() {
        assert!(validate_display_name("safe\u{202e}txt").is_err());
    }

    #[test]
    fn config_observations_enable_disable_and_recover_from_errors() {
        let mut inner = FleetConnectionInner::default();
        let config = FleetConnectionConfig {
            schema_version: config::FLEET_CONNECTION_SCHEMA_VERSION,
            enabled: true,
            manager_url: "https://fleet.example.test".to_string(),
            manager_id: "manager_MDEyMzQ1Njc4OTAxMjM0NTY3".to_string(),
            instance_id: "instance_MDEyMzQ1Njc4OTAxMjM0NTY3".to_string(),
            display_name: "Workstation".to_string(),
            instance_secret: format!("mch_instance_{}", "A".repeat(43)),
        };

        let enabled = update_connection_inner(&mut inner, Ok(Some(config.clone())))
            .expect("enabling should update state");
        assert!(enabled.gateway_config.is_some());
        assert_eq!(inner.phase, FleetConnectionPhase::Connecting);
        assert!(update_connection_inner(&mut inner, Ok(Some(config.clone()))).is_none());

        let disabled_config = FleetConnectionConfig {
            enabled: false,
            ..config
        };
        let disabled = update_connection_inner(&mut inner, Ok(Some(disabled_config)))
            .expect("disabling should update state");
        assert!(disabled.gateway_config.is_none());
        assert_eq!(inner.phase, FleetConnectionPhase::Disabled);

        update_connection_inner(&mut inner, Err("invalid config".to_string()))
            .expect("invalid configuration should update state");
        assert_eq!(inner.phase, FleetConnectionPhase::Error);
        assert_eq!(inner.last_error.as_deref(), Some("invalid config"));

        update_connection_inner(&mut inner, Ok(None))
            .expect("removing invalid configuration should recover state");
        assert_eq!(inner.phase, FleetConnectionPhase::Disabled);
        assert!(inner.last_error.is_none());
    }

    #[tokio::test]
    async fn monitor_retries_after_a_failed_synchronization() {
        let stop = CancellationToken::new();
        let attempts = Arc::new(Mutex::new(vec![]));
        let mut results = [Err("transient failure".to_string()), Ok(())].into_iter();
        let attempts_for_synchronize = attempts.clone();
        let stop_after_success = stop.clone();

        monitor_config_updates(
            stop,
            || std::future::ready(()),
            move || {
                let result = results.next().expect("monitor should stop after recovery");
                attempts_for_synchronize
                    .lock()
                    .expect("attempts should be available")
                    .push(result.is_ok());
                if result.is_ok() {
                    stop_after_success.cancel();
                }
                result
            },
        )
        .await;

        assert_eq!(
            *attempts.lock().expect("attempts should be available"),
            vec![false, true]
        );
    }

    #[tokio::test]
    async fn monitor_stops_while_waiting_for_the_next_update() {
        let stop = CancellationToken::new();
        let (wait_started_sender, wait_started_receiver) = tokio::sync::oneshot::channel();
        let wait_started_sender = Arc::new(Mutex::new(Some(wait_started_sender)));
        let monitor_stop = stop.clone();
        let monitor = tokio::spawn(monitor_config_updates(
            monitor_stop,
            {
                let wait_started_sender = wait_started_sender.clone();
                move || {
                    let wait_started_sender = wait_started_sender.clone();
                    async move {
                        if let Some(sender) = wait_started_sender
                            .lock()
                            .expect("wait signal should be available")
                            .take()
                        {
                            sender.send(()).expect("wait should start once");
                        }
                        std::future::pending::<()>().await;
                    }
                }
            },
            || panic!("shutdown should stop the monitor before synchronization"),
        ));

        wait_started_receiver
            .await
            .expect("monitor should wait for its next update");
        stop.cancel();
        monitor
            .await
            .expect("monitor should stop after cancellation");
    }
}
