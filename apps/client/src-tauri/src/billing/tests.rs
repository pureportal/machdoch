use std::io;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use ed25519_dalek::{Signer as _, SigningKey};
use pureportal_billing::catalog::{self, Channel, OfferKind, Plan};
use pureportal_billing::{
    CredentialStore, Environment, IntentStatus, LicenceClientConfig, PublicLicenceKey,
    PurchaseStatus, StoredLicence,
};
use serde_json::{json, Value};

use super::commands::{plan_links, purchase_status, subscription_offers};
use super::gate::command_entitlement;
use super::{Billing, AGENTS_CONCURRENT, APP_SLUG, MEDIA_STUDIO, REMOTE_CLOUD, SCHEDULER, VOICE};

const START: i64 = 1_796_000_000;
const DAY: i64 = 86_400;
const HUB: &str = "https://account.pureportal.io";
const KID: &str = "test-2026-a";
const PAID: [&str; 5] = [
    SCHEDULER,
    REMOTE_CLOUD,
    MEDIA_STUDIO,
    VOICE,
    AGENTS_CONCURRENT,
];

#[derive(Default)]
struct MemoryStore(Mutex<Option<StoredLicence>>);

impl CredentialStore for MemoryStore {
    fn load(&self) -> io::Result<Option<StoredLicence>> {
        Ok(self.0.lock().unwrap().clone())
    }

    fn save(&self, licence: &StoredLicence) -> io::Result<()> {
        *self.0.lock().unwrap() = Some(licence.clone());
        Ok(())
    }

    fn clear(&self) -> io::Result<()> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

fn signing_key() -> SigningKey {
    SigningKey::from_bytes(&[7; 32])
}

fn pro_token() -> String {
    let claims = json!({
        "iss": HUB, "aud": APP_SLUG, "sub": "hld_1", "plan": "pro",
        "ent": PAID, "lim": { AGENTS_CONCURRENT: null }, "src": "purchase", "ch": "web",
        "paid_through": null, "iat": START, "nbf": START, "exp": START + 14 * DAY, "jti": "lt_1"
    });
    sign(&claims)
}

fn sign(claims: &Value) -> String {
    let header = URL_SAFE_NO_PAD
        .encode(json!({ "alg": "EdDSA", "typ": "pp-licence+jwt", "kid": KID }).to_string());
    let payload = URL_SAFE_NO_PAD.encode(claims.to_string());
    let input = format!("{header}.{payload}");
    let signature = URL_SAFE_NO_PAD.encode(signing_key().sign(input.as_bytes()).to_bytes());
    format!("{input}.{signature}")
}

fn billing(token: Option<String>, now: Arc<AtomicI64>) -> (Billing, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    if let Some(token) = token {
        store
            .save(&StoredLicence {
                holder_id: "hld_1".to_string(),
                credential: "hc_hld_1.first".to_string(),
                token: Some(token),
            })
            .unwrap();
    }
    let mut config = LicenceClientConfig::new(
        catalog::app(APP_SLUG).unwrap(),
        "Test device",
        Channel::Web,
        Environment::Test,
        store.clone(),
    )
    .unwrap();
    config.keys = vec![PublicLicenceKey {
        kty: "OKP".to_string(),
        crv: "Ed25519".to_string(),
        kid: KID.to_string(),
        x: URL_SAFE_NO_PAD.encode(signing_key().verifying_key().as_bytes()),
    }];
    config.clock = Arc::new(move || now.load(Ordering::SeqCst));
    (Billing::new(config).unwrap(), store)
}

#[test]
fn the_catalogue_defines_every_gated_feature() {
    let app = catalog::app(APP_SLUG).unwrap();
    let keys = app.entitlement_keys();
    for entitlement in PAID {
        assert!(keys.contains(&entitlement), "{entitlement}");
    }
    assert_eq!(app.free_limits.get(AGENTS_CONCURRENT), Some(&Some(2)));
    assert_eq!(app.plans[&Plan::Pro].max_holders, 3);
}

#[test]
fn free_locks_paid_features_and_limits_agent_sessions() {
    let (billing, _) = billing(None, Arc::new(AtomicI64::new(START)));

    assert_eq!(billing.snapshot().plan, Plan::Free);
    for entitlement in PAID {
        assert!(!billing.has(entitlement), "{entitlement}");
    }
    assert_eq!(billing.agent_session_limit(), Some(2));
}

#[test]
fn pro_grants_paid_features_and_unlimited_agent_sessions() {
    let (billing, _) = billing(Some(pro_token()), Arc::new(AtomicI64::new(START)));

    assert_eq!(billing.snapshot().plan, Plan::Pro);
    for entitlement in PAID {
        assert!(billing.has(entitlement), "{entitlement}");
    }
    assert_eq!(billing.agent_session_limit(), None);
}

#[test]
fn an_expired_plan_falls_back_to_free_and_keeps_the_stored_licence() {
    let now = Arc::new(AtomicI64::new(START));
    let (billing, store) = billing(Some(pro_token()), now.clone());
    assert!(billing.has(SCHEDULER));

    now.store(START + 15 * DAY, Ordering::SeqCst);

    assert_eq!(billing.snapshot().plan, Plan::Free);
    assert!(!billing.has(SCHEDULER));
    assert_eq!(billing.agent_session_limit(), Some(2));
    let stored = store.load().unwrap().unwrap();
    assert_eq!(stored.holder_id, "hld_1");
    assert!(stored.token.is_some());
}

#[test]
fn paid_commands_map_to_their_entitlements_and_user_data_stays_free() {
    for (command, entitlement) in [
        ("start_scheduler_service", Some(SCHEDULER)),
        ("set_shutdown_when_idle", Some(SCHEDULER)),
        ("cloud_runner_start", Some(REMOTE_CLOUD)),
        ("enroll_cloud_server", Some(REMOTE_CLOUD)),
        ("transcribe_user_speech_audio", Some(VOICE)),
        ("speech_execute", Some(VOICE)),
        ("run_media_flow_agent", Some(MEDIA_STUDIO)),
        ("media_generate_image", Some(MEDIA_STUDIO)),
        ("media_list_assets", None),
        ("media_export_asset", None),
        ("media_delete_asset", None),
        ("media_move_asset_storage", None),
        ("execute_scheduler_command", None),
        ("run_desktop_task", None),
    ] {
        assert_eq!(command_entitlement(command), entitlement, "{command}");
    }
}

#[test]
fn plan_links_follow_the_channel() {
    let web = plan_links(HUB, Channel::Web);
    assert_eq!(web.manage, format!("{HUB}/apps/machdoch"));
    assert_eq!(web.cancel, Some(format!("{HUB}/cancel")));
    assert_eq!(web.terms, format!("{HUB}/legal/terms/machdoch"));
    assert_eq!(web.privacy, format!("{HUB}/legal/privacy/machdoch"));
    assert_eq!(web.eula, format!("{HUB}/legal/eula/machdoch"));
    assert!(plan_links(HUB, Channel::Msstore).cancel.is_some());

    let steam = plan_links(HUB, Channel::Steam);
    assert_eq!(
        steam.manage,
        "https://store.steampowered.com/account/subscriptions/"
    );
    assert_eq!(steam.cancel, None);
}

#[test]
fn only_subscription_offers_are_shown() {
    let app = catalog::app(APP_SLUG).unwrap();
    for channel in [Channel::Web, Channel::Msstore, Channel::Steam] {
        let offers = subscription_offers(app.offers(channel).to_vec());
        assert_eq!(offers.len(), app.offers(channel).len(), "{channel:?}");
        assert!(offers
            .iter()
            .all(|offer| offer.kind == OfferKind::Subscription && offer.plan == Plan::Pro));
    }
    assert!(!subscription_offers(app.offers(Channel::Web).to_vec()).is_empty());
}

#[test]
fn checkout_intents_map_to_purchase_status() {
    assert_eq!(
        purchase_status(IntentStatus::Completed),
        PurchaseStatus::Completed
    );
    assert_eq!(
        purchase_status(IntentStatus::Checkout),
        PurchaseStatus::Pending
    );
    assert_eq!(
        purchase_status(IntentStatus::Refused),
        PurchaseStatus::Refused
    );
    assert_eq!(
        purchase_status(IntentStatus::Expired),
        PurchaseStatus::Cancelled
    );
}
