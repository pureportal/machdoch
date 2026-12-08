use super::{MEDIA_STUDIO, REMOTE_CLOUD, SCHEDULER, VOICE};

pub(crate) const UPGRADE_REQUIRED: &str = "Upgrade to use this feature.";

const MEDIA_DATA_PREFIXES: &[&str] = &[
    "media_cancel_",
    "media_delete_",
    "media_export_",
    "media_get_",
    "media_list_",
    "media_read_",
    "media_remove_",
];

const MEDIA_DATA_COMMANDS: &[&str] = &[
    "media_move_asset_storage",
    "media_plan_asset_deletion",
    "media_plan_model_addon_removal",
    "media_plan_model_removal",
    "media_resume_asset_storage",
    "media_use_model_storage",
];

pub(crate) fn command_entitlement(command: &str) -> Option<&'static str> {
    match command {
        "start_scheduler_service" | "set_shutdown_when_idle" | "shutdown_if_idle" => {
            Some(SCHEDULER)
        }
        "enroll_cloud_server"
        | "sign_in_cloud_server"
        | "reconnect_cloud_server"
        | "cloud_runner_start"
        | "cloud_workspace_request" => Some(REMOTE_CLOUD),
        "speech_execute"
        | "transcribe_user_speech_audio"
        | "begin_user_speech_transcription"
        | "run_live_voice_command" => Some(VOICE),
        "run_media_flow_agent" => Some(MEDIA_STUDIO),
        command if command.starts_with("media_") && !is_media_data_command(command) => {
            Some(MEDIA_STUDIO)
        }
        _ => None,
    }
}

fn is_media_data_command(command: &str) -> bool {
    MEDIA_DATA_COMMANDS.contains(&command)
        || MEDIA_DATA_PREFIXES
            .iter()
            .any(|prefix| command.starts_with(prefix))
}
