use std::time::Duration;

use pureportal_billing::catalog::{Channel, ChannelOffer, OfferKind, Plan};
use pureportal_billing::{
    EntitlementSnapshot, IntentStatus, PurchaseStatus, CHECKOUT_POLL_INTERVAL,
    CHECKOUT_POLL_TIMEOUT,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter as _};
use tauri_plugin_opener::OpenerExt as _;

use super::{billing, Billing, APP_SLUG, PLAN_CHANGED_EVENT};

const WATCH_INTERVAL: Duration = Duration::from_secs(10);
const WATCH_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const STEAM_SUBSCRIPTIONS_URL: &str = "https://store.steampowered.com/account/subscriptions/";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlanView {
    plan: Plan,
    entitlements: Vec<String>,
    agent_session_limit: Option<usize>,
    valid_until: Option<i64>,
    channel: Channel,
    offers: Vec<ChannelOffer>,
    links: PlanLinks,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlanLinks {
    pub(super) manage: String,
    pub(super) cancel: Option<String>,
    pub(super) terms: String,
    pub(super) privacy: String,
    pub(super) eula: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpgradeView {
    status: PurchaseStatus,
    plan: PlanView,
}

#[tauri::command]
pub(crate) fn billing_snapshot() -> Result<EntitlementSnapshot, String> {
    Ok(billing()?.snapshot())
}

#[tauri::command]
pub(crate) async fn billing_plan(app: AppHandle) -> Result<PlanView, String> {
    let billing = billing()?;
    if let Err(error) = billing.refresh_registered().await {
        eprintln!("Plan refresh failed: {error}");
    }
    Ok(plan_view(&app, billing))
}

#[tauri::command]
pub(crate) async fn billing_upgrade(
    app: AppHandle,
    offer_id: String,
) -> Result<UpgradeView, String> {
    let billing = billing()?;
    let status = match billing.licence().channel() {
        #[cfg(feature = "steam")]
        Channel::Steam => {
            let status = super::steam::purchase(&app, &offer_id).await?;
            billing.reload();
            status
        }
        _ => web_checkout(&app, billing, &offer_id).await?,
    };
    let _ = app.emit(PLAN_CHANGED_EVENT, billing.snapshot());
    if status == PurchaseStatus::Pending {
        watch_plan(app.clone());
    }
    Ok(UpgradeView {
        status,
        plan: plan_view(&app, billing),
    })
}

#[tauri::command]
pub(crate) async fn billing_restore(app: AppHandle) -> Result<PlanView, String> {
    let billing = billing()?;
    #[cfg(feature = "steam")]
    if billing.licence().channel() == Channel::Steam {
        super::steam::restore(&app).await?;
        billing.reload();
    }
    let link = billing
        .licence()
        .restore(None)
        .await
        .map_err(|error| error.to_string())?;
    app.opener()
        .open_url(&link.url, None::<&str>)
        .map_err(|error| format!("The restore page could not be opened: {error}"))?;
    watch_plan(app.clone());
    Ok(plan_view(&app, billing))
}

async fn web_checkout(
    app: &AppHandle,
    billing: &Billing,
    offer_id: &str,
) -> Result<PurchaseStatus, String> {
    let licence = billing.licence();
    let return_url = format!("{}/apps/{APP_SLUG}", licence.hub().url());
    let intent = licence
        .checkout(offer_id, &return_url)
        .await
        .map_err(|error| error.to_string())?;
    app.opener()
        .open_url(&intent.url, None::<&str>)
        .map_err(|error| format!("The checkout could not be opened: {error}"))?;
    let (intent, state) = licence
        .await_checkout(&intent.id, CHECKOUT_POLL_TIMEOUT, CHECKOUT_POLL_INTERVAL)
        .await
        .map_err(|error| error.to_string())?;
    billing.store(state);
    Ok(purchase_status(intent.status))
}

pub(super) fn purchase_status(status: IntentStatus) -> PurchaseStatus {
    match status {
        IntentStatus::Completed => PurchaseStatus::Completed,
        IntentStatus::Open | IntentStatus::Checkout => PurchaseStatus::Pending,
        IntentStatus::Refused => PurchaseStatus::Refused,
        IntentStatus::Expired | IntentStatus::Refunded => PurchaseStatus::Cancelled,
    }
}

fn watch_plan(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let Ok(billing) = billing() else {
            return;
        };
        let initial = billing.snapshot().plan;
        let deadline = tokio::time::Instant::now() + WATCH_TIMEOUT;
        while tokio::time::Instant::now() < deadline {
            tokio::time::sleep(WATCH_INTERVAL).await;
            if let Ok(snapshot) = billing.refresh().await {
                if snapshot.plan != initial {
                    let _ = app.emit(PLAN_CHANGED_EVENT, &snapshot);
                    return;
                }
            }
        }
    });
}

fn plan_view(app: &AppHandle, billing: &Billing) -> PlanView {
    let snapshot = billing.snapshot();
    let channel = billing.licence().channel();
    PlanView {
        plan: snapshot.plan,
        entitlements: snapshot.entitlements,
        agent_session_limit: billing.agent_session_limit(),
        valid_until: snapshot.valid_until,
        channel,
        offers: subscription_offers(channel_offers(app, billing)),
        links: plan_links(billing.licence().hub().url(), channel),
    }
}

#[cfg_attr(not(feature = "steam"), expect(unused_variables))]
fn channel_offers(app: &AppHandle, billing: &Billing) -> Vec<ChannelOffer> {
    match billing.licence().channel() {
        #[cfg(feature = "steam")]
        Channel::Steam => super::steam::offers(app),
        channel => billing.licence().app().offers(channel).to_vec(),
    }
}

pub(super) fn subscription_offers(offers: Vec<ChannelOffer>) -> Vec<ChannelOffer> {
    offers
        .into_iter()
        .filter(|offer| offer.kind == OfferKind::Subscription)
        .collect()
}

pub(super) fn plan_links(hub: &str, channel: Channel) -> PlanLinks {
    let hub_checkout = matches!(channel, Channel::Web | Channel::Msstore);
    PlanLinks {
        manage: if hub_checkout {
            format!("{hub}/apps/{APP_SLUG}")
        } else {
            STEAM_SUBSCRIPTIONS_URL.to_string()
        },
        cancel: hub_checkout.then(|| format!("{hub}/cancel")),
        terms: format!("{hub}/legal/terms/{APP_SLUG}"),
        privacy: format!("{hub}/legal/privacy/{APP_SLUG}"),
        eula: format!("{hub}/legal/eula/{APP_SLUG}"),
    }
}
