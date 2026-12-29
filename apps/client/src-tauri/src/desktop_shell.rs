use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Manager};

pub(crate) mod display_layout;
#[cfg(target_os = "windows")]
pub(crate) mod elevated_file_drop;
pub(crate) mod file_manager;
#[cfg(target_os = "windows")]
mod logon_path;
pub(crate) mod placement;
mod shortcut;
pub(crate) mod startup;
mod tray;
mod window;

pub(crate) const WEBVIEW_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion,IntensiveWakeUpThrottling --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

pub(crate) use file_manager::{
    handle_secondary_instance, parse_invocation_args, FileManagerInvocation,
    FileManagerInvocationState,
};
#[cfg(target_os = "windows")]
pub(crate) use logon_path::complete_path_from_logon_environment;
#[cfg(test)]
pub(crate) use shortcut::sync_shortcut_registration;
pub(crate) use shortcut::{
    sync_quick_voice_shortcut, sync_quick_voice_shortcut_with_settings,
    validate_quick_voice_shortcut,
};
pub(crate) use startup::{
    current_process_has_administrator_rights, hide_console_window_for_background_ui_launch,
    relaunch_as_administrator_if_configured, resolve_launch_context,
    restart_as_administrator_if_needed, StartupState,
};
pub(crate) use tray::create_tray;
pub(crate) use window::handle_window_event;

pub(crate) const AUTOSTART_LAUNCH_ARG: &str = "--autostart";
pub(crate) const MAIN_WINDOW_LABEL: &str = "main";
pub(crate) const QUICK_VOICE_WINDOW_LABEL: &str = "quick-voice";
pub(crate) const TRAY_MENU_WINDOW_LABEL: &str = "tray-menu";
pub(crate) const QUICK_VOICE_START_EVENT: &str = "machdoch://quick-voice-start";
pub(crate) const ADMIN_RELAUNCH_ARG: &str = "--machdoch-admin-relaunch";
const DESKTOP_TASK_EXIT_GRACE_PERIOD: Duration = Duration::from_millis(1_500);
const SETTINGS_TRANSFER_EXIT_GRACE_PERIOD: Duration = Duration::from_secs(6);
// CommitAuthorized is intentionally a point of no return. Match the longest
// transaction lease so a slow verified commit/rollback is not killed midway.
const SETTINGS_TRANSFER_COMMIT_EXIT_GRACE_PERIOD: Duration = Duration::from_secs(15 * 60);
const DESKTOP_TASK_EXIT_POLL_INTERVAL: Duration = Duration::from_millis(50);
static EXIT_REQUESTED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Default)]
pub(crate) struct QuickVoiceShortcutState(pub(crate) Mutex<Option<String>>);

#[derive(Debug, Clone)]
pub(crate) struct DesktopLaunchId(pub(crate) String);

#[derive(Debug, Clone, Default)]
pub(crate) struct LaunchContext {
    pub(crate) launched_from_autostart: bool,
    pub(crate) file_manager_invocation: Option<FileManagerInvocation>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickVoiceStartPayload {
    source_window_label: Option<String>,
}

pub(crate) fn create_desktop_launch_id() -> String {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);

    format!("{}-{timestamp}", std::process::id())
}

#[tauri::command]
pub fn get_desktop_launch_id(state: tauri::State<'_, DesktopLaunchId>) -> String {
    state.0.clone()
}

#[tauri::command]
pub fn reveal_main_window(app: AppHandle) {
    window::show_main_window(&app);
}

#[tauri::command]
pub fn hide_main_window_to_tray(app: AppHandle) {
    let transfer_state = app.state::<crate::settings_transfer::SettingsTransferState>();
    transfer_state.request_stop(
        &app,
        "Settings sharing stopped when Machdoch was hidden to the tray.",
    );
    window::hide_to_tray(&app);
}

#[tauri::command]
pub fn clear_webview_cache(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "The main machdoch window is unavailable.".to_string())?;

    window
        .clear_all_browsing_data()
        .map_err(|error| format!("Failed to clear WebView browsing data: {error}"))
}

#[tauri::command]
pub async fn ensure_assistant_window(app: AppHandle, label: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        window::ensure_assistant_window(&app, &label)
            .map(|_| ())
            .map_err(|error| format!("Failed to create assistant window `{label}`: {error}"))
    })
    .await
    .map_err(|error| format!("Assistant window creation task failed: {error}"))?
}

#[tauri::command]
pub fn sync_desktop_activity_indicator(
    app: AppHandle,
    state: tray::DesktopActivityState,
) -> Result<(), String> {
    tray::sync_desktop_activity_indicator(&app, state)
}

#[tauri::command]
pub fn quit_machdoch(app: AppHandle) {
    request_graceful_exit(&app);
}

fn exit_grace_period(transfer_active: bool, transfer_committing: bool) -> Duration {
    if transfer_committing {
        SETTINGS_TRANSFER_COMMIT_EXIT_GRACE_PERIOD
    } else if transfer_active {
        SETTINGS_TRANSFER_EXIT_GRACE_PERIOD
    } else {
        DESKTOP_TASK_EXIT_GRACE_PERIOD
    }
}

fn combined_transfer_activity(network: (bool, bool), file: (bool, bool)) -> (bool, bool) {
    (network.0 || file.0, network.1 || file.1)
}

pub(crate) fn request_graceful_exit<R: tauri::Runtime>(app: &AppHandle<R>) {
    if EXIT_REQUESTED.swap(true, Ordering::SeqCst) {
        return;
    }

    if let Err(error) = app
        .state::<crate::desktop_task::ralph_host_recovery::RalphHostRecoveryState>()
        .shutdown()
    {
        EXIT_REQUESTED.store(false, Ordering::SeqCst);
        eprintln!("Failed to stop Ralph recovery before desktop shutdown: {error}");
        return;
    }

    let app = app.clone();
    let active_task_count = {
        let state = app.state::<crate::desktop_task::DesktopTaskCancelMap>();
        crate::desktop_task::request_all_desktop_task_cancels(&state)
    };
    let network_activity = {
        let transfer_state = app.state::<crate::settings_transfer::SettingsTransferState>();
        let active = transfer_state.request_stop(
            &app,
            "Settings sharing stopped because Machdoch is closing.",
        );
        (active, transfer_state.is_commit_critical())
    };
    let file_activity = {
        let file_state = app.state::<crate::settings_transfer::SettingsFileTransferState>();
        file_state.request_stop();
        file_state.activity()
    };
    let (transfer_active, transfer_committing) =
        combined_transfer_activity(network_activity, file_activity);

    if active_task_count == 0 && !transfer_active {
        app.exit(0);
        return;
    }

    thread::spawn(move || {
        let mut deadline = Instant::now() + exit_grace_period(transfer_active, transfer_committing);
        let mut commit_grace_started = transfer_committing;

        while Instant::now() < deadline {
            let has_active_tasks = {
                let state = app.state::<crate::desktop_task::DesktopTaskCancelMap>();
                crate::desktop_task::request_all_desktop_task_cancels(&state) > 0
            };
            let network_activity = {
                let transfer_state = app.state::<crate::settings_transfer::SettingsTransferState>();
                transfer_state.activity()
            };
            let file_activity = {
                let file_state = app.state::<crate::settings_transfer::SettingsFileTransferState>();
                file_state.activity()
            };
            let (transfer_active, transfer_committing) =
                combined_transfer_activity(network_activity, file_activity);

            // CommitAuthorized is the point of no return. It can arrive while
            // shutdown is already waiting on the shorter cancellation grace
            // period, so promote the deadline when that transition is first
            // observed instead of risking process exit during commit/rollback.
            if transfer_committing && !commit_grace_started {
                deadline = Instant::now() + SETTINGS_TRANSFER_COMMIT_EXIT_GRACE_PERIOD;
                commit_grace_started = true;
            }

            if !has_active_tasks && !transfer_active {
                break;
            }

            thread::sleep(DESKTOP_TASK_EXIT_POLL_INTERVAL);
        }

        app.exit(0);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_window_uses_the_shared_webview_browser_args() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri config");
        assert_eq!(
            config["app"]["windows"][0]["additionalBrowserArgs"],
            WEBVIEW_BROWSER_ARGS
        );
    }

    #[test]
    fn settings_transfer_commit_gets_the_longest_exit_grace_period() {
        assert_eq!(
            exit_grace_period(true, true),
            SETTINGS_TRANSFER_COMMIT_EXIT_GRACE_PERIOD
        );
        assert_eq!(
            exit_grace_period(true, false),
            SETTINGS_TRANSFER_EXIT_GRACE_PERIOD
        );
        assert_eq!(
            exit_grace_period(false, false),
            DESKTOP_TASK_EXIT_GRACE_PERIOD
        );
    }

    #[test]
    fn graceful_exit_combines_network_and_file_transfer_activity() {
        assert_eq!(
            combined_transfer_activity((false, false), (true, true)),
            (true, true)
        );
        assert_eq!(
            combined_transfer_activity((true, false), (false, false)),
            (true, false)
        );
        assert_eq!(
            combined_transfer_activity((false, false), (false, false)),
            (false, false)
        );
    }
}
