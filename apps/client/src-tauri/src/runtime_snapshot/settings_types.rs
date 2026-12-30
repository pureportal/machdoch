use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::{AudioProviderAvailability, WebSearchProviderAvailability};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserWebSearchSettings {
    pub(super) active_provider: String,
    pub(super) api_keys: HashMap<String, String>,
    pub(super) provider_availability: Vec<WebSearchProviderAvailability>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserVoiceSettings {
    pub(super) active_provider: String,
    pub(super) provider_availability: Vec<AudioProviderAvailability>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserSpeechToTextSettings {
    pub(super) active_provider: String,
    pub(super) input_device_id: Option<String>,
    pub(super) key_terms: Vec<String>,
    pub(super) speech_context: String,
    pub(super) auto_translate_to_english: bool,
    pub(super) auto_format: bool,
    pub(super) provider_availability: Vec<AudioProviderAvailability>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserMemorySettings {
    pub(super) global_enabled: bool,
    pub(super) workspace_default_enabled: bool,
    pub(super) entries: Vec<UserMemoryEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfigDocument {
    pub(super) scope: String,
    pub(super) path: String,
    pub(super) exists: bool,
    pub(super) raw: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserReviewModelSettings {
    pub(super) mode: String,
    pub(super) provider: Option<String>,
    pub(super) model: Option<String>,
    pub(super) reasoning: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserInternalTaskModelSettings {
    pub(super) provider: Option<String>,
    pub(super) model: Option<String>,
    pub(super) reasoning: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserAgentLimitsSettings {
    pub(crate) automatic_retries: bool,
    pub(crate) retry_attempts: u32,
    pub(crate) stop_queue_on_failure: bool,
    pub(super) infinite: bool,
    pub(super) executor_turns: u32,
    pub(super) autopilot_executor_iterations: u32,
    pub(super) goal_passes: u32,
    pub(super) goal_stalled_passes: u32,
    pub(super) goal_verification_minutes: u32,
    pub(super) background_wait_minutes: u32,
    pub(super) usage_limit_wait_minutes: u32,
    pub(super) question_timeout_minutes: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserWorkspaceRunSettings {
    pub(crate) startup_delay_ms: u64,
    pub(crate) health_check_interval_ms: u64,
    pub(crate) health_check_timeout_ms: u64,
    pub(crate) health_check_failure_threshold: u32,
    pub(crate) sequential_readiness_timeout_ms: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserDesktopSettings {
    pub(crate) autostart_enabled: bool,
    pub(crate) autostart_minimized: bool,
    pub(crate) autostart_to_tray: bool,
    pub(crate) always_run_as_administrator: bool,
    pub(crate) ai_context_max_messages: u32,
    pub(crate) adaptive_controller_enabled: bool,
    pub(crate) chat_idle_timeout_minutes: u32,
    pub(crate) inactive_session_archive_days: u32,
    pub(crate) archived_session_retention_days: u32,
    pub(crate) quick_voice_enabled: bool,
    pub(crate) quick_voice_shortcut: String,
    pub(crate) quick_voice_silence_seconds: f64,
    pub(crate) quick_voice_max_messages: u32,
    pub(crate) share_user_activity: bool,
    pub(crate) sync_branch_variable: bool,
}

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct UserDesktopLaunchPreferences {
    pub(crate) autostart_minimized: bool,
    pub(crate) autostart_to_tray: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct WorkspaceConfigFile {
    pub(super) default_mode: Option<String>,
    pub(super) provider: Option<String>,
    pub(super) model: Option<String>,
    pub(super) reasoning: Option<String>,
    pub(super) reasoning_mode: Option<ReasoningExecutionMode>,
    pub(super) context_window: Option<ContextWindow>,
    pub(super) offline: Option<bool>,
    pub(super) agent_limits: Option<UserAgentLimitsConfigFile>,
    pub(super) compatibility: Option<WorkspaceCompatibilityConfig>,
    pub(super) workspace_memory_enabled: Option<bool>,
    pub(super) reasoning_bank_enabled: Option<bool>,
    pub(super) auto_gitignore: Option<bool>,
    pub(super) git_file_system_monitor: Option<bool>,
    pub(super) adaptive_controller_enabled: Option<bool>,
    pub(super) release_stage: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum ContextWindow {
    Mode(String),
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ReasoningExecutionMode {
    Standard,
    Pro,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct WorkspaceCompatibilityConfig {
    pub(super) discover_github_customizations: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserConfigFile {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) answer_language: Option<String>,
    #[serde(default)]
    pub(super) api_keys: HashMap<String, String>,
    #[serde(default)]
    pub(super) agent_cli_paths: HashMap<String, String>,
    #[serde(default)]
    pub(super) web_search: UserWebSearchConfigFile,
    #[serde(default)]
    pub(super) voice: UserVoiceConfigFile,
    #[serde(default)]
    pub(super) speech_to_text: UserSpeechToTextConfigFile,
    #[serde(default)]
    pub(super) desktop: UserDesktopConfigFile,
    #[serde(default)]
    pub(super) agent_limits: UserAgentLimitsConfigFile,
    #[serde(default)]
    pub(super) workspace_run: UserWorkspaceRunConfigFile,
    #[serde(default)]
    pub(super) memory: UserMemoryConfigFile,
    #[serde(default)]
    pub(super) review_model: UserReviewModelConfigFile,
    #[serde(default)]
    pub(super) internal_task_model: UserInternalTaskModelConfigFile,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserWebSearchConfigFile {
    pub(super) active_provider: Option<String>,
    #[serde(default)]
    pub(super) api_keys: HashMap<String, String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserVoiceConfigFile {
    pub(super) active_provider: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserSpeechToTextConfigFile {
    pub(super) active_provider: Option<String>,
    pub(super) input_device_id: Option<String>,
    #[serde(default)]
    pub(super) key_terms: Vec<String>,
    pub(super) speech_context: Option<String>,
    pub(super) auto_translate_to_english: Option<bool>,
    pub(super) auto_format: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserDesktopConfigFile {
    pub(super) autostart_minimized: Option<bool>,
    pub(super) autostart_to_tray: Option<bool>,
    pub(super) always_run_as_administrator: Option<bool>,
    pub(super) ai_context_max_messages: Option<u32>,
    pub(super) adaptive_controller_enabled: Option<bool>,
    pub(super) chat_idle_timeout_minutes: Option<u32>,
    pub(super) inactive_session_archive_days: Option<u32>,
    pub(super) archived_session_retention_days: Option<u32>,
    pub(super) quick_voice_enabled: Option<bool>,
    pub(super) quick_voice_shortcut: Option<String>,
    pub(super) quick_voice_silence_seconds: Option<f64>,
    pub(super) quick_voice_max_messages: Option<u32>,
    pub(super) share_user_activity: Option<bool>,
    pub(super) sync_branch_variable: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserAgentLimitsConfigFile {
    pub(super) automatic_retries: Option<bool>,
    pub(super) retry_attempts: Option<u32>,
    pub(super) stop_queue_on_failure: Option<bool>,
    pub(super) infinite: Option<bool>,
    pub(super) executor_turns: Option<u32>,
    pub(super) autopilot_executor_iterations: Option<u32>,
    pub(super) goal_passes: Option<u32>,
    pub(super) goal_stalled_passes: Option<u32>,
    pub(super) goal_verification_minutes: Option<u32>,
    pub(super) background_wait_minutes: Option<u32>,
    pub(super) usage_limit_wait_minutes: Option<u32>,
    pub(super) question_timeout_minutes: Option<u32>,
}

impl From<&UserAgentLimitsSettings> for UserAgentLimitsConfigFile {
    fn from(settings: &UserAgentLimitsSettings) -> Self {
        Self {
            automatic_retries: Some(settings.automatic_retries),
            retry_attempts: Some(settings.retry_attempts),
            stop_queue_on_failure: Some(settings.stop_queue_on_failure),
            infinite: Some(settings.infinite),
            executor_turns: Some(settings.executor_turns),
            autopilot_executor_iterations: Some(settings.autopilot_executor_iterations),
            goal_passes: Some(settings.goal_passes),
            goal_stalled_passes: Some(settings.goal_stalled_passes),
            goal_verification_minutes: Some(settings.goal_verification_minutes),
            background_wait_minutes: Some(settings.background_wait_minutes),
            usage_limit_wait_minutes: Some(settings.usage_limit_wait_minutes),
            question_timeout_minutes: Some(settings.question_timeout_minutes),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserMemoryConfigFile {
    pub(super) global_enabled: Option<bool>,
    pub(super) workspace_default_enabled: Option<bool>,
    #[serde(default)]
    pub(super) entries: Vec<UserMemoryEntry>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserReviewModelConfigFile {
    pub(super) mode: Option<String>,
    pub(super) provider: Option<String>,
    pub(super) model: Option<String>,
    pub(super) reasoning: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserInternalTaskModelConfigFile {
    pub(super) provider: Option<String>,
    pub(super) model: Option<String>,
    pub(super) reasoning: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserWorkspaceRunConfigFile {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) startup_delay_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) health_check_interval_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) health_check_timeout_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) health_check_failure_threshold: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) sequential_readiness_timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserMemoryEntry {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) applicability: Option<serde_json::Value>,
    pub(super) id: String,
    pub(super) scope: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) source_session_id: Option<String>,
    #[serde(default)]
    pub(super) key: String,
    #[serde(default)]
    pub(super) kind: String,
    pub(super) content: String,
    #[serde(default)]
    pub(super) search_terms: Vec<String>,
    #[serde(default = "default_memory_importance")]
    pub(super) importance: u8,
    #[serde(default = "default_memory_confidence")]
    pub(super) confidence: f64,
    pub(super) created_at: u64,
    pub(super) updated_at: u64,
}

fn default_memory_importance() -> u8 {
    3
}

fn default_memory_confidence() -> f64 {
    1.0
}
