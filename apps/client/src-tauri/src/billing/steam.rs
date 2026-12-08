use std::sync::Arc;

use pureportal_billing::catalog::ChannelOffer;
use pureportal_billing::PurchaseStatus;
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager as _, Runtime};
use tauri_plugin_pureportal_steam::pureportal_steam::SteamBilling;

pub(crate) fn plugin<R: Runtime>() -> Result<TauriPlugin<R>, String> {
    let billing = super::billing()?;
    let steam =
        steamworks::Client::init().map_err(|error| format!("Steam is unavailable: {error}"))?;
    tauri_plugin_pureportal_steam::init(steam, billing.licence().clone())
        .map_err(|error| error.to_string())
}

fn steam_billing(app: &AppHandle) -> Result<Arc<SteamBilling>, String> {
    app.try_state::<Arc<SteamBilling>>()
        .map(|state| state.inner().clone())
        .ok_or_else(|| "Steam is unavailable.".to_string())
}

pub(super) fn offers(app: &AppHandle) -> Vec<ChannelOffer> {
    steam_billing(app)
        .map(|billing| billing.offers())
        .unwrap_or_default()
}

pub(super) async fn purchase(app: &AppHandle, offer_id: &str) -> Result<PurchaseStatus, String> {
    let purchase = steam_billing(app)?
        .purchase(offer_id)
        .await
        .map_err(|error| error.to_string())?;
    Ok(purchase.status)
}

pub(super) async fn restore(app: &AppHandle) -> Result<(), String> {
    steam_billing(app)?
        .restore()
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}
