use std::process::Command;
use std::sync::{Arc, OnceLock, RwLock};

use pureportal_billing::catalog::{self, Channel};
use pureportal_billing::{
    BillingError, Clock, EntitlementSnapshot, Environment, FileCredentialStore, HubClient,
    LicenceClient, LicenceClientConfig, LicenceState, DESKTOP_REFRESH_INTERVAL,
};
use tauri::Emitter as _;

pub(crate) mod commands;
mod gate;
#[cfg(feature = "steam")]
mod steam;
#[cfg(test)]
mod tests;

use gate::command_entitlement;
pub(crate) use gate::UPGRADE_REQUIRED;
#[cfg(feature = "steam")]
pub(crate) use steam::plugin as steam_plugin;

pub(crate) const SCHEDULER: &str = "scheduler";
pub(crate) const REMOTE_CLOUD: &str = "remote.cloud";
pub(crate) const MEDIA_STUDIO: &str = "media.studio";
pub(crate) const VOICE: &str = "voice";
pub(crate) const AGENTS_CONCURRENT: &str = "agents.concurrent";
pub(crate) const PLAN_CHANGED_EVENT: &str = "billing-plan-changed";
const ENTITLEMENTS_ENV: &str = "MACHDOCH_ENTITLEMENTS";
const APP_SLUG: &str = "machdoch";
const CREDENTIAL_FILE: &str = "pureportal-licence.json";

pub(crate) struct Billing {
    licence: Arc<LicenceClient>,
    snapshot: RwLock<EntitlementSnapshot>,
    clock: Clock,
}

impl Billing {
    fn new(config: LicenceClientConfig) -> Result<Self, BillingError> {
        let clock = config.clock.clone();
        let licence = Arc::new(LicenceClient::new(config)?);
        let snapshot = licence
            .current()
            .map(|state| state.snapshot)
            .unwrap_or_else(|error| {
                eprintln!("The stored plan could not be read: {error}");
                EntitlementSnapshot::free(licence.app())
            });
        Ok(Self {
            licence,
            snapshot: RwLock::new(snapshot),
            clock,
        })
    }

    pub(crate) fn licence(&self) -> &Arc<LicenceClient> {
        &self.licence
    }

    pub(crate) fn snapshot(&self) -> EntitlementSnapshot {
        let snapshot = self
            .snapshot
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone();
        match snapshot.valid_until {
            Some(valid_until) if valid_until <= (self.clock)() => {
                EntitlementSnapshot::free(self.licence.app())
            }
            _ => snapshot,
        }
    }

    pub(crate) fn has(&self, entitlement: &str) -> bool {
        self.snapshot().has(entitlement)
    }

    pub(crate) fn agent_session_limit(&self) -> Option<usize> {
        self.snapshot()
            .limit(self.licence.app(), AGENTS_CONCURRENT)
            .map(|limit| usize::try_from(limit).unwrap_or(0))
    }

    #[cfg(feature = "steam")]
    fn reload(&self) {
        match self.licence.current() {
            Ok(state) => {
                self.store(state);
            }
            Err(error) => eprintln!("The stored plan could not be read: {error}"),
        }
    }

    fn store(&self, state: LicenceState) -> EntitlementSnapshot {
        *self
            .snapshot
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = state.snapshot;
        self.snapshot()
    }

    pub(crate) async fn refresh(&self) -> Result<EntitlementSnapshot, BillingError> {
        let state = self.licence.refresh().await?;
        Ok(self.store(state))
    }

    pub(crate) async fn refresh_registered(&self) -> Result<EntitlementSnapshot, BillingError> {
        if self.licence.stored()?.is_none() {
            return Ok(self.snapshot());
        }
        self.refresh().await
    }
}

static BILLING: OnceLock<Result<Billing, String>> = OnceLock::new();

pub(crate) fn billing() -> Result<&'static Billing, String> {
    BILLING
        .get_or_init(|| create().map_err(|error| format!("Plan unavailable: {error}")))
        .as_ref()
        .map_err(Clone::clone)
}

pub(crate) fn has(entitlement: &str) -> bool {
    billing().is_ok_and(|billing| billing.has(entitlement))
}

pub(crate) fn agent_session_limit() -> Option<usize> {
    match billing() {
        Ok(billing) => billing.agent_session_limit(),
        Err(_) => catalog::app(APP_SLUG)
            .and_then(|app| app.free_limits.get(AGENTS_CONCURRENT).copied().flatten())
            .map(|limit| usize::try_from(limit).unwrap_or(0)),
    }
}

pub(crate) fn gate_commands<R: tauri::Runtime>(
    commands: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| match command_entitlement(invoke.message.command()) {
        Some(entitlement) if !has(entitlement) => {
            invoke.resolver.reject(UPGRADE_REQUIRED);
            true
        }
        _ => commands(invoke),
    }
}

pub(crate) fn export_entitlements(command: &mut Command) {
    let entitlements = billing()
        .map(|billing| billing.snapshot().entitlements.join(","))
        .unwrap_or_default();
    command.env(ENTITLEMENTS_ENV, entitlements);
}

pub(crate) fn start(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            if let Ok(billing) = billing() {
                match billing.refresh_registered().await {
                    Ok(snapshot) => {
                        let _ = app.emit(PLAN_CHANGED_EVENT, &snapshot);
                    }
                    Err(error) => eprintln!("Plan refresh failed: {error}"),
                }
            }
            tokio::time::sleep(DESKTOP_REFRESH_INTERVAL).await;
        }
    });
}

pub(crate) fn channel() -> Channel {
    if cfg!(feature = "steam") {
        return Channel::Steam;
    }
    match option_env!("PUREPORTAL_CHANNEL") {
        Some("msstore") => Channel::Msstore,
        _ => Channel::Web,
    }
}

fn environment() -> Environment {
    match option_env!("PUREPORTAL_ACCOUNT_ENV") {
        Some("test") => Environment::Test,
        _ => Environment::Live,
    }
}

fn create() -> Result<Billing, String> {
    let app = catalog::app(APP_SLUG).ok_or("The billing catalogue has no Machdoch entry.")?;
    let directory = crate::runtime_snapshot::get_user_config_directory()?;
    let store = Arc::new(FileCredentialStore::new(directory.join(CREDENTIAL_FILE)));
    let mut config = LicenceClientConfig::new(
        app,
        crate::fleet::default_cloud_client_name(),
        channel(),
        environment(),
        store,
    )
    .map_err(|error| error.to_string())?;
    if let Some(url) = option_env!("PUREPORTAL_ACCOUNT_URL") {
        config.hub = HubClient::new(url).map_err(|error| error.to_string())?;
    }
    Billing::new(config).map_err(|error| error.to_string())
}
