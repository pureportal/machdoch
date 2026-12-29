use std::collections::{BTreeMap, BTreeSet};

use serde::{de::Error as _, Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::{error::Error, fmt};

pub mod context_packs;
pub mod device_settings;
pub mod speech;
pub mod identifiers;
pub mod instructions;
pub mod skills;
mod media;
mod operation;
pub mod ralph;
pub mod scheduler;
mod snapshot;
pub mod workspace;
pub const MAX_COMPOSER_TEXT_CHARACTERS: usize = 1_000_000;

pub const GATEWAY_PROTOCOL_VERSION: u32 = 4;
pub const PRODUCT_CAPABILITY: &str = "product.v4";
pub const APP_UPDATE_CAPABILITY: &str = "app-update.v1";
pub const PRODUCT_SNAPSHOT_VERSION: u32 = 5;
pub const MAX_GATEWAY_MESSAGE_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_MANAGED_SETTINGS_DELIVERY_BYTES: usize = 18 * 1024 * 1024;
pub const MANAGED_SETTINGS_SCHEMA_VERSION: u8 = 3;
pub const LEGACY_MANAGED_SETTINGS_SCHEMA_VERSION: u8 = 2;
pub const MAX_MANAGED_SETTINGS_COLLECTION_ENTRIES: usize = 128;
pub const MAX_MANAGED_SETTINGS_SECRETS: usize = 128;
pub const MAX_MANAGED_SETTINGS_LAYERS: usize = 8;
pub const MAX_MANAGED_MCP_SERVERS: usize = 64;
pub const MANAGED_SETTINGS_POLICY_FIELDS: [&str; 10] = [
    "model",
    "mode",
    "reasoning",
    "webSearchProvider",
    "theme",
    "density",
    "accent",
    "infinite",
    "executorTurns",
    "autopilotExecutorIterations",
];
pub const MAX_MANAGED_SETTINGS_REVISION: u64 = 9_007_199_254_740_991;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagedSettingsValidationError(String);

impl fmt::Display for ManagedSettingsValidationError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl Error for ManagedSettingsValidationError {}

#[derive(Debug)]
pub enum GatewayPayloadBudgetError {
    Serialization(serde_json::Error),
    Deserialization(serde_json::Error),
    Exceeded,
}

impl fmt::Display for GatewayPayloadBudgetError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Serialization(_) => formatter.write_str("Failed to encode gateway message."),
            Self::Deserialization(_) => formatter.write_str("Failed to decode gateway message."),
            Self::Exceeded => {
                formatter.write_str("Gateway message exceeds the 4 MiB payload budget.")
            }
        }
    }
}

impl Error for GatewayPayloadBudgetError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Serialization(error) | Self::Deserialization(error) => Some(error),
            Self::Exceeded => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedSettingsDelivery {
    pub schema_version: u8,
    pub manager_id: String,
    pub profile: Option<FleetManagedSettingsProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layers: Option<Vec<FleetManagedSettingsLayer>>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedSettingsLayer {
    pub profile_id: String,
    pub name: String,
    pub revision: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedSettingsLayerIdentity {
    pub profile_id: String,
    pub revision: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawFleetManagedSettingsDelivery {
    schema_version: u8,
    manager_id: String,
    #[serde(deserialize_with = "Option::deserialize")]
    profile: Option<FleetManagedSettingsProfile>,
    #[serde(default)]
    layers: Option<Vec<FleetManagedSettingsLayer>>,
}

impl<'de> Deserialize<'de> for FleetManagedSettingsDelivery {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let raw = RawFleetManagedSettingsDelivery::deserialize(deserializer)?;
        let mut delivery = Self {
            schema_version: raw.schema_version,
            manager_id: raw.manager_id,
            profile: raw.profile,
            layers: raw.layers,
        };
        delivery.normalize();
        delivery.validate().map_err(D::Error::custom)?;
        Ok(delivery)
    }
}

impl FleetManagedSettingsDelivery {
    fn normalize(&mut self) {
        for layer in self.layers.iter_mut().flatten() {
            normalize_managed_string(&mut layer.name);
        }
        let Some(profile) = &mut self.profile else {
            return;
        };

        normalize_managed_string(&mut profile.name);
        for server in profile.document.mcp_servers.iter_mut().flatten() {
            normalize_managed_option(&mut server.title);
            match &mut server.transport {
                FleetManagedMcpTransport::Stdio { command, .. } => {
                    normalize_managed_string(command)
                }
                FleetManagedMcpTransport::StreamableHttp { url, .. }
                | FleetManagedMcpTransport::Sse { url, .. } => normalize_managed_string(url),
            }
        }
        normalize_managed_option(&mut profile.document.defaults.model);

        for instruction in &mut profile.document.instructions {
            normalize_managed_string(&mut instruction.name);
            normalize_managed_values(&mut instruction.tags);
        }

        for context_pack in &mut profile.document.context_packs {
            normalize_managed_string(&mut context_pack.name);
            normalize_managed_option(&mut context_pack.model);
            normalize_managed_values(&mut context_pack.trigger_phrases);
            normalize_managed_values(&mut context_pack.path_patterns);
        }

        for prompt in &mut profile.document.prompts {
            normalize_managed_string(&mut prompt.relative_path);
        }
    }

    pub fn validate(&self) -> Result<(), ManagedSettingsValidationError> {
        if self.schema_version != MANAGED_SETTINGS_SCHEMA_VERSION
            && self.schema_version != LEGACY_MANAGED_SETTINGS_SCHEMA_VERSION
        {
            return Err(managed_settings_error(
                "Managed settings schema version is invalid.",
            ));
        }
        if !valid_managed_identifier(&self.manager_id, "manager") {
            return Err(managed_settings_error(
                "Managed settings manager id is invalid.",
            ));
        }
        if let Some(profile) = &self.profile {
            validate_managed_profile(profile)?;
        }
        if self.schema_version == LEGACY_MANAGED_SETTINGS_SCHEMA_VERSION
            && (self.layers.is_some()
                || self.profile.as_ref().is_some_and(|profile| {
                    profile.document.policy.is_some() || profile.document.mcp_servers.is_some()
                }))
        {
            return Err(managed_settings_error(
                "Managed settings fields require schema version 3.",
            ));
        }
        if let Some(layers) = &self.layers {
            let mut ids = BTreeSet::new();
            if layers.is_empty()
                || layers.len() > MAX_MANAGED_SETTINGS_LAYERS
                || self.profile.as_ref().map(|profile| &profile.profile_id)
                    != layers.first().map(|layer| &layer.profile_id)
                || layers.iter().any(|layer| {
                    !valid_managed_identifier(&layer.profile_id, "profile")
                        || !valid_managed_name(&layer.name, 120)
                        || layer.revision == 0
                        || layer.revision > MAX_MANAGED_SETTINGS_REVISION
                        || !ids.insert(layer.profile_id.clone())
                })
            {
                return Err(managed_settings_error(
                    "Managed settings layers are inconsistent.",
                ));
            }
        }
        let payload = serde_json::to_vec(self).map_err(|_| {
            managed_settings_error("Managed settings delivery could not be serialized.")
        })?;
        if payload.len() > MAX_MANAGED_SETTINGS_DELIVERY_BYTES {
            return Err(managed_settings_error(
                "Managed settings delivery exceeds the 18 MiB payload budget.",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedSettingsProfile {
    pub profile_id: String,
    pub name: String,
    pub revision: u64,
    pub document: FleetManagedSettingsDocument,
    pub secrets: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedSettingsDocument {
    pub defaults: FleetManagedDefaults,
    pub agent_limits: FleetManagedAgentLimits,
    pub instructions: Vec<FleetManagedInstruction>,
    pub context_packs: Vec<FleetManagedContextPack>,
    pub prompts: Vec<FleetManagedPrompt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy: Option<FleetManagedPolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_servers: Option<Vec<FleetManagedMcpServer>>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedPolicy {
    pub enforced: Vec<String>,
}

impl FleetManagedSettingsDocument {
    /// Documents without a policy predate schema version 3 and enforce every value.
    pub fn is_enforced(&self, key: &str) -> bool {
        self.policy
            .as_ref()
            .is_none_or(|policy| policy.enforced.iter().any(|entry| entry == key))
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedMcpServer {
    pub id: String,
    pub title: Option<String>,
    pub enabled: bool,
    pub transport: FleetManagedMcpTransport,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum FleetManagedMcpTransport {
    #[serde(rename = "stdio")]
    Stdio {
        command: String,
        args: Vec<String>,
        env: BTreeMap<String, String>,
    },
    #[serde(rename = "streamable-http")]
    StreamableHttp {
        url: String,
        headers: BTreeMap<String, String>,
    },
    #[serde(rename = "sse")]
    Sse {
        url: String,
        headers: BTreeMap<String, String>,
    },
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedDefaults {
    pub provider: Option<String>,
    pub model: Option<String>,
    pub mode: Option<String>,
    pub reasoning: Option<String>,
    pub web_search_provider: Option<String>,
    pub theme: Option<String>,
    pub density: Option<String>,
    pub accent: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedAgentLimits {
    pub infinite: Option<bool>,
    pub executor_turns: Option<u32>,
    pub autopilot_executor_iterations: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedInstruction {
    pub id: String,
    pub name: String,
    pub body: String,
    pub enabled: bool,
    pub global: bool,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedContextPackVariable {
    pub name: String,
    pub default_value: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedContextPack {
    pub id: String,
    pub name: String,
    pub instructions: String,
    pub prompt: String,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub mode: Option<String>,
    pub reasoning: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub temporary: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub use_workspace_memory: Option<bool>,
    pub variables: Vec<FleetManagedContextPackVariable>,
    pub trigger_phrases: Vec<String>,
    pub path_patterns: Vec<String>,
    pub prompt_enhancement_mode: Option<String>,
    pub interview_enabled: Option<bool>,
    pub session_memory_enabled: Option<bool>,
    pub use_global_memory: Option<bool>,
    pub ui_control_enabled: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetManagedPrompt {
    pub id: String,
    pub relative_path: String,
    pub content: String,
}

fn managed_settings_error(message: &str) -> ManagedSettingsValidationError {
    ManagedSettingsValidationError(message.to_string())
}

fn valid_managed_identifier(value: &str, prefix: &str) -> bool {
    value
        .strip_prefix(prefix)
        .and_then(|value| value.strip_prefix('_'))
        .is_some_and(|value| {
            value.len() == 24
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
        })
}

fn valid_managed_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && bytes.iter().copied().enumerate().all(|(index, byte)| {
            matches!(index, 8 | 13 | 18 | 23)
                .then_some(byte == b'-')
                .unwrap_or_else(|| byte.is_ascii_hexdigit())
        })
        && matches!(bytes[14], b'1'..=b'8')
        && matches!(bytes[19], b'8' | b'9' | b'a' | b'b' | b'A' | b'B')
}

fn valid_managed_text(value: &str, maximum: usize, required: bool) -> bool {
    (!required || !value.is_empty())
        && value.encode_utf16().count() <= maximum
        && !value.contains('\0')
}

fn valid_managed_name(value: &str, maximum: usize) -> bool {
    let value = ecmascript_trim(value);
    !value.is_empty()
        && value.encode_utf16().count() <= maximum
        && !value.chars().any(char::is_control)
}

fn valid_managed_list_value(value: &str, maximum: usize) -> bool {
    valid_managed_name(value, maximum)
}

fn valid_managed_optional_text(value: Option<&str>) -> bool {
    value.is_none_or(|value| valid_managed_name(value, 200))
}

fn valid_managed_provider(value: Option<&str>) -> bool {
    value.is_none_or(|value| {
        matches!(
            value,
            "openai"
                | "anthropic"
                | "google"
                | "langdock"
                | "codex-cli"
                | "claude-cli"
                | "copilot-cli"
                | "local"
        )
    })
}

fn valid_managed_mode(value: Option<&str>) -> bool {
    value.is_none_or(|value| matches!(value, "ask" | "machdoch"))
}

fn valid_managed_reasoning(value: Option<&str>) -> bool {
    value.is_none_or(|value| {
        matches!(
            value,
            "default"
                | "none"
                | "minimal"
                | "low"
                | "medium"
                | "high"
                | "xhigh"
                | "max"
                | "ultra"
                | "aeon"
        )
    })
}

fn validate_managed_profile(
    profile: &FleetManagedSettingsProfile,
) -> Result<(), ManagedSettingsValidationError> {
    if !valid_managed_identifier(&profile.profile_id, "profile") {
        return Err(managed_settings_error(
            "Managed settings profile id is invalid.",
        ));
    }
    if !valid_managed_name(&profile.name, 120) {
        return Err(managed_settings_error(
            "Managed settings profile name is invalid.",
        ));
    }
    if profile.revision == 0 || profile.revision > MAX_MANAGED_SETTINGS_REVISION {
        return Err(managed_settings_error(
            "Managed settings profile revision is invalid.",
        ));
    }
    if profile.secrets.len() > MAX_MANAGED_SETTINGS_SECRETS
        || profile.secrets.iter().any(|(id, value)| {
            !valid_managed_secret_id(id) || !valid_managed_text(value, 8_192, true)
        })
    {
        return Err(managed_settings_error(
            "Managed settings secrets are invalid.",
        ));
    }
    validate_managed_document(&profile.document)
}

fn valid_managed_secret_id(value: &str) -> bool {
    let mut characters = value.bytes();
    matches!(characters.next(), Some(byte) if byte.is_ascii_lowercase())
        && value.len() <= 64
        && characters.all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'_' | b'-')
        })
}

fn validate_managed_document(
    document: &FleetManagedSettingsDocument,
) -> Result<(), ManagedSettingsValidationError> {
    validate_managed_defaults(&document.defaults)?;
    if document
        .agent_limits
        .executor_turns
        .is_some_and(|value| value == 0 || value > 100_000)
        || document
            .agent_limits
            .autopilot_executor_iterations
            .is_some_and(|value| value == 0 || value > 100_000)
    {
        return Err(managed_settings_error(
            "Managed settings agent limits are invalid.",
        ));
    }
    if document.instructions.len() > MAX_MANAGED_SETTINGS_COLLECTION_ENTRIES
        || document.context_packs.len() > MAX_MANAGED_SETTINGS_COLLECTION_ENTRIES
        || document.prompts.len() > MAX_MANAGED_SETTINGS_COLLECTION_ENTRIES
    {
        return Err(managed_settings_error(
            "Managed settings collection exceeds its limit.",
        ));
    }
    validate_managed_instructions(&document.instructions)?;
    validate_managed_context_packs(&document.context_packs)?;
    validate_managed_prompts(&document.prompts)?;
    if let Some(policy) = &document.policy {
        validate_managed_policy(policy)?;
    }
    if let Some(servers) = &document.mcp_servers {
        validate_managed_mcp_servers(servers)?;
    }
    Ok(())
}

fn valid_managed_policy_key(value: &str) -> bool {
    MANAGED_SETTINGS_POLICY_FIELDS.contains(&value)
        || value
            .strip_prefix("secret:")
            .is_some_and(valid_managed_secret_id)
}

fn validate_managed_policy(policy: &FleetManagedPolicy) -> Result<(), ManagedSettingsValidationError> {
    let mut keys = BTreeSet::new();
    if policy.enforced.len() > MANAGED_SETTINGS_POLICY_FIELDS.len() + MAX_MANAGED_SETTINGS_SECRETS
        || policy
            .enforced
            .iter()
            .any(|key| !valid_managed_policy_key(key) || !keys.insert(key.as_str()))
    {
        return Err(managed_settings_error(
            "Managed settings policy is invalid.",
        ));
    }
    Ok(())
}

fn valid_managed_mcp_server_id(value: &str) -> bool {
    let mut bytes = value.bytes();
    matches!(bytes.next(), Some(byte) if byte.is_ascii_lowercase() || byte.is_ascii_digit())
        && value.len() <= 64
        && bytes.all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'.' | b'_' | b'-')
        })
}

fn valid_managed_mcp_entries(
    entries: &BTreeMap<String, String>,
    valid_key: impl Fn(&str) -> bool,
) -> bool {
    entries.len() <= 64
        && entries
            .iter()
            .all(|(key, value)| valid_key(key) && valid_managed_text(value, 8_192, false))
}

fn valid_managed_environment_name(value: &str) -> bool {
    let mut bytes = value.bytes();
    matches!(bytes.next(), Some(byte) if byte.is_ascii_alphabetic() || byte == b'_')
        && value.len() <= 128
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn valid_managed_header_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value.bytes().all(|byte| {
            byte.is_ascii_alphanumeric()
                || matches!(
                    byte,
                    b'!' | b'#'
                        | b'$'
                        | b'%'
                        | b'&'
                        | b'\''
                        | b'*'
                        | b'+'
                        | b'.'
                        | b'^'
                        | b'_'
                        | b'`'
                        | b'|'
                        | b'~'
                        | b'-'
                )
        })
}

fn valid_managed_mcp_url(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    let rest = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"));
    value.encode_utf16().count() <= 4_000
        && !value.chars().any(char::is_control)
        && rest.is_some_and(|rest| {
            rest.split(['/', '?', '#'])
                .next()
                .is_some_and(|host| !host.is_empty())
        })
}

fn validate_managed_mcp_servers(
    servers: &[FleetManagedMcpServer],
) -> Result<(), ManagedSettingsValidationError> {
    let mut ids = BTreeSet::new();
    let valid = servers.len() <= MAX_MANAGED_MCP_SERVERS
        && servers.iter().all(|server| {
            valid_managed_mcp_server_id(&server.id)
                && ids.insert(server.id.as_str())
                && valid_managed_optional_text(server.title.as_deref())
                && match &server.transport {
                    FleetManagedMcpTransport::Stdio { command, args, env } => {
                        let command = ecmascript_trim(command);
                        !command.is_empty()
                            && command.encode_utf16().count() <= 4_000
                            && !command.chars().any(char::is_control)
                            && args.len() <= 128
                            && args.iter().all(|arg| valid_managed_text(arg, 8_192, false))
                            && valid_managed_mcp_entries(env, valid_managed_environment_name)
                    }
                    FleetManagedMcpTransport::StreamableHttp { url, headers }
                    | FleetManagedMcpTransport::Sse { url, headers } => {
                        valid_managed_mcp_url(ecmascript_trim(url))
                            && valid_managed_mcp_entries(headers, valid_managed_header_name)
                    }
                }
        });
    if !valid {
        return Err(managed_settings_error(
            "Managed settings MCP servers are invalid.",
        ));
    }
    Ok(())
}

fn validate_managed_defaults(
    defaults: &FleetManagedDefaults,
) -> Result<(), ManagedSettingsValidationError> {
    if !valid_managed_provider(defaults.provider.as_deref())
        || !valid_managed_optional_text(defaults.model.as_deref())
        || !valid_managed_mode(defaults.mode.as_deref())
        || !valid_managed_reasoning(defaults.reasoning.as_deref())
        || !defaults
            .web_search_provider
            .as_deref()
            .is_none_or(|value| matches!(value, "none" | "perplexity" | "tavily" | "serper"))
        || !defaults
            .theme
            .as_deref()
            .is_none_or(|value| matches!(value, "dark" | "light"))
        || !defaults
            .density
            .as_deref()
            .is_none_or(|value| matches!(value, "comfortable" | "compact"))
        || !defaults
            .accent
            .as_deref()
            .is_none_or(|value| matches!(value, "sky" | "emerald" | "violet" | "amber"))
        || (defaults.model.is_some() && defaults.provider.is_none())
    {
        return Err(managed_settings_error(
            "Managed settings defaults are invalid.",
        ));
    }
    Ok(())
}

fn validate_managed_instructions(
    instructions: &[FleetManagedInstruction],
) -> Result<(), ManagedSettingsValidationError> {
    let mut ids = BTreeSet::new();
    let mut names = BTreeSet::new();
    for instruction in instructions {
        if !valid_managed_uuid(&instruction.id)
            || !valid_managed_name(&instruction.name, 200)
            || !valid_managed_text(&instruction.body, 128 * 1024, true)
            || instruction.tags.len() > 64
            || instruction
                .tags
                .iter()
                .any(|tag| !valid_managed_list_value(tag, 80) || tag.contains(','))
            || !unique_normalized_values(&instruction.tags)
            || !ids.insert(instruction.id.clone())
            || !names.insert(ecmascript_trim(&instruction.name).to_lowercase())
        {
            return Err(managed_settings_error(
                "Managed settings instructions are invalid.",
            ));
        }
    }
    Ok(())
}

fn validate_managed_context_packs(
    context_packs: &[FleetManagedContextPack],
) -> Result<(), ManagedSettingsValidationError> {
    let mut ids = BTreeSet::new();
    let mut names = BTreeSet::new();
    for pack in context_packs {
        if !valid_managed_uuid(&pack.id)
            || !valid_managed_name(&pack.name, 200)
            || pack.instructions.contains('\0')
            || pack.prompt.contains('\0')
            || !valid_managed_provider(pack.provider.as_deref())
            || !valid_managed_optional_text(pack.model.as_deref())
            || !valid_managed_mode(pack.mode.as_deref())
            || !valid_managed_reasoning(pack.reasoning.as_deref())
            || pack.context_window.as_ref().is_some_and(|value| {
                !matches!(value.as_str(), Some("lowest" | "default" | "highest"))
            })
            || (pack.provider.is_some() != pack.model.is_some())
            || (pack.instructions.is_empty() && pack.prompt.is_empty())
            || pack.variables.len() > 64
            || pack.trigger_phrases.len() > 64
            || pack.path_patterns.len() > 64
            || pack
                .trigger_phrases
                .iter()
                .chain(&pack.path_patterns)
                .any(|value| !valid_managed_list_value(value, 500))
            || !valid_managed_prompt_enhancement_mode(pack.prompt_enhancement_mode.as_deref())
            || !valid_managed_variables(&pack.variables)
            || !ids.insert(pack.id.clone())
            || !names.insert(ecmascript_trim(&pack.name).to_lowercase())
        {
            return Err(managed_settings_error(
                "Managed settings context packs are invalid.",
            ));
        }
    }
    Ok(())
}

fn valid_managed_prompt_enhancement_mode(value: Option<&str>) -> bool {
    value.is_none_or(|value| matches!(value, "off" | "simple" | "web-search"))
}

fn valid_managed_variables(values: &[FleetManagedContextPackVariable]) -> bool {
    let mut names = BTreeSet::new();
    values.iter().all(|variable| {
        valid_managed_variable_name(&variable.name)
            && variable
                .default_value
                .as_deref()
                .is_none_or(|value| valid_managed_text(value, 8_000, false))
            && names.insert(variable.name.clone())
    })
}

fn valid_managed_variable_name(value: &str) -> bool {
    let mut characters = value.bytes();
    matches!(characters.next(), Some(byte) if byte.is_ascii_alphabetic() || byte == b'_')
        && value.len() <= 80
        && characters.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn validate_managed_prompts(
    prompts: &[FleetManagedPrompt],
) -> Result<(), ManagedSettingsValidationError> {
    let mut ids = BTreeSet::new();
    let mut paths = BTreeSet::new();
    for prompt in prompts {
        if !valid_managed_uuid(&prompt.id)
            || !valid_managed_prompt_path(&prompt.relative_path)
            || !valid_managed_text(&prompt.content, 128 * 1024, true)
            || !ids.insert(prompt.id.clone())
            || !paths.insert(ecmascript_trim(&prompt.relative_path).to_lowercase())
        {
            return Err(managed_settings_error(
                "Managed settings prompts are invalid.",
            ));
        }
    }
    Ok(())
}

fn valid_managed_prompt_path(value: &str) -> bool {
    let value = ecmascript_trim(value);
    if value.is_empty()
        || value.len() > 1_000
        || value.contains('\\')
        || value.starts_with('/')
        || !value.ends_with(".prompt.md")
    {
        return false;
    }
    let components = value.split('/').collect::<Vec<_>>();
    components.len() <= 16
        && components.iter().all(|component| {
            *component != "."
                && *component != ".."
                && !component.is_empty()
                && component.len() <= 120
                && component.bytes().enumerate().all(|(index, byte)| {
                    (index == 0 && byte.is_ascii_alphanumeric())
                        || (index > 0
                            && (byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-')))
                })
        })
}

fn normalize_managed_string(value: &mut String) {
    *value = ecmascript_trim(value).to_string();
}

fn normalize_managed_option(value: &mut Option<String>) {
    if let Some(value) = value {
        normalize_managed_string(value);
    }
}

fn normalize_managed_values(values: &mut [String]) {
    for value in values {
        normalize_managed_string(value);
    }
}

fn unique_normalized_values(values: &[String]) -> bool {
    let mut normalized_values = BTreeSet::new();
    values
        .iter()
        .all(|value| normalized_values.insert(ecmascript_trim(value).to_lowercase()))
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FleetManagedSettingsSyncReport {
    Applied {
        manager_id: String,
        profile_id: Option<String>,
        revision: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        layers: Option<Vec<FleetManagedSettingsLayerIdentity>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        warnings: Option<Vec<String>>,
    },
    Failed {
        manager_id: String,
        profile_id: Option<String>,
        revision: Option<u64>,
        error: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        layers: Option<Vec<FleetManagedSettingsLayerIdentity>>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ManagerMessage {
    Request {
        request_id: String,
        request: HostRequest,
    },
    Disconnect {
        reason: String,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum HostMessage {
    Hello {
        instance_id: String,
        protocol_version: u32,
        product_version: String,
        capabilities: Vec<String>,
    },
    Heartbeat {
        sent_at: u64,
    },
    Response {
        request_id: String,
        response: HostResponse,
    },
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum RawHostMessage {
    Hello {
        instance_id: String,
        protocol_version: u32,
        product_version: String,
        capabilities: Vec<String>,
    },
    Heartbeat {
        sent_at: u64,
    },
    Response {
        request_id: String,
        response: HostResponse,
    },
}

impl From<RawHostMessage> for HostMessage {
    fn from(raw: RawHostMessage) -> Self {
        match raw {
            RawHostMessage::Hello {
                instance_id,
                protocol_version,
                product_version,
                capabilities,
            } => Self::Hello {
                instance_id,
                protocol_version,
                product_version,
                capabilities,
            },
            RawHostMessage::Heartbeat { sent_at } => Self::Heartbeat { sent_at },
            RawHostMessage::Response {
                request_id,
                response,
            } => Self::Response {
                request_id,
                response,
            },
        }
    }
}

pub fn serialize_host_message(message: &HostMessage) -> Result<String, GatewayPayloadBudgetError> {
    let payload =
        serde_json::to_string(message).map_err(GatewayPayloadBudgetError::Serialization)?;
    if payload.len() > MAX_GATEWAY_MESSAGE_BYTES {
        return Err(GatewayPayloadBudgetError::Exceeded);
    }
    Ok(payload)
}

pub fn deserialize_host_message(
    payload: impl AsRef<[u8]>,
) -> Result<HostMessage, GatewayPayloadBudgetError> {
    let payload = payload.as_ref();
    if payload.len() > MAX_GATEWAY_MESSAGE_BYTES {
        return Err(GatewayPayloadBudgetError::Exceeded);
    }
    serde_json::from_slice::<RawHostMessage>(payload)
        .map(HostMessage::from)
        .map_err(GatewayPayloadBudgetError::Deserialization)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum HostRequest {
    Speech {
        #[serde(deserialize_with = "speech::deserialize_speech_request")]
        request: Value,
    },
    DeviceSettings {
        #[serde(deserialize_with = "device_settings::deserialize_device_settings_request")]
        request: Value,
    },
    Workspace {
        #[serde(deserialize_with = "workspace::deserialize_workspace_request")]
        request: Value,
    },
    Instructions {
        #[serde(deserialize_with = "instructions::deserialize_instruction_request")]
        request: Value,
    },
    Scheduler {
        #[serde(deserialize_with = "scheduler::deserialize_scheduler_request")]
        request: Value,
    },
    Ralph {
        #[serde(deserialize_with = "ralph::deserialize_ralph_request")]
        request: Value,
    },
    Media {
        #[serde(deserialize_with = "media::deserialize_media_request")]
        request: Value,
    },
    GetProductSnapshot,
    ExecuteProductCommand {
        command: ProductCommand,
    },
    GetWorkspaceRuns {
        workspace: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        include_logs: Option<bool>,
    },
    ExecuteWorkspaceRun {
        workspace: String,
        command: Value,
    },
    ValidatePreviewTarget {
        target: Value,
    },
    OpenPreviewTunnel {
        target: Value,
        tunnel_id: String,
        token: String,
    },
    InstallUpdate,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum HostResponse {
    Speech {
        #[serde(deserialize_with = "media::deserialize_media_response")]
        response: Value,
    },
    DeviceSettings {
        #[serde(deserialize_with = "media::deserialize_media_response")]
        response: Value,
    },
    Workspace {
        #[serde(deserialize_with = "media::deserialize_media_response")]
        response: Value,
    },
    Instructions {
        #[serde(deserialize_with = "media::deserialize_media_response")]
        response: Value,
    },
    Scheduler {
        #[serde(deserialize_with = "media::deserialize_media_response")]
        response: Value,
    },
    Ralph {
        #[serde(deserialize_with = "media::deserialize_media_response")]
        response: Value,
    },
    Media {
        #[serde(deserialize_with = "media::deserialize_media_response")]
        response: Value,
    },
    WorkspaceRuns {
        snapshot: Value,
    },
    PreviewTunnelReady,
    PreviewTargetReady,
    ProductSnapshot {
        #[serde(
            deserialize_with = "snapshot::deserialize_product_snapshot",
            serialize_with = "snapshot::serialize_product_snapshot"
        )]
        snapshot: Value,
    },
    CommandAccepted {
        receipt: CommandReceipt,
    },
    AppUpdate {
        status: AppUpdateStatus,
        version: String,
    },
    Error {
        code: HostErrorCode,
        message: String,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AppUpdateStatus {
    Current,
    Installing,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommandReceipt {
    pub command_id: String,
    pub duplicate: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HostErrorCode {
    InvalidRequest,
    Conflict,
    Unavailable,
    Internal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComposerHistorySelection {
    pub index: u32,
    pub prompt: String,
    pub attachment_ids: Vec<String>,
    pub previous_draft: String,
    pub previous_attachment_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductCommand {
    pub kind: ProductCommandKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history: Option<ComposerHistorySelection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub special_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pose_scene: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shallow: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initialize_git: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal_objective: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub iteration_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub iteration_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub running_action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<i8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_index: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variable_values: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paths: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_pack: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_enhancement_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interview_enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destination_workspace: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attachment_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_pack_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flow_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parameters: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_transitions: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isolated: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aspect_ratio: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_format: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transparent_background: Option<bool>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ProductCommandKind {
    CreateProject,
    CloneProject,
    ImportProject,
    CancelProjectOperation,
    RetryProjectOperation,
    ForgetProject,
    Cancel,
    Retry,
    Continue,
    SubmitMessage,
    EditMessage,
    ReplayMessage,
    CreateSession,
    OpenQuickChat,
    ActivateSession,
    ArchiveSession,
    PinSession,
    DuplicateSession,
    BranchSession,
    DeleteSession,
    RenameSession,
    TagSession,
    ClearSessionHistory,
    ResetSessionTime,
    MoveSessionToTop,
    PauseQueue,
    ResumeQueue,
    ClearSessionMode,
    ClearSessionReasoning,
    UpdateDraft,
    RestorePromptHistory,
    UpdateQueuedMessage,
    MoveQueuedMessage,
    ReorderQueuedMessage,
    RemoveQueuedMessage,
    RetryQueuedMessage,
    RemoveQueuedAttachment,
    ClearQueuedAttachments,
    SetRunningMessageAction,
    AddContextAttachments,
    SetSessionModel,
    RefreshProviderModels,
    SetSessionMode,
    SetAdaptiveController,
    SetParallelAgentMode,
    SetGoalMode,
    SetSessionReasoning,
    SetSessionContextWindow,
    SetSessionWorkspace,
    SetSessionGitBranch,
    AddWorkspace,
    RemoveWorkspace,
    RelinkWorkspace,
    ClearSessionWorkspace,
    ClearSessionGitBranch,
    SetPromptEnhancementMode,
    SetInterview,
    CancelPromptEnhancement,
    SetSessionMemory,
    ForgetSessionMemory,
    SetWorkspaceMemory,
    SetGlobalMemory,
    SetUiControl,
    RemoveAttachment,
    ClearAttachments,
    ApplyContextPack,
    SaveContextPack,
    ImportContextPacks,
    DeleteContextPack,
    SaveMessageContextPack,
    SpeakMessage,
    ShareMessage,
    StopSpeaking,
    SetAutoSpeak,
    SetSpeechInputRecording,
    RalphRun,
    RalphResumeRun,
    GenerateMedia,
    CancelMediaRun,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawProductCommand {
    #[serde(default)]
    history: Option<ComposerHistorySelection>,
    #[serde(default)]
    special_kind: Option<String>,
    #[serde(default)]
    pose_scene: Option<Value>,
    kind: ProductCommandKind,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    repository: Option<String>,
    #[serde(default)]
    branch: Option<String>,
    #[serde(default)]
    shallow: Option<bool>,
    #[serde(default)]
    initialize_git: Option<bool>,
    #[serde(default)]
    project_id: Option<String>,
    #[serde(default)]
    command_id: Option<String>,
    #[serde(default)]
    task_id: Option<String>,
    #[serde(default)]
    session_id: Option<String>,
    #[serde(default)]
    prompt: Option<String>,
    #[serde(default)]
    goal_objective: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_integer")]
    iteration_count: Option<u32>,
    #[serde(default)]
    iteration_mode: Option<String>,
    #[serde(default)]
    running_action: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_integer")]
    direction: Option<i8>,
    #[serde(default, deserialize_with = "deserialize_optional_integer")]
    target_index: Option<u32>,
    #[serde(default)]
    variable_values: Option<BTreeMap<String, String>>,
    #[serde(default)]
    paths: Option<Vec<String>>,
    #[serde(default)]
    context_pack: Option<Value>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    tags: Option<Vec<String>>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    model_id: Option<String>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    reasoning: Option<String>,
    #[serde(default)]
    prompt_enhancement_mode: Option<String>,
    #[serde(default)]
    interview_enabled: Option<bool>,
    #[serde(default)]
    workspace: Option<String>,
    #[serde(default)]
    destination_workspace: Option<String>,
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    memory_id: Option<String>,
    #[serde(default)]
    attachment_id: Option<String>,
    #[serde(default)]
    context_pack_id: Option<String>,
    #[serde(default)]
    message_id: Option<String>,
    #[serde(default)]
    target_session_id: Option<String>,
    #[serde(default)]
    run_id: Option<String>,
    #[serde(default)]
    flow_id: Option<String>,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    parameters: Option<BTreeMap<String, String>>,
    #[serde(default)]
    max_transitions: Option<u32>,
    #[serde(default)]
    isolated: Option<bool>,
    #[serde(default)]
    target: Option<String>,
    #[serde(default)]
    aspect_ratio: Option<String>,
    #[serde(default)]
    output_count: Option<u32>,
    #[serde(default)]
    output_format: Option<String>,
    #[serde(default)]
    transparent_background: Option<bool>,
}

fn deserialize_optional_integer<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    let number = f64::deserialize(deserializer)?;
    if number.fract() != 0.0 || number.abs() > 9_007_199_254_740_991.0 {
        return Err(D::Error::custom("Expected a safe integer."));
    }
    serde_json::from_value(Value::from(number as i64))
        .map(Some)
        .map_err(D::Error::custom)
}

impl<'de> Deserialize<'de> for ProductCommand {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let payload = Value::deserialize(deserializer)?;
        let field_names = payload
            .as_object()
            .ok_or_else(|| D::Error::custom("Product command must be an object."))?
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        if let Some(field) = field_names
            .iter()
            .find(|field| payload.get(field.as_str()).is_some_and(Value::is_null))
        {
            return Err(D::Error::custom(format!("{field} must not be null.")));
        }
        let raw = RawProductCommand::deserialize(payload).map_err(D::Error::custom)?;
        let mut command = Self {
            kind: raw.kind,
            history: raw.history,
            special_kind: raw.special_kind,
            pose_scene: raw.pose_scene,
            name: raw.name,
            repository: raw.repository,
            branch: raw.branch,
            shallow: raw.shallow,
            initialize_git: raw.initialize_git,
            project_id: raw.project_id,
            command_id: raw.command_id,
            task_id: raw.task_id,
            session_id: raw.session_id,
            prompt: raw.prompt,
            goal_objective: raw.goal_objective,
            iteration_count: raw.iteration_count,
            iteration_mode: raw.iteration_mode,
            running_action: raw.running_action,
            direction: raw.direction,
            target_index: raw.target_index,
            variable_values: raw.variable_values,
            paths: raw.paths,
            context_pack: raw.context_pack,
            title: raw.title,
            tags: raw.tags,
            provider: raw.provider,
            model: raw.model,
            model_id: raw.model_id,
            mode: raw.mode,
            reasoning: raw.reasoning,
            prompt_enhancement_mode: raw.prompt_enhancement_mode,
            interview_enabled: raw.interview_enabled,
            workspace: raw.workspace,
            destination_workspace: raw.destination_workspace,
            enabled: raw.enabled,
            memory_id: raw.memory_id,
            attachment_id: raw.attachment_id,
            context_pack_id: raw.context_pack_id,
            message_id: raw.message_id,
            target_session_id: raw.target_session_id,
            run_id: raw.run_id,
            flow_id: raw.flow_id,
            scope: raw.scope,
            parameters: raw.parameters,
            max_transitions: raw.max_transitions,
            isolated: raw.isolated,
            target: raw.target,
            aspect_ratio: raw.aspect_ratio,
            output_count: raw.output_count,
            output_format: raw.output_format,
            transparent_background: raw.transparent_background,
        };
        command
            .validate_allowed_fields(&field_names)
            .map_err(D::Error::custom)?;
        command.validate().map_err(D::Error::custom)?;
        command.normalize();
        Ok(command)
    }
}

impl ProductCommand {
    fn validate_allowed_fields(&self, field_names: &[String]) -> Result<(), String> {
        let extraneous_fields = field_names
            .iter()
            .filter(|field| !self.kind.allowed_fields().contains(&field.as_str()))
            .map(String::as_str)
            .collect::<Vec<_>>();

        if extraneous_fields.is_empty() {
            Ok(())
        } else {
            Err(format!(
                "{} command does not allow {}.",
                self.kind.as_str(),
                extraneous_fields.join(", ")
            ))
        }
    }

    fn normalize(&mut self) {
        for value in [
            &mut self.name,
            &mut self.repository,
            &mut self.branch,
            &mut self.project_id,
            &mut self.command_id,
            &mut self.task_id,
            &mut self.session_id,
            &mut self.goal_objective,
            &mut self.title,
            &mut self.provider,
            &mut self.model,
            &mut self.model_id,
            &mut self.workspace,
            &mut self.destination_workspace,
            &mut self.memory_id,
            &mut self.attachment_id,
            &mut self.context_pack_id,
            &mut self.message_id,
            &mut self.target_session_id,
            &mut self.run_id,
            &mut self.flow_id,
        ] {
            normalize_trimmed_option(value);
        }

        if matches!(
            self.kind,
            ProductCommandKind::SubmitMessage | ProductCommandKind::GenerateMedia
        ) {
            normalize_trimmed_option(&mut self.prompt);
        }

        if let Some(tags) = &mut self.tags {
            for tag in tags {
                *tag = ecmascript_trim(tag).to_string();
            }
        }

        if let Some(history) = &mut self.history {
            for id in history
                .attachment_ids
                .iter_mut()
                .chain(history.previous_attachment_ids.iter_mut())
            {
                *id = ecmascript_trim(id).to_owned();
            }
        }

        if let Some(parameters) = self.parameters.take() {
            self.parameters = Some(
                parameters
                    .into_iter()
                    .map(|(name, value)| (ecmascript_trim(&name).to_string(), value))
                    .collect(),
            );
        }
    }

    fn validate(&self) -> Result<(), String> {
        let mut required = Vec::new();

        match self.kind {
            ProductCommandKind::CreateProject => required.extend([
                ("name", self.name.is_some()),
                ("initializeGit", self.initialize_git.is_some()),
            ]),
            ProductCommandKind::CloneProject => required.extend([
                ("name", self.name.is_some()),
                ("repository", self.repository.is_some()),
                ("shallow", self.shallow.is_some()),
            ]),
            ProductCommandKind::ImportProject => required.push(("name", self.name.is_some())),
            ProductCommandKind::CancelProjectOperation
            | ProductCommandKind::RetryProjectOperation
            | ProductCommandKind::ForgetProject => {
                required.push(("projectId", self.project_id.is_some()))
            }
            ProductCommandKind::Cancel
            | ProductCommandKind::Retry
            | ProductCommandKind::Continue
            | ProductCommandKind::CancelPromptEnhancement => {
                required.push(("taskId", self.task_id.is_some()))
            }
            ProductCommandKind::SubmitMessage => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("prompt", self.prompt.is_some()),
                (
                    "promptEnhancementMode",
                    self.prompt_enhancement_mode.is_some(),
                ),
                ("interviewEnabled", self.interview_enabled.is_some()),
            ]),
            ProductCommandKind::CreateSession
            | ProductCommandKind::OpenQuickChat
            | ProductCommandKind::StopSpeaking => {}
            ProductCommandKind::SetAutoSpeak => required.push(("enabled", self.enabled.is_some())),
            ProductCommandKind::ActivateSession
            | ProductCommandKind::ArchiveSession
            | ProductCommandKind::PinSession
            | ProductCommandKind::DuplicateSession
            | ProductCommandKind::BranchSession
            | ProductCommandKind::DeleteSession
            | ProductCommandKind::ClearSessionHistory
            | ProductCommandKind::ResetSessionTime
            | ProductCommandKind::MoveSessionToTop
            | ProductCommandKind::PauseQueue
            | ProductCommandKind::ResumeQueue
            | ProductCommandKind::ClearSessionMode
            | ProductCommandKind::ClearSessionReasoning
            | ProductCommandKind::ClearAttachments
            | ProductCommandKind::ClearSessionWorkspace
            | ProductCommandKind::ClearSessionGitBranch => {
                required.push(("sessionId", self.session_id.is_some()))
            }
            ProductCommandKind::RenameSession => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("title", self.title.is_some()),
            ]),
            ProductCommandKind::TagSession => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("tags", self.tags.is_some()),
            ]),
            ProductCommandKind::EditMessage => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("messageId", self.message_id.is_some()),
                ("prompt", self.prompt.is_some()),
            ]),
            ProductCommandKind::ReplayMessage => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("messageId", self.message_id.is_some()),
            ]),
            ProductCommandKind::UpdateDraft => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("prompt", self.prompt.is_some()),
            ]),
            ProductCommandKind::RestorePromptHistory => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("prompt", self.prompt.is_some()),
                ("history", self.history.is_some()),
            ]),
            ProductCommandKind::UpdateQueuedMessage
            | ProductCommandKind::MoveQueuedMessage
            | ProductCommandKind::ReorderQueuedMessage
            | ProductCommandKind::RemoveQueuedMessage
            | ProductCommandKind::RetryQueuedMessage
            | ProductCommandKind::RemoveQueuedAttachment
            | ProductCommandKind::ClearQueuedAttachments => {
                required.extend([
                    ("sessionId", self.session_id.is_some()),
                    ("messageId", self.message_id.is_some()),
                ]);
                match self.kind {
                    ProductCommandKind::UpdateQueuedMessage => {
                        required.push(("prompt", self.prompt.is_some()));
                    }
                    ProductCommandKind::MoveQueuedMessage => {
                        required.push(("direction", self.direction.is_some()));
                    }
                    ProductCommandKind::ReorderQueuedMessage => {
                        required.push(("targetIndex", self.target_index.is_some()));
                    }
                    ProductCommandKind::RemoveQueuedAttachment => {
                        required.push(("attachmentId", self.attachment_id.is_some()));
                    }
                    _ => {}
                }
            }
            ProductCommandKind::AddContextAttachments => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("paths", self.paths.is_some()),
            ]),
            ProductCommandKind::SetRunningMessageAction => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("runningAction", self.running_action.is_some()),
            ]),
            ProductCommandKind::SetSessionModel => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("provider", self.provider.is_some()),
                ("model", self.model.is_some()),
            ]),
            ProductCommandKind::RefreshProviderModels => required.push(("provider", self.provider.is_some())),
            ProductCommandKind::SetSessionMode
            | ProductCommandKind::SetAdaptiveController
            | ProductCommandKind::SetParallelAgentMode
            | ProductCommandKind::SetGoalMode => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("mode", self.mode.is_some()),
            ]),
            ProductCommandKind::SetSessionReasoning => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("reasoning", self.reasoning.is_some()),
            ]),
            ProductCommandKind::SetSessionContextWindow => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("mode", self.mode.is_some()),
            ]),
            ProductCommandKind::SetSessionWorkspace => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("workspace", self.workspace.is_some()),
            ]),
            ProductCommandKind::SetSessionGitBranch => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("branch", self.branch.is_some()),
            ]),
            ProductCommandKind::AddWorkspace | ProductCommandKind::RemoveWorkspace => {
                required.push(("workspace", self.workspace.is_some()))
            }
            ProductCommandKind::RelinkWorkspace => required.extend([
                ("workspace", self.workspace.is_some()),
                ("destinationWorkspace", self.destination_workspace.is_some()),
            ]),
            ProductCommandKind::SetPromptEnhancementMode => required.extend([
                ("sessionId", self.session_id.is_some()),
                (
                    "promptEnhancementMode",
                    self.prompt_enhancement_mode.is_some(),
                ),
            ]),
            ProductCommandKind::SetSpeechInputRecording
            | ProductCommandKind::SetInterview
            | ProductCommandKind::SetSessionMemory
            | ProductCommandKind::SetWorkspaceMemory
            | ProductCommandKind::SetGlobalMemory
            | ProductCommandKind::SetUiControl => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("enabled", self.enabled.is_some()),
            ]),
            ProductCommandKind::ForgetSessionMemory => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("memoryId", self.memory_id.is_some()),
            ]),
            ProductCommandKind::RemoveAttachment => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("attachmentId", self.attachment_id.is_some()),
            ]),
            ProductCommandKind::SaveContextPack => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("contextPack", self.context_pack.is_some()),
            ]),
            ProductCommandKind::ImportContextPacks => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("paths", self.paths.is_some()),
                ("scope", self.scope.is_some()),
            ]),
            ProductCommandKind::ApplyContextPack => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("contextPackId", self.context_pack_id.is_some()),
            ]),
            ProductCommandKind::DeleteContextPack => {
                required.push(("contextPackId", self.context_pack_id.is_some()));
            }
            ProductCommandKind::SaveMessageContextPack | ProductCommandKind::SpeakMessage => {
                required.extend([
                    ("sessionId", self.session_id.is_some()),
                    ("messageId", self.message_id.is_some()),
                ])
            }
            ProductCommandKind::ShareMessage => required.extend([
                ("sessionId", self.session_id.is_some()),
                ("messageId", self.message_id.is_some()),
                ("targetSessionId", self.target_session_id.is_some()),
            ]),
            ProductCommandKind::RalphRun => required.extend([
                ("workspace", self.workspace.is_some()),
                ("scope", self.scope.is_some()),
                ("provider", self.provider.is_some()),
                ("model", self.model.is_some()),
                ("reasoning", self.reasoning.is_some()),
                ("flowId", self.flow_id.is_some()),
                ("parameters", self.parameters.is_some()),
            ]),
            ProductCommandKind::RalphResumeRun => required.extend([
                ("workspace", self.workspace.is_some()),
                ("scope", self.scope.is_some()),
                ("provider", self.provider.is_some()),
                ("model", self.model.is_some()),
                ("reasoning", self.reasoning.is_some()),
                ("runId", self.run_id.is_some()),
            ]),
            ProductCommandKind::GenerateMedia => required.extend([
                ("prompt", self.prompt.is_some()),
                ("target", self.target.is_some()),
                ("modelId", self.model_id.is_some()),
                ("aspectRatio", self.aspect_ratio.is_some()),
                ("outputCount", self.output_count.is_some()),
                ("outputFormat", self.output_format.is_some()),
                (
                    "transparentBackground",
                    self.transparent_background.is_some(),
                ),
            ]),
            ProductCommandKind::CancelMediaRun => required.push(("runId", self.run_id.is_some())),
        }

        let missing_fields = required
            .into_iter()
            .filter_map(|(field, present)| (!present).then_some(field))
            .collect::<Vec<_>>();
        if !missing_fields.is_empty() {
            return Err(format!(
                "{} command requires {}.",
                self.kind.as_str(),
                missing_fields.join(", ")
            ));
        }

        self.validate_values()
    }

    fn validate_values(&self) -> Result<(), String> {
        let valid = match self.kind {
            ProductCommandKind::AddWorkspace | ProductCommandKind::RemoveWorkspace => {
                valid_workspace(self.workspace.as_deref().unwrap())
            }
            ProductCommandKind::RelinkWorkspace => {
                valid_workspace(self.workspace.as_deref().unwrap())
                    && valid_workspace(self.destination_workspace.as_deref().unwrap())
            }
            ProductCommandKind::CreateProject | ProductCommandKind::ImportProject => {
                valid_project_name(self.name.as_deref())
            }
            ProductCommandKind::CloneProject => {
                valid_project_name(self.name.as_deref())
                    && valid_trimmed_text(self.repository.as_deref(), 2048)
                    && self
                        .branch
                        .as_deref()
                        .is_none_or(|branch| valid_trimmed_text(Some(branch), 240))
            }
            ProductCommandKind::CancelProjectOperation
            | ProductCommandKind::RetryProjectOperation
            | ProductCommandKind::ForgetProject => valid_identifier(self.project_id.as_deref()),
            ProductCommandKind::Cancel
            | ProductCommandKind::Retry
            | ProductCommandKind::Continue
            | ProductCommandKind::CancelPromptEnhancement => {
                valid_identifier(self.task_id.as_deref())
            }
            ProductCommandKind::SubmitMessage => {
                valid_identifier(self.session_id.as_deref())
                    && valid_trimmed_text(self.prompt.as_deref(), MAX_COMPOSER_TEXT_CHARACTERS)
                    && self
                        .goal_objective
                        .as_deref()
                        .is_none_or(|objective| valid_trimmed_text(Some(objective), 4_000))
                    && valid_prompt_enhancement_mode(self.prompt_enhancement_mode.as_deref())
                    && self
                        .iteration_count
                        .is_none_or(|count| (1..=20).contains(&count))
                    && self
                        .iteration_mode
                        .as_deref()
                        .is_none_or(valid_iteration_mode)
                    && self
                        .running_action
                        .as_deref()
                        .is_none_or(valid_running_action)
            }
            ProductCommandKind::CreateSession => {
                self.workspace.as_deref().is_none_or(valid_workspace)
                    && self
                        .special_kind
                        .as_deref()
                        .is_none_or(|kind| kind == "pose")
                    && self.pose_scene.as_ref().is_none_or(valid_pose_scene)
            }
            ProductCommandKind::ActivateSession
            | ProductCommandKind::ArchiveSession
            | ProductCommandKind::PinSession
            | ProductCommandKind::DuplicateSession
            | ProductCommandKind::BranchSession
            | ProductCommandKind::DeleteSession
            | ProductCommandKind::ClearSessionHistory
            | ProductCommandKind::ResetSessionTime
            | ProductCommandKind::MoveSessionToTop
            | ProductCommandKind::PauseQueue
            | ProductCommandKind::ResumeQueue
            | ProductCommandKind::ClearSessionMode
            | ProductCommandKind::ClearSessionReasoning
            | ProductCommandKind::ClearAttachments
            | ProductCommandKind::ClearSessionWorkspace
            | ProductCommandKind::ClearSessionGitBranch => {
                valid_identifier(self.session_id.as_deref())
            }
            ProductCommandKind::RenameSession => {
                valid_identifier(self.session_id.as_deref())
                    && valid_short_text(self.title.as_deref())
            }
            ProductCommandKind::TagSession => {
                valid_identifier(self.session_id.as_deref()) && valid_tags(self.tags.as_deref())
            }
            ProductCommandKind::EditMessage => {
                valid_identifier(self.session_id.as_deref())
                    && valid_identifier(self.message_id.as_deref())
                    && valid_trimmed_text(self.prompt.as_deref(), MAX_COMPOSER_TEXT_CHARACTERS)
            }
            ProductCommandKind::ReplayMessage => {
                valid_identifier(self.session_id.as_deref())
                    && valid_identifier(self.message_id.as_deref())
            }
            ProductCommandKind::UpdateDraft => {
                valid_identifier(self.session_id.as_deref())
                    && valid_text(self.prompt.as_deref(), MAX_COMPOSER_TEXT_CHARACTERS)
            }
            ProductCommandKind::RestorePromptHistory => {
                valid_identifier(self.session_id.as_deref())
                    && valid_text(self.prompt.as_deref(), MAX_COMPOSER_TEXT_CHARACTERS)
                    && self.history.as_ref().is_some_and(|history| {
                        history.index <= 10_000
                            && valid_text(Some(&history.prompt), MAX_COMPOSER_TEXT_CHARACTERS)
                            && valid_text(
                                Some(&history.previous_draft),
                                MAX_COMPOSER_TEXT_CHARACTERS,
                            )
                            && history.attachment_ids.len() <= 64
                            && history.previous_attachment_ids.len() <= 64
                            && history
                                .attachment_ids
                                .iter()
                                .chain(history.previous_attachment_ids.iter())
                                .all(|id| valid_identifier(Some(id)))
                    })
            }
            ProductCommandKind::UpdateQueuedMessage
            | ProductCommandKind::MoveQueuedMessage
            | ProductCommandKind::ReorderQueuedMessage
            | ProductCommandKind::RemoveQueuedMessage
            | ProductCommandKind::RetryQueuedMessage
            | ProductCommandKind::RemoveQueuedAttachment
            | ProductCommandKind::ClearQueuedAttachments => {
                valid_identifier(self.session_id.as_deref())
                    && valid_identifier(self.message_id.as_deref())
                    && match self.kind {
                        ProductCommandKind::UpdateQueuedMessage => {
                            valid_text(self.prompt.as_deref(), MAX_COMPOSER_TEXT_CHARACTERS)
                        }
                        ProductCommandKind::MoveQueuedMessage => {
                            matches!(self.direction, Some(-1 | 1))
                        }
                        ProductCommandKind::ReorderQueuedMessage => {
                            self.target_index.is_some_and(|index| index <= 511)
                        }
                        ProductCommandKind::RemoveQueuedAttachment => {
                            valid_identifier(self.attachment_id.as_deref())
                        }
                        _ => true,
                    }
            }
            ProductCommandKind::AddContextAttachments => {
                valid_identifier(self.session_id.as_deref())
                    && self
                        .message_id
                        .as_deref()
                        .is_none_or(|value| valid_identifier(Some(value)))
                    && self.paths.as_ref().is_some_and(|paths| {
                        !paths.is_empty()
                            && paths.len() <= 64
                            && paths.iter().all(|path| {
                                !path.is_empty()
                                    && path.encode_utf16().count() <= 2048
                                    && !path.contains('\0')
                            })
                    })
            }
            ProductCommandKind::SetRunningMessageAction => {
                valid_identifier(self.session_id.as_deref())
                    && self
                        .running_action
                        .as_deref()
                        .is_some_and(valid_running_action)
            }
            ProductCommandKind::SetSessionModel => {
                valid_identifier(self.session_id.as_deref())
                    && valid_short_text(self.provider.as_deref())
                    && valid_short_text(self.model.as_deref())
            }
            ProductCommandKind::RefreshProviderModels => valid_short_text(self.provider.as_deref()),
            ProductCommandKind::SetSessionMode => {
                valid_identifier(self.session_id.as_deref()) && valid_mode(self.mode.as_deref())
            }
            ProductCommandKind::SetAdaptiveController => {
                valid_identifier(self.session_id.as_deref())
                    && matches!(
                        self.mode.as_deref(),
                        Some("default" | "enabled" | "disabled")
                    )
            }
            ProductCommandKind::SetParallelAgentMode => {
                valid_identifier(self.session_id.as_deref())
                    && valid_parallel_agent_mode(self.mode.as_deref())
            }
            ProductCommandKind::SetGoalMode => {
                valid_identifier(self.session_id.as_deref())
                    && matches!(self.mode.as_deref(), Some("machdoch" | "native"))
            }
            ProductCommandKind::SetSessionReasoning => {
                valid_identifier(self.session_id.as_deref())
                    && valid_reasoning(self.reasoning.as_deref())
            }
            ProductCommandKind::SetSessionContextWindow => {
                valid_identifier(self.session_id.as_deref())
                    && matches!(self.mode.as_deref(), Some("inherit" | "lowest" | "default" | "highest"))
            }
            ProductCommandKind::SetSessionWorkspace => {
                valid_identifier(self.session_id.as_deref())
                    && valid_workspace(self.workspace.as_deref().unwrap())
            }
            ProductCommandKind::SetSessionGitBranch => {
                valid_identifier(self.session_id.as_deref())
                    && self.branch.as_deref().is_some_and(|branch| {
                        let branch = ecmascript_trim(branch);
                        !branch.is_empty()
                            && branch.encode_utf16().count() <= 240
                            && !branch.chars().any(char::is_control)
                    })
            }
            ProductCommandKind::SetPromptEnhancementMode => {
                valid_identifier(self.session_id.as_deref())
                    && valid_prompt_enhancement_mode(self.prompt_enhancement_mode.as_deref())
            }
            ProductCommandKind::SetSpeechInputRecording
            | ProductCommandKind::SetInterview
            | ProductCommandKind::SetSessionMemory
            | ProductCommandKind::SetWorkspaceMemory
            | ProductCommandKind::SetGlobalMemory
            | ProductCommandKind::SetUiControl => valid_identifier(self.session_id.as_deref()),
            ProductCommandKind::ForgetSessionMemory => {
                valid_identifier(self.session_id.as_deref())
                    && valid_identifier(self.memory_id.as_deref())
            }
            ProductCommandKind::RemoveAttachment => {
                valid_identifier(self.session_id.as_deref())
                    && valid_identifier(self.attachment_id.as_deref())
            }
            ProductCommandKind::SaveContextPack => {
                valid_identifier(self.session_id.as_deref())
                    && self
                        .context_pack
                        .as_ref()
                        .is_some_and(context_packs::valid_definition)
            }
            ProductCommandKind::ImportContextPacks => {
                valid_identifier(self.session_id.as_deref())
                    && matches!(self.scope.as_deref(), Some("workspace" | "global"))
                    && self.paths.as_ref().is_some_and(|paths| {
                        paths.len() == 1
                            && paths.iter().all(|path| {
                                !path.is_empty()
                                    && path.encode_utf16().count() <= 2048
                                    && !path.contains('\0')
                            })
                    })
            }
            ProductCommandKind::ApplyContextPack => {
                valid_identifier(self.session_id.as_deref())
                    && valid_identifier(self.context_pack_id.as_deref())
                    && self.variable_values.as_ref().is_none_or(|values| {
                        values.len() <= 64
                            && values.iter().all(|(key, value)| {
                                valid_text(Some(key), 240) && valid_text(Some(value), 12_000)
                            })
                    })
            }
            ProductCommandKind::DeleteContextPack => {
                valid_identifier(self.context_pack_id.as_deref())
            }
            ProductCommandKind::SaveMessageContextPack | ProductCommandKind::SpeakMessage => {
                valid_identifier(self.session_id.as_deref())
                    && valid_identifier(self.message_id.as_deref())
            }
            ProductCommandKind::ShareMessage => {
                valid_identifier(self.session_id.as_deref())
                    && valid_identifier(self.message_id.as_deref())
                    && valid_identifier(self.target_session_id.as_deref())
                    && self.session_id != self.target_session_id
            }
            ProductCommandKind::OpenQuickChat
            | ProductCommandKind::StopSpeaking
            | ProductCommandKind::SetAutoSpeak => true,
            ProductCommandKind::RalphRun => {
                self.valid_ralph_runtime()
                    && valid_identifier(self.flow_id.as_deref())
                    && valid_ralph_parameters(self.parameters.as_ref().unwrap())
            }
            ProductCommandKind::RalphResumeRun => {
                self.valid_ralph_runtime() && valid_identifier(self.run_id.as_deref())
            }
            ProductCommandKind::GenerateMedia => {
                valid_command_text(self.prompt.as_deref())
                    && valid_identifier(self.model_id.as_deref())
                    && matches!(
                        self.aspect_ratio.as_deref(),
                        Some("1:1" | "4:5" | "16:9" | "9:16")
                    )
                    && self
                        .output_count
                        .is_some_and(|count| (1..=8).contains(&count))
                    && valid_media_output_format(
                        self.target.as_deref(),
                        self.output_format.as_deref(),
                    )
            }
            ProductCommandKind::CancelMediaRun => valid_identifier(self.run_id.as_deref()),
        };

        if valid && self.command_id.as_deref().is_none_or(valid_command_id) {
            Ok(())
        } else {
            Err(format!(
                "{} command contains invalid field values.",
                self.kind.as_str()
            ))
        }
    }

    fn valid_ralph_runtime(&self) -> bool {
        valid_workspace(self.workspace.as_deref().unwrap())
            && matches!(self.scope.as_deref(), Some("workspace" | "user"))
            && valid_short_text(self.provider.as_deref())
            && valid_short_text(self.model.as_deref())
            && valid_reasoning(self.reasoning.as_deref())
            && self
                .max_transitions
                .is_none_or(|value| (1..=1_000_000).contains(&value))
    }
}

fn valid_text(value: Option<&str>, maximum_length: usize) -> bool {
    value.is_some_and(|value| value.encode_utf16().count() <= maximum_length)
}

fn normalize_trimmed_option(value: &mut Option<String>) {
    if let Some(value) = value {
        *value = ecmascript_trim(value).to_string();
    }
}

fn ecmascript_trim(value: &str) -> &str {
    value.trim_matches(is_ecmascript_whitespace)
}

fn is_ecmascript_whitespace(character: char) -> bool {
    matches!(
        character,
        '\u{0009}'
            | '\u{000A}'
            | '\u{000B}'
            | '\u{000C}'
            | '\u{000D}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

fn valid_trimmed_text(value: Option<&str>, maximum_length: usize) -> bool {
    value.is_some_and(|value| {
        let value = ecmascript_trim(value);
        !value.is_empty() && value.encode_utf16().count() <= maximum_length
    })
}

fn valid_command_id(value: &str) -> bool {
    valid_trimmed_text(Some(value), 128)
}

fn valid_identifier(value: Option<&str>) -> bool {
    valid_trimmed_text(value, 240)
}

fn valid_short_text(value: Option<&str>) -> bool {
    valid_trimmed_text(value, 240)
}

fn valid_command_text(value: Option<&str>) -> bool {
    valid_trimmed_text(value, 8_000)
}

fn valid_media_output_format(target: Option<&str>, output_format: Option<&str>) -> bool {
    matches!(
        (target, output_format),
        (Some("image"), Some("png" | "jpeg" | "webp")) | (Some("svg"), Some("svg"))
    )
}

fn valid_project_name(value: Option<&str>) -> bool {
    value.is_some_and(|value| {
        let value = ecmascript_trim(value);
        let stem = value.split('.').next().unwrap_or("").to_ascii_lowercase();
        !value.is_empty()
            && value.len() <= 80
            && value.as_bytes()[0].is_ascii_alphanumeric()
            && value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
            && !value.ends_with('.')
            && !matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
            && !(stem.len() == 4
                && (stem.starts_with("com") || stem.starts_with("lpt"))
                && stem.as_bytes()[3].is_ascii_digit())
    })
}

fn valid_workspace(value: &str) -> bool {
    valid_trimmed_text(Some(value), 12_000)
}

fn valid_pose_scene(scene: &Value) -> bool {
    let Some(scene_fields) = scene.as_object() else {
        return false;
    };
    if scene_fields.len() != 2
        || !matches!(
            scene_fields.get("aspectRatio").and_then(Value::as_str),
            Some("1:1" | "4:5" | "16:9" | "9:16")
        )
    {
        return false;
    }
    let Some(people) = scene_fields.get("people").and_then(Value::as_array) else {
        return false;
    };
    (1..=4).contains(&people.len()) && people.iter().all(valid_pose_person)
}

fn valid_pose_person(person: &Value) -> bool {
    let Some(fields) = person.as_object() else {
        return false;
    };
    if fields.len() != 5 && fields.len() != 6 {
        return false;
    }
    if !matches!(
        fields.get("pose").and_then(Value::as_str),
        Some("standing" | "sitting" | "walking" | "waving" | "arms-up")
    ) || fields.get("mirror").and_then(Value::as_bool).is_none()
        || !valid_pose_coordinate(fields.get("x"), 0.1, 0.9)
        || !valid_pose_coordinate(fields.get("y"), 0.35, 1.0)
        || !valid_pose_coordinate(fields.get("scale"), 0.2, 0.9)
    {
        return false;
    }
    match fields.get("joints") {
        None => fields.len() == 5,
        Some(Value::Array(joints)) => {
            fields.len() == 6 && joints.len() == 18 && joints.iter().all(valid_pose_joint)
        }
        Some(_) => false,
    }
}

fn valid_pose_joint(joint: &Value) -> bool {
    joint.as_object().is_some_and(|fields| {
        fields.len() == 2
            && valid_pose_coordinate(fields.get("x"), 0.0, 1.0)
            && valid_pose_coordinate(fields.get("y"), 0.0, 1.0)
    })
}

fn valid_pose_coordinate(value: Option<&Value>, minimum: f64, maximum: f64) -> bool {
    value
        .and_then(Value::as_f64)
        .is_some_and(|value| (minimum..=maximum).contains(&value))
}

fn valid_tags(value: Option<&[String]>) -> bool {
    value.is_some_and(|tags| {
        tags.len() <= 24 && tags.iter().all(|tag| valid_trimmed_text(Some(tag), 64))
    })
}

fn valid_mode(value: Option<&str>) -> bool {
    matches!(value, Some("ask" | "machdoch"))
}

fn valid_parallel_agent_mode(value: Option<&str>) -> bool {
    matches!(
        value,
        Some("disabled" | "read-only" | "machdoch" | "native")
    )
}

fn valid_reasoning(value: Option<&str>) -> bool {
    matches!(
        value,
        Some(
            "default"
                | "none"
                | "minimal"
                | "low"
                | "medium"
                | "high"
                | "xhigh"
                | "max"
                | "ultra"
                | "aeon"
        )
    )
}

fn valid_iteration_mode(value: &str) -> bool {
    matches!(
        value,
        "repeat-prompt" | "continue" | "repeat-prompt-and-continue"
    )
}

fn valid_running_action(value: &str) -> bool {
    matches!(value, "steer" | "queue" | "stop-and-send")
}

fn valid_prompt_enhancement_mode(value: Option<&str>) -> bool {
    matches!(value, Some("off" | "simple" | "web-search"))
}

fn valid_ralph_parameters(parameters: &BTreeMap<String, String>) -> bool {
    parameters.len() <= 64
        && parameters.iter().all(|(name, value)| {
            valid_trimmed_text(Some(name), 240) && valid_text(Some(value), 8_000)
        })
        && parameters
            .keys()
            .map(|name| ecmascript_trim(name))
            .collect::<BTreeSet<_>>()
            .len()
            == parameters.len()
}

impl ProductCommandKind {
    pub fn is_workspace_command(self) -> bool {
        matches!(
            self,
            Self::CreateProject
                | Self::CloneProject
                | Self::ImportProject
                | Self::CancelProjectOperation
                | Self::RetryProjectOperation
                | Self::ForgetProject
        )
    }

    fn allowed_fields(self) -> &'static [&'static str] {
        match self {
            Self::CreateProject => &["kind", "commandId", "name", "initializeGit"],
            Self::CloneProject => &[
                "kind",
                "commandId",
                "name",
                "repository",
                "branch",
                "shallow",
            ],
            Self::ImportProject => &["kind", "commandId", "name"],
            Self::CancelProjectOperation | Self::RetryProjectOperation | Self::ForgetProject => {
                &["kind", "commandId", "projectId"]
            }
            Self::Cancel | Self::Retry | Self::Continue | Self::CancelPromptEnhancement => {
                &["kind", "commandId", "taskId"]
            }
            Self::SubmitMessage => &[
                "kind",
                "commandId",
                "sessionId",
                "prompt",
                "goalObjective",
                "iterationCount",
                "iterationMode",
                "runningAction",
                "promptEnhancementMode",
                "interviewEnabled",
            ],
            Self::CreateSession => &["kind", "commandId", "workspace", "specialKind", "poseScene"],
            Self::OpenQuickChat => &["kind", "commandId"],
            Self::ActivateSession
            | Self::ArchiveSession
            | Self::PinSession
            | Self::DuplicateSession
            | Self::BranchSession
            | Self::DeleteSession
            | Self::ClearSessionHistory
            | Self::ResetSessionTime
            | Self::MoveSessionToTop
            | Self::PauseQueue
            | Self::ResumeQueue
            | Self::ClearSessionMode
            | Self::ClearSessionReasoning
            | Self::ClearAttachments
            | Self::ClearSessionWorkspace
            | Self::ClearSessionGitBranch => &["kind", "commandId", "sessionId"],
            Self::RenameSession => &["kind", "commandId", "sessionId", "title"],
            Self::TagSession => &["kind", "commandId", "sessionId", "tags"],
            Self::UpdateDraft => &["kind", "commandId", "sessionId", "prompt"],
            Self::RestorePromptHistory => &["kind", "commandId", "sessionId", "prompt", "history"],
            Self::EditMessage => &["kind", "commandId", "sessionId", "messageId", "prompt"],
            Self::ReplayMessage => &["kind", "commandId", "sessionId", "messageId"],
            Self::UpdateQueuedMessage => &["kind", "commandId", "sessionId", "messageId", "prompt"],
            Self::MoveQueuedMessage => {
                &["kind", "commandId", "sessionId", "messageId", "direction"]
            }
            Self::ReorderQueuedMessage => {
                &["kind", "commandId", "sessionId", "messageId", "targetIndex"]
            }
            Self::RemoveQueuedMessage | Self::RetryQueuedMessage | Self::ClearQueuedAttachments => {
                &["kind", "commandId", "sessionId", "messageId"]
            }
            Self::RemoveQueuedAttachment => &[
                "kind",
                "commandId",
                "sessionId",
                "messageId",
                "attachmentId",
            ],
            Self::AddContextAttachments => {
                &["kind", "commandId", "sessionId", "messageId", "paths"]
            }
            Self::SetRunningMessageAction => &["kind", "commandId", "sessionId", "runningAction"],
            Self::SetSessionModel => &["kind", "commandId", "sessionId", "provider", "model"],
            Self::RefreshProviderModels => &["kind", "commandId", "provider"],
            Self::SetSessionMode => &["kind", "commandId", "sessionId", "mode"],
            Self::SetAdaptiveController => &["kind", "commandId", "sessionId", "mode"],
            Self::SetParallelAgentMode => &["kind", "commandId", "sessionId", "mode"],
            Self::SetGoalMode => &["kind", "commandId", "sessionId", "mode"],
            Self::SetSessionReasoning => &["kind", "commandId", "sessionId", "reasoning"],
            Self::SetSessionContextWindow => &["kind", "commandId", "sessionId", "mode"],
            Self::SetSessionWorkspace => &["kind", "commandId", "sessionId", "workspace"],
            Self::SetSessionGitBranch => &["kind", "commandId", "sessionId", "branch"],
            Self::AddWorkspace | Self::RemoveWorkspace => &["kind", "commandId", "workspace"],
            Self::RelinkWorkspace => &["kind", "commandId", "workspace", "destinationWorkspace"],
            Self::SetPromptEnhancementMode => {
                &["kind", "commandId", "sessionId", "promptEnhancementMode"]
            }
            Self::SetSpeechInputRecording
            | Self::SetInterview
            | Self::SetSessionMemory
            | Self::SetWorkspaceMemory
            | Self::SetGlobalMemory
            | Self::SetUiControl => &["kind", "commandId", "sessionId", "enabled"],
            Self::ForgetSessionMemory => &["kind", "commandId", "sessionId", "memoryId"],
            Self::RemoveAttachment => &["kind", "commandId", "sessionId", "attachmentId"],
            Self::SaveContextPack => &["kind", "commandId", "sessionId", "contextPack"],
            Self::ImportContextPacks => &["kind", "commandId", "sessionId", "paths", "scope"],
            Self::ApplyContextPack => &[
                "kind",
                "commandId",
                "sessionId",
                "contextPackId",
                "variableValues",
            ],
            Self::DeleteContextPack => &["kind", "commandId", "contextPackId"],
            Self::SaveMessageContextPack | Self::SpeakMessage => {
                &["kind", "commandId", "sessionId", "messageId"]
            }
            Self::ShareMessage => &[
                "kind",
                "commandId",
                "sessionId",
                "messageId",
                "targetSessionId",
            ],
            Self::StopSpeaking => &["kind", "commandId"],
            Self::SetAutoSpeak => &["kind", "commandId", "enabled"],
            Self::RalphRun => &[
                "kind",
                "commandId",
                "workspace",
                "scope",
                "provider",
                "model",
                "reasoning",
                "maxTransitions",
                "isolated",
                "flowId",
                "parameters",
            ],
            Self::RalphResumeRun => &[
                "kind",
                "commandId",
                "workspace",
                "scope",
                "provider",
                "model",
                "reasoning",
                "maxTransitions",
                "runId",
            ],
            Self::GenerateMedia => &[
                "kind",
                "commandId",
                "prompt",
                "target",
                "modelId",
                "aspectRatio",
                "outputCount",
                "outputFormat",
                "transparentBackground",
            ],
            Self::CancelMediaRun => &["kind", "commandId", "runId"],
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::CreateProject => "create-project",
            Self::CloneProject => "clone-project",
            Self::ImportProject => "import-project",
            Self::CancelProjectOperation => "cancel-project-operation",
            Self::RetryProjectOperation => "retry-project-operation",
            Self::ForgetProject => "forget-project",
            Self::Cancel => "cancel",
            Self::Retry => "retry",
            Self::Continue => "continue",
            Self::SubmitMessage => "submit-message",
            Self::EditMessage => "edit-message",
            Self::ReplayMessage => "replay-message",
            Self::CreateSession => "create-session",
            Self::OpenQuickChat => "open-quick-chat",
            Self::ActivateSession => "activate-session",
            Self::ArchiveSession => "archive-session",
            Self::PinSession => "pin-session",
            Self::DuplicateSession => "duplicate-session",
            Self::BranchSession => "branch-session",
            Self::DeleteSession => "delete-session",
            Self::RenameSession => "rename-session",
            Self::TagSession => "tag-session",
            Self::ClearSessionHistory => "clear-session-history",
            Self::ResetSessionTime => "reset-session-time",
            Self::MoveSessionToTop => "move-session-to-top",
            Self::PauseQueue => "pause-queue",
            Self::ResumeQueue => "resume-queue",
            Self::ClearSessionMode => "clear-session-mode",
            Self::ClearSessionReasoning => "clear-session-reasoning",
            Self::UpdateDraft => "update-draft",
            Self::RestorePromptHistory => "restore-prompt-history",
            Self::UpdateQueuedMessage => "update-queued-message",
            Self::MoveQueuedMessage => "move-queued-message",
            Self::ReorderQueuedMessage => "reorder-queued-message",
            Self::RemoveQueuedMessage => "remove-queued-message",
            Self::RetryQueuedMessage => "retry-queued-message",
            Self::RemoveQueuedAttachment => "remove-queued-attachment",
            Self::ClearQueuedAttachments => "clear-queued-attachments",
            Self::SetRunningMessageAction => "set-running-message-action",
            Self::AddContextAttachments => "add-context-attachments",
            Self::SetSessionModel => "set-session-model",
            Self::RefreshProviderModels => "refresh-provider-models",
            Self::SetSessionMode => "set-session-mode",
            Self::SetAdaptiveController => "set-adaptive-controller",
            Self::SetParallelAgentMode => "set-parallel-agent-mode",
            Self::SetGoalMode => "set-goal-mode",
            Self::SetSessionReasoning => "set-session-reasoning",
            Self::SetSessionContextWindow => "set-session-context-window",
            Self::SetSessionWorkspace => "set-session-workspace",
            Self::SetSessionGitBranch => "set-session-git-branch",
            Self::AddWorkspace => "add-workspace",
            Self::RemoveWorkspace => "remove-workspace",
            Self::RelinkWorkspace => "relink-workspace",
            Self::ClearSessionWorkspace => "clear-session-workspace",
            Self::ClearSessionGitBranch => "clear-session-git-branch",
            Self::SetPromptEnhancementMode => "set-prompt-enhancement-mode",
            Self::SetInterview => "set-interview",
            Self::CancelPromptEnhancement => "cancel-prompt-enhancement",
            Self::SetSessionMemory => "set-session-memory",
            Self::ForgetSessionMemory => "forget-session-memory",
            Self::SetWorkspaceMemory => "set-workspace-memory",
            Self::SetGlobalMemory => "set-global-memory",
            Self::SetUiControl => "set-ui-control",
            Self::RemoveAttachment => "remove-attachment",
            Self::ClearAttachments => "clear-attachments",
            Self::ApplyContextPack => "apply-context-pack",
            Self::SaveContextPack => "save-context-pack",
            Self::ImportContextPacks => "import-context-packs",
            Self::DeleteContextPack => "delete-context-pack",
            Self::SaveMessageContextPack => "save-message-context-pack",
            Self::SpeakMessage => "speak-message",
            Self::ShareMessage => "share-message",
            Self::StopSpeaking => "stop-speaking",
            Self::SetAutoSpeak => "set-auto-speak",
            Self::SetSpeechInputRecording => "set-speech-input-recording",
            Self::RalphRun => "ralph-run",
            Self::RalphResumeRun => "ralph-resume-run",
            Self::GenerateMedia => "generate-media",
            Self::CancelMediaRun => "cancel-media-run",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn managed_settings_delivery_json() -> Value {
        serde_json::json!({
            "schemaVersion": MANAGED_SETTINGS_SCHEMA_VERSION,
            "managerId": "manager_MDEyMzQ1Njc4OTAxMjM0NTY3",
            "profile": {
                "profileId": "profile_MDEyMzQ1Njc4OTAxMjM0NTY3",
                "name": "Engineering",
                "revision": 1,
                "document": {
                    "defaults": {
                        "provider": "openai",
                        "model": "gpt-5.6",
                        "mode": "machdoch",
                        "reasoning": "high",
                        "webSearchProvider": "tavily",
                        "theme": "dark",
                        "density": "compact",
                        "accent": "sky"
                    },
                    "agentLimits": {
                        "infinite": false,
                        "executorTurns": 20,
                        "autopilotExecutorIterations": 10
                    },
                    "instructions": [{
                        "id": "123e4567-e89b-42d3-a456-426614174000",
                        "name": "Review",
                        "body": "Review carefully.",
                        "enabled": true,
                        "global": true,
                        "tags": ["review"]
                    }],
                    "contextPacks": [{
                        "id": "123e4567-e89b-42d3-a456-426614174001",
                        "name": "Change review",
                        "instructions": "Review carefully.",
                        "prompt": "Review this change.",
                        "provider": "openai",
                        "model": "gpt-5.6",
                        "mode": "ask",
                        "reasoning": "medium",
                        "variables": [{"name": "target", "defaultValue": "src"}],
                        "triggerPhrases": ["review"],
                        "pathPatterns": ["src/**"],
                        "promptEnhancementMode": "web-search",
                        "interviewEnabled": true,
                        "sessionMemoryEnabled": false,
                        "useGlobalMemory": true,
                        "uiControlEnabled": false
                    }],
                    "prompts": [{
                        "id": "123e4567-e89b-42d3-a456-426614174002",
                        "relativePath": "review.prompt.md",
                        "content": "Review this change."
                    }]
                },
                "secrets": {"openai": "secret"}
            }
        })
    }

    fn managed_settings_delivery_with_payload_size(payload_size: usize) -> Value {
        let mut delivery = managed_settings_delivery_json();
        let context_pack = delivery["profile"]["document"]["contextPacks"][0].clone();
        delivery["profile"]["document"]["instructions"] = serde_json::json!([]);
        delivery["profile"]["document"]["prompts"] = serde_json::json!([]);
        delivery["profile"]["document"]["contextPacks"] = Value::Array(
            (0..MAX_MANAGED_SETTINGS_COLLECTION_ENTRIES)
                .map(|index| {
                    let mut pack = context_pack.clone();
                    pack["id"] = Value::String(format!("123e4567-e89b-42d3-a456-{index:012}"));
                    pack["name"] = Value::String(format!("Context pack {index}"));
                    pack["instructions"] = Value::String(String::new());
                    pack["prompt"] = Value::String("x".to_string());
                    pack["provider"] = Value::Null;
                    pack["model"] = Value::Null;
                    pack["mode"] = Value::Null;
                    pack["reasoning"] = Value::Null;
                    pack["variables"] = serde_json::json!([]);
                    pack["triggerPhrases"] = serde_json::json!([]);
                    pack["pathPatterns"] = serde_json::json!([]);
                    pack["promptEnhancementMode"] = Value::Null;
                    pack["interviewEnabled"] = Value::Null;
                    pack["sessionMemoryEnabled"] = Value::Null;
                    pack["useGlobalMemory"] = Value::Null;
                    pack["uiControlEnabled"] = Value::Null;
                    pack
                })
                .collect(),
        );

        let mut remaining = payload_size
            - serde_json::to_vec(&delivery)
                .expect("base delivery should encode")
                .len();
        for pack in delivery["profile"]["document"]["contextPacks"]
            .as_array_mut()
            .expect("context packs should be an array")
        {
            let instruction_length = remaining.min(128 * 1024);
            pack["instructions"] = Value::String("x".repeat(instruction_length));
            remaining -= instruction_length;

            let prompt_length = remaining.min(128 * 1024 - 1);
            pack["prompt"] = Value::String("x".repeat(prompt_length + 1));
            remaining -= prompt_length;
        }

        assert_eq!(remaining, 0);
        assert_eq!(
            serde_json::to_vec(&delivery)
                .expect("sized delivery should encode")
                .len(),
            payload_size
        );
        delivery
    }

    fn cancel_command() -> ProductCommand {
        ProductCommand {
            history: None,
            special_kind: None,
            pose_scene: None,
            name: None,
            repository: None,
            branch: None,
            shallow: None,
            initialize_git: None,
            project_id: None,
            kind: ProductCommandKind::Cancel,
            command_id: Some("command-1".to_string()),
            task_id: Some("task-1".to_string()),
            session_id: None,
            prompt: None,
            goal_objective: None,
            iteration_count: None,
            iteration_mode: None,
            running_action: None,
            direction: None,
            target_index: None,
            variable_values: None,
            paths: None,
            context_pack: None,
            title: None,
            tags: None,
            provider: None,
            model: None,
            model_id: None,
            mode: None,
            reasoning: None,
            prompt_enhancement_mode: None,
            interview_enabled: None,
            workspace: None,
            destination_workspace: None,
            enabled: None,
            memory_id: None,
            attachment_id: None,
            context_pack_id: None,
            message_id: None,
            target_session_id: None,
            run_id: None,
            flow_id: None,
            scope: None,
            parameters: None,
            max_transitions: None,
            isolated: None,
            target: None,
            aspect_ratio: None,
            output_count: None,
            output_format: None,
            transparent_background: None,
        }
    }

    fn command_payload(kind: &str) -> Value {
        let mut command = command_payload_with_all_fields(kind);
        let command_kind = serde_json::from_value::<ProductCommandKind>(Value::String(kind.into()))
            .expect("test command kind should deserialize");
        command
            .as_object_mut()
            .expect("command should be an object")
            .retain(|field, _| command_kind.allowed_fields().contains(&field.as_str()));
        command
    }

    fn command_payload_with_all_fields(kind: &str) -> Value {
        serde_json::json!({
            "kind": kind,
            "specialKind": "pose",
            "poseScene": {
                "aspectRatio": "1:1",
                "people": [{"pose": "standing", "x": 0.5, "y": 0.92, "scale": 0.8, "mirror": false}]
            },
            "commandId": "command-1",
            "taskId": "task-1",
            "sessionId": "session-1",
            "prompt": "Prompt",
            "title": "Title",
            "tags": ["tag"],
            "provider": "openai",
            "model": "gpt-5.6",
            "modelId": "openai:gpt-image-2.5-sunburst",
            "mode": "machdoch",
            "reasoning": "high",
            "promptEnhancementMode": "web-search",
            "interviewEnabled": true,
            "workspace": "C:\\workspace",
            "branch": "feature/session-branch",
            "enabled": true,
            "memoryId": "memory-1",
            "attachmentId": "attachment-1",
            "contextPackId": "pack-1",
            "messageId": "message-1",
            "targetSessionId": "session-2",
            "runId": "run-1",
            "flowId": "flow-1",
            "scope": "workspace",
            "parameters": {"environment": "production"},
            "maxTransitions": 48,
            "target": "image",
            "aspectRatio": "1:1",
            "outputCount": 2,
            "outputFormat": "png",
            "transparentBackground": true
        })
    }

    fn assert_command_requires_fields(kind: &str, required_fields: &[&str]) {
        let command = command_payload(kind);
        assert!(
            serde_json::from_value::<ProductCommand>(command.clone()).is_ok(),
            "{kind} command should decode when complete"
        );

        for field in required_fields {
            let mut malformed = command.clone();
            malformed
                .as_object_mut()
                .expect("command should be an object")
                .remove(*field);

            assert!(
                serde_json::from_value::<ProductCommand>(malformed).is_err(),
                "{kind} command should require {field}"
            );
        }
    }

    #[test]
    fn messages_round_trip_with_tagged_json() {
        let message = ManagerMessage::Request {
            request_id: "request-1".to_string(),
            request: HostRequest::ExecuteProductCommand {
                command: cancel_command(),
            },
        };

        let encoded = serde_json::to_string(&message).expect("message should encode");
        let decoded = serde_json::from_str::<ManagerMessage>(&encoded)
            .expect("encoded message should decode");

        assert_eq!(decoded, message);
        assert!(encoded.contains("\"type\":\"executeProductCommand\""));
        assert!(encoded.contains("\"kind\":\"cancel\""));
        assert!(!encoded.contains("request_id"));
    }

    #[test]
    fn app_update_messages_use_the_gateway_wire_format() {
        let request = serde_json::from_str::<ManagerMessage>(
            r#"{"type":"request","requestId":"request-1","request":{"type":"installUpdate"}}"#,
        )
        .expect("update request should decode");
        assert_eq!(
            request,
            ManagerMessage::Request {
                request_id: "request-1".to_string(),
                request: HostRequest::InstallUpdate,
            }
        );

        let response = serde_json::to_value(HostResponse::AppUpdate {
            status: AppUpdateStatus::Installing,
            version: "42.2.0".to_string(),
        })
        .expect("update response should encode");
        assert_eq!(
            response,
            serde_json::json!({ "type": "appUpdate", "status": "installing", "version": "42.2.0" })
        );
    }

    #[test]
    fn hello_uses_the_gateway_field_names() {
        let message = HostMessage::Hello {
            instance_id: "instance-1".to_string(),
            protocol_version: GATEWAY_PROTOCOL_VERSION,
            product_version: "6.3.0".to_string(),
            capabilities: vec![PRODUCT_CAPABILITY.to_string()],
        };

        assert_eq!(
            serde_json::to_value(message).expect("message should encode"),
            serde_json::json!({
                "type": "hello",
                "instanceId": "instance-1",
                "protocolVersion": GATEWAY_PROTOCOL_VERSION,
                "productVersion": "6.3.0",
                "capabilities": ["product.v4"]
            })
        );
    }

    #[test]
    fn media_commands_use_the_shared_recipe_fields() {
        let command = serde_json::from_value::<ProductCommand>(serde_json::json!({
            "kind": "generate-media",
            "commandId": "media-1",
            "prompt": "Create a geometric owl",
            "modelId": "openai:gpt-image-2.5-sunburst",
            "target": "image",
            "aspectRatio": "1:1",
            "outputCount": 2,
            "outputFormat": "png",
            "transparentBackground": true
        }))
        .expect("media command should decode");

        assert_eq!(command.kind, ProductCommandKind::GenerateMedia);
        assert_eq!(
            command.model_id.as_deref(),
            Some("openai:gpt-image-2.5-sunburst")
        );
        assert_eq!(command.output_count, Some(2));
        assert_eq!(command.transparent_background, Some(true));
    }

    #[test]
    fn ralph_commands_use_the_shared_runtime_fields() {
        let command = serde_json::from_value::<ProductCommand>(serde_json::json!({
            "kind": "ralph-run",
            "commandId": "ralph-1",
            "workspace": "C:\\workspace",
            "scope": "workspace",
            "flowId": "release-flow",
            "parameters": {
                "environment": "production"
            },
            "provider": "openai",
            "model": "gpt-5.6",
            "reasoning": "high",
            "maxTransitions": 48,
            "isolated": true
        }))
        .expect("RALPH command should decode");

        assert_eq!(command.kind, ProductCommandKind::RalphRun);
        assert_eq!(command.flow_id.as_deref(), Some("release-flow"));
        assert_eq!(command.scope.as_deref(), Some("workspace"));
        assert_eq!(command.provider.as_deref(), Some("openai"));
        assert_eq!(command.model.as_deref(), Some("gpt-5.6"));
        assert_eq!(command.reasoning.as_deref(), Some("high"));
        assert_eq!(command.max_transitions, Some(48));
        assert_eq!(command.isolated, Some(true));
        assert_eq!(
            command
                .parameters
                .as_ref()
                .and_then(|parameters| parameters.get("environment"))
                .map(String::as_str),
            Some("production")
        );
    }

    #[test]
    fn command_decoding_canonicalizes_trimmed_values() {
        let ralph_run = serde_json::from_value::<ProductCommand>(serde_json::json!({
            "kind": "ralph-run",
            "commandId": " ralph-1 ",
            "workspace": " C:\\workspace ",
            "scope": "workspace",
            "flowId": " release-flow ",
            "parameters": { " environment ": "production" },
            "provider": " openai ",
            "model": " gpt-5.6 ",
            "reasoning": "high"
        }))
        .expect("padded RALPH command should decode");

        assert_eq!(
            serde_json::to_value(ralph_run).expect("RALPH command should encode"),
            serde_json::json!({
                "kind": "ralph-run",
                "commandId": "ralph-1",
                "workspace": "C:\\workspace",
                "scope": "workspace",
                "flowId": "release-flow",
                "parameters": { "environment": "production" },
                "provider": "openai",
                "model": "gpt-5.6",
                "reasoning": "high"
            })
        );

        let submit_message = serde_json::from_value::<ProductCommand>(serde_json::json!({
            "kind": "submit-message",
            "sessionId": " session-1 ",
            "prompt": " Draft a release note ",
            "promptEnhancementMode": "off",
            "interviewEnabled": false
        }))
        .expect("padded submit-message command should decode");

        assert_eq!(submit_message.session_id.as_deref(), Some("session-1"));
        assert_eq!(
            submit_message.prompt.as_deref(),
            Some("Draft a release note")
        );

        let tagged_session = serde_json::from_value::<ProductCommand>(serde_json::json!({
            "kind": "tag-session",
            "sessionId": " session-1 ",
            "tags": [" priority ", " release "]
        }))
        .expect("padded tag-session command should decode");

        assert_eq!(
            tagged_session.tags,
            Some(vec!["priority".to_string(), "release".to_string()])
        );

        let media_run = serde_json::from_value::<ProductCommand>(serde_json::json!({
            "kind": "generate-media",
            "prompt": " Create a geometric owl ",
            "modelId": " openai:gpt-image-2.5-sunburst ",
            "target": "image",
            "aspectRatio": "1:1",
            "outputCount": 1,
            "outputFormat": "png",
            "transparentBackground": false
        }))
        .expect("padded media command should decode");

        assert_eq!(media_run.prompt.as_deref(), Some("Create a geometric owl"));
        assert_eq!(
            media_run.model_id.as_deref(),
            Some("openai:gpt-image-2.5-sunburst")
        );
    }

    #[test]
    fn command_decoding_uses_ecmascript_trim_boundaries() {
        let ralph_run = serde_json::from_value::<ProductCommand>(serde_json::json!({
            "kind": "ralph-run",
            "commandId": "\u{FEFF}ralph-1\u{FEFF}",
            "workspace": "\u{FEFF}C:\\workspace\u{FEFF}",
            "scope": "workspace",
            "flowId": "\u{FEFF}release-flow\u{FEFF}",
            "parameters": { "\u{FEFF}environment\u{FEFF}": "production" },
            "provider": "\u{FEFF}openai\u{FEFF}",
            "model": "\u{FEFF}gpt-5.6\u{FEFF}",
            "reasoning": "high"
        }))
        .expect("BOM-padded RALPH command should decode");

        assert_eq!(
            serde_json::to_value(ralph_run).expect("RALPH command should encode"),
            serde_json::json!({
                "kind": "ralph-run",
                "commandId": "ralph-1",
                "workspace": "C:\\workspace",
                "scope": "workspace",
                "flowId": "release-flow",
                "parameters": { "environment": "production" },
                "provider": "openai",
                "model": "gpt-5.6",
                "reasoning": "high"
            })
        );

        let cancel = serde_json::from_value::<ProductCommand>(serde_json::json!({
            "kind": "cancel",
            "taskId": "\u{0085}"
        }))
        .expect("U+0085 task ID should not be trimmed or rejected");

        assert_eq!(cancel.task_id.as_deref(), Some("\u{0085}"));
    }

    #[test]
    fn command_decoding_requires_kind_specific_fields() {
        for (kind, required_fields) in [
            ("cancel", &["taskId"][..]),
            ("retry", &["taskId"][..]),
            ("continue", &["taskId"][..]),
            (
                "submit-message",
                &[
                    "sessionId",
                    "prompt",
                    "promptEnhancementMode",
                    "interviewEnabled",
                ][..],
            ),
            ("activate-session", &["sessionId"][..]),
            ("archive-session", &["sessionId"][..]),
            ("pin-session", &["sessionId"][..]),
            ("duplicate-session", &["sessionId"][..]),
            ("branch-session", &["sessionId"][..]),
            ("delete-session", &["sessionId"][..]),
            ("clear-session-history", &["sessionId"][..]),
            ("clear-session-mode", &["sessionId"][..]),
            ("pause-queue", &["sessionId"][..]),
            ("resume-queue", &["sessionId"][..]),
            ("clear-session-reasoning", &["sessionId"][..]),
            ("clear-attachments", &["sessionId"][..]),
            ("rename-session", &["sessionId", "title"][..]),
            ("tag-session", &["sessionId", "tags"][..]),
            ("update-draft", &["sessionId", "prompt"][..]),
            ("set-session-model", &["sessionId", "provider", "model"][..]),
            ("set-session-mode", &["sessionId", "mode"][..]),
            ("set-parallel-agent-mode", &["sessionId", "mode"][..]),
            ("set-goal-mode", &["sessionId", "mode"][..]),
            ("set-session-reasoning", &["sessionId", "reasoning"][..]),
            ("set-session-workspace", &["sessionId", "workspace"][..]),
            ("clear-session-workspace", &["sessionId"][..]),
            ("set-session-git-branch", &["sessionId", "branch"][..]),
            ("clear-session-git-branch", &["sessionId"][..]),
            (
                "set-prompt-enhancement-mode",
                &["sessionId", "promptEnhancementMode"][..],
            ),
            ("set-interview", &["sessionId", "enabled"][..]),
            ("cancel-prompt-enhancement", &["taskId"][..]),
            ("set-session-memory", &["sessionId", "enabled"][..]),
            ("forget-session-memory", &["sessionId", "memoryId"][..]),
            ("set-workspace-memory", &["sessionId", "enabled"][..]),
            ("set-global-memory", &["sessionId", "enabled"][..]),
            ("set-ui-control", &["sessionId", "enabled"][..]),
            ("set-auto-speak", &["enabled"][..]),
            ("set-speech-input-recording", &["sessionId", "enabled"][..]),
            ("remove-attachment", &["sessionId", "attachmentId"][..]),
            ("apply-context-pack", &["sessionId", "contextPackId"][..]),
            ("delete-context-pack", &["contextPackId"][..]),
            ("save-message-context-pack", &["sessionId", "messageId"][..]),
            ("speak-message", &["sessionId", "messageId"][..]),
            (
                "share-message",
                &["sessionId", "messageId", "targetSessionId"][..],
            ),
            (
                "ralph-run",
                &[
                    "workspace",
                    "scope",
                    "provider",
                    "model",
                    "reasoning",
                    "flowId",
                    "parameters",
                ][..],
            ),
            (
                "ralph-resume-run",
                &[
                    "workspace",
                    "scope",
                    "provider",
                    "model",
                    "reasoning",
                    "runId",
                ][..],
            ),
            (
                "generate-media",
                &[
                    "prompt",
                    "target",
                    "modelId",
                    "aspectRatio",
                    "outputCount",
                    "outputFormat",
                    "transparentBackground",
                ][..],
            ),
            ("cancel-media-run", &["runId"][..]),
        ] {
            assert_command_requires_fields(kind, required_fields);
        }
    }

    #[test]
    fn command_decoding_rejects_fields_from_other_variants() {
        for kind in [
            "cancel",
            "retry",
            "continue",
            "submit-message",
            "create-session",
            "activate-session",
            "archive-session",
            "pin-session",
            "duplicate-session",
            "branch-session",
            "delete-session",
            "rename-session",
            "tag-session",
            "clear-session-history",
            "clear-session-mode",
            "clear-session-reasoning",
            "pause-queue",
            "resume-queue",
            "update-draft",
            "set-session-model",
            "set-session-mode",
            "set-parallel-agent-mode",
            "set-goal-mode",
            "set-session-reasoning",
            "set-session-workspace",
            "clear-session-workspace",
            "set-session-git-branch",
            "clear-session-git-branch",
            "set-prompt-enhancement-mode",
            "set-interview",
            "cancel-prompt-enhancement",
            "set-session-memory",
            "forget-session-memory",
            "set-workspace-memory",
            "set-global-memory",
            "set-ui-control",
            "remove-attachment",
            "clear-attachments",
            "apply-context-pack",
            "delete-context-pack",
            "save-message-context-pack",
            "speak-message",
            "share-message",
            "stop-speaking",
            "ralph-run",
            "ralph-resume-run",
            "generate-media",
            "cancel-media-run",
        ] {
            assert!(
                serde_json::from_value::<ProductCommand>(command_payload(kind)).is_ok(),
                "{kind} command should accept its allowed fields"
            );
            assert!(
                serde_json::from_value::<ProductCommand>(command_payload_with_all_fields(kind))
                    .is_err(),
                "{kind} command should reject fields from other variants"
            );
        }

        let mut command = command_payload("cancel");
        command["sessionId"] = Value::Null;
        assert!(
            serde_json::from_value::<ProductCommand>(command).is_err(),
            "commands should reject disallowed fields even when they are null"
        );
    }

    #[test]
    fn command_decoding_rejects_unknown_kinds() {
        let command = command_payload_with_all_fields("unknown-command");

        assert!(serde_json::from_value::<ProductCommand>(command).is_err());
    }

    #[test]
    fn command_decoding_accepts_native_parallel_agent_mode() {
        let mut command = command_payload("set-parallel-agent-mode");
        command["mode"] = serde_json::json!("native");

        let decoded = serde_json::from_value::<ProductCommand>(command)
            .expect("native parallel agent mode should decode");
        assert_eq!(decoded.mode.as_deref(), Some("native"));
    }

    #[test]
    fn command_decoding_rejects_invalid_kind_specific_values() {
        for (kind, field, value) in [
            ("cancel", "commandId", serde_json::json!(" ")),
            ("cancel", "taskId", serde_json::json!("\t")),
            ("submit-message", "prompt", serde_json::json!(" ")),
            ("rename-session", "title", serde_json::json!(" ")),
            ("set-session-model", "provider", serde_json::json!(" ")),
            ("ralph-run", "scope", serde_json::json!("global")),
            (
                "ralph-resume-run",
                "reasoning",
                serde_json::json!("extreme"),
            ),
            ("ralph-run", "parameters", serde_json::json!({" ": "value"})),
            ("generate-media", "target", serde_json::json!("video")),
            ("generate-media", "outputCount", serde_json::json!(0)),
            ("generate-media", "outputFormat", serde_json::json!("gif")),
            ("activate-session", "sessionId", serde_json::json!("  ")),
            ("set-session-mode", "mode", serde_json::json!("automatic")),
            (
                "set-session-workspace",
                "workspace",
                serde_json::json!("\t"),
            ),
        ] {
            let mut command = command_payload(kind);
            command[field] = value;

            assert!(
                serde_json::from_value::<ProductCommand>(command).is_err(),
                "{kind} command should reject invalid {field}"
            );
        }
    }

    #[test]
    fn media_commands_require_target_compatible_output_formats() {
        for output_format in ["png", "jpeg", "webp"] {
            let mut command = command_payload("generate-media");
            command["outputFormat"] = Value::String(output_format.to_string());

            assert!(
                serde_json::from_value::<ProductCommand>(command).is_ok(),
                "image target should accept {output_format}"
            );
        }

        let mut svg_command = command_payload("generate-media");
        svg_command["target"] = Value::String("svg".to_string());
        svg_command["outputFormat"] = Value::String("svg".to_string());
        assert!(
            serde_json::from_value::<ProductCommand>(svg_command).is_ok(),
            "svg target should accept svg"
        );

        for (target, output_format) in [
            ("image", "svg"),
            ("svg", "png"),
            ("svg", "jpeg"),
            ("svg", "webp"),
        ] {
            let mut command = command_payload("generate-media");
            command["target"] = Value::String(target.to_string());
            command["outputFormat"] = Value::String(output_format.to_string());

            assert!(
                serde_json::from_value::<ProductCommand>(command).is_err(),
                "{target} target should reject {output_format}"
            );
        }
    }

    fn snapshot_response_with_chunk_size(chunk_size: usize) -> HostMessage {
        let mut remaining = chunk_size;
        let logs: Vec<Value> = (0..=MAX_GATEWAY_MESSAGE_BYTES / 12_000)
            .map(|_| {
                let length = remaining.min(12_000);
                remaining -= length;
                serde_json::json!({
                    "createdAt": 0,
                    "stream": "stdout",
                    "chunk": "x".repeat(length),
                })
            })
            .collect();
        assert_eq!(remaining, 0);
        HostMessage::Response {
            request_id: "request-1".to_string(),
            response: HostResponse::ProductSnapshot {
                snapshot: serde_json::json!({
                    "enabled": true,
                    "serverTime": 0,
                    "eventId": 0,
                    "sessions": [{
                        "taskId": "task-1",
                        "task": "task",
                        "mode": "mode",
                        "state": "state",
                        "message": "message",
                        "cancellable": true,
                        "startedAt": 0,
                        "updatedAt": 0,
                        "progressCount": 0,
                        "logs": logs,
                        "timeline": [],
                    }],
                    "commands": [],
                }),
            },
        }
    }

    #[test]
    fn gateway_snapshot_payload_at_the_budget_is_accepted() {
        let overhead = serialize_host_message(&snapshot_response_with_chunk_size(0))
            .expect("empty snapshot should encode")
            .len();
        let message = snapshot_response_with_chunk_size(MAX_GATEWAY_MESSAGE_BYTES - overhead);
        let payload =
            serialize_host_message(&message).expect("boundary-sized snapshot should encode");

        assert_eq!(payload.len(), MAX_GATEWAY_MESSAGE_BYTES);
    }

    #[test]
    fn inbound_gateway_snapshot_below_the_budget_is_accepted() {
        let overhead = serialize_host_message(&snapshot_response_with_chunk_size(0))
            .expect("empty snapshot should encode")
            .len();
        let message = snapshot_response_with_chunk_size(MAX_GATEWAY_MESSAGE_BYTES - overhead - 1);
        let payload = serde_json::to_string(&message).expect("snapshot should encode");

        let decoded =
            deserialize_host_message(&payload).expect("below-budget snapshot should decode");

        assert_eq!(payload.len(), MAX_GATEWAY_MESSAGE_BYTES - 1);
        assert_eq!(decoded, message);
    }

    #[test]
    fn inbound_gateway_snapshot_at_the_budget_is_accepted() {
        let overhead = serialize_host_message(&snapshot_response_with_chunk_size(0))
            .expect("empty snapshot should encode")
            .len();
        let message = snapshot_response_with_chunk_size(MAX_GATEWAY_MESSAGE_BYTES - overhead);
        let payload = serde_json::to_string(&message).expect("snapshot should encode");

        let decoded =
            deserialize_host_message(&payload).expect("boundary-sized snapshot should decode");

        assert_eq!(payload.len(), MAX_GATEWAY_MESSAGE_BYTES);
        assert_eq!(decoded, message);
    }

    #[test]
    fn gateway_snapshot_payload_over_the_budget_is_rejected() {
        let overhead = serialize_host_message(&snapshot_response_with_chunk_size(0))
            .expect("empty snapshot should encode")
            .len();
        let message = snapshot_response_with_chunk_size(MAX_GATEWAY_MESSAGE_BYTES - overhead + 1);
        let error =
            serialize_host_message(&message).expect_err("oversized snapshot should be rejected");

        assert_eq!(
            error.to_string(),
            "Gateway message exceeds the 4 MiB payload budget."
        );
    }

    #[test]
    fn inbound_gateway_snapshot_over_the_budget_is_rejected() {
        let overhead = serialize_host_message(&snapshot_response_with_chunk_size(0))
            .expect("empty snapshot should encode")
            .len();
        let message = snapshot_response_with_chunk_size(MAX_GATEWAY_MESSAGE_BYTES - overhead + 1);
        let payload = serde_json::to_string(&message).expect("snapshot should encode");
        let error =
            deserialize_host_message(&payload).expect_err("oversized snapshot should be rejected");

        assert_eq!(payload.len(), MAX_GATEWAY_MESSAGE_BYTES + 1);
        assert!(error
            .to_string()
            .contains("Gateway message exceeds the 4 MiB payload budget."));
    }

    #[test]
    fn inbound_gateway_payload_with_excess_whitespace_is_rejected() {
        let payload = format!(
            "{}{}",
            serde_json::to_string(&HostMessage::Heartbeat { sent_at: 1 })
                .expect("heartbeat should encode"),
            " ".repeat(MAX_GATEWAY_MESSAGE_BYTES),
        );

        let error = deserialize_host_message(&payload)
            .expect_err("payload with excess whitespace should be rejected");

        assert_eq!(payload.len(), MAX_GATEWAY_MESSAGE_BYTES + 31);
        assert!(matches!(error, GatewayPayloadBudgetError::Exceeded));
    }

    #[test]
    fn inbound_gateway_payload_with_expanded_escapes_is_rejected() {
        let escaped_payload = "\\u0078".repeat(MAX_GATEWAY_MESSAGE_BYTES / 6);
        let payload = format!(
            r#"{{"type":"response","requestId":"request-1","response":{{"type":"productSnapshot","snapshot":{{"payload":"{escaped_payload}"}}}}}}"#,
        );

        let error = deserialize_host_message(&payload)
            .expect_err("payload with expanded escapes should be rejected");

        assert!(payload.len() > MAX_GATEWAY_MESSAGE_BYTES);
        assert!(matches!(error, GatewayPayloadBudgetError::Exceeded));
    }

    #[test]
    fn managed_settings_delivery_deserializes_when_valid() {
        let delivery = serde_json::from_value::<FleetManagedSettingsDelivery>(
            managed_settings_delivery_json(),
        )
        .expect("managed settings delivery should decode");

        assert_eq!(delivery.schema_version, MANAGED_SETTINGS_SCHEMA_VERSION);
        assert_eq!(
            delivery.profile.as_ref().map(|profile| profile.revision),
            Some(1)
        );
    }

    #[test]
    fn managed_settings_delivery_normalizes_ecmascript_boundary_whitespace() {
        let mut payload = managed_settings_delivery_json();
        payload["profile"]["name"] = Value::String(" \u{FEFF}Engineering\u{FEFF} ".to_string());
        payload["profile"]["document"]["defaults"]["model"] =
            Value::String("\u{3000}gpt-5.6\u{3000}".to_string());
        payload["profile"]["document"]["instructions"][0]["name"] =
            Value::String("\u{FEFF}Review\u{FEFF}".to_string());
        payload["profile"]["document"]["instructions"][0]["tags"] =
            serde_json::json!(["\u{FEFF}review\u{FEFF}"]);
        payload["profile"]["document"]["contextPacks"][0]["name"] =
            Value::String("\u{FEFF}Change review\u{FEFF}".to_string());
        payload["profile"]["document"]["contextPacks"][0]["model"] =
            Value::String("\u{FEFF}gpt-5.6\u{FEFF}".to_string());
        payload["profile"]["document"]["contextPacks"][0]["triggerPhrases"] =
            serde_json::json!(["\u{FEFF}review\u{FEFF}"]);
        payload["profile"]["document"]["contextPacks"][0]["pathPatterns"] =
            serde_json::json!(["\u{FEFF}src/**\u{FEFF}"]);
        payload["profile"]["document"]["prompts"][0]["relativePath"] =
            Value::String("\u{FEFF}review.prompt.md\u{FEFF}".to_string());

        let delivery = serde_json::from_value::<FleetManagedSettingsDelivery>(payload)
            .expect("BOM-padded managed settings should decode");

        assert_eq!(
            serde_json::to_value(delivery).expect("managed settings should encode"),
            managed_settings_delivery_json()
        );

        let mut whitespace_only = managed_settings_delivery_json();
        whitespace_only["profile"]["name"] = Value::String(" \u{FEFF}\u{3000} ".to_string());
        assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(whitespace_only).is_err());
    }

    #[test]
    fn managed_settings_delivery_preserves_long_context_pack_text() {
        let mut payload = managed_settings_delivery_json();
        let prompt = format!("Prompt\n{}\nEnd prompt", "x".repeat(200_000));
        let instructions = format!("Instructions\n{}\nEnd instructions", "x".repeat(200_000));
        payload["profile"]["document"]["contextPacks"][0]["prompt"] = serde_json::json!(prompt);
        payload["profile"]["document"]["contextPacks"][0]["instructions"] = serde_json::json!(instructions);
        let delivery = serde_json::from_value::<FleetManagedSettingsDelivery>(payload.clone())
            .expect("long context packs should decode");
        assert_eq!(serde_json::to_value(delivery).unwrap(), payload);
        payload["profile"]["document"]["contextPacks"][0]["prompt"] = serde_json::json!("text\0text");
        assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(payload).is_err());
    }

    #[test]
    fn managed_settings_delivery_enforces_payload_budget() {
        for payload_size in [
            MAX_MANAGED_SETTINGS_DELIVERY_BYTES - 1,
            MAX_MANAGED_SETTINGS_DELIVERY_BYTES,
        ] {
            assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(
                managed_settings_delivery_with_payload_size(payload_size)
            )
            .is_ok());
        }

        let error = serde_json::from_value::<FleetManagedSettingsDelivery>(
            managed_settings_delivery_with_payload_size(MAX_MANAGED_SETTINGS_DELIVERY_BYTES + 1),
        )
        .expect_err("oversized managed settings delivery should be rejected");

        assert!(error
            .to_string()
            .contains("Managed settings delivery exceeds the 18 MiB payload budget."));
    }

    #[test]
    fn managed_settings_delivery_rejects_invalid_identifiers_and_relationships() {
        let mut invalid_manager = managed_settings_delivery_json();
        invalid_manager["managerId"] = Value::String("manager-not-valid".to_string());

        let mut invalid_uuid = managed_settings_delivery_json();
        invalid_uuid["profile"]["document"]["instructions"][0]["id"] =
            Value::String("not-a-uuid".to_string());

        let mut invalid_defaults = managed_settings_delivery_json();
        invalid_defaults["profile"]["document"]["defaults"]["provider"] = Value::Null;

        let mut invalid_context_pack = managed_settings_delivery_json();
        invalid_context_pack["profile"]["document"]["contextPacks"][0]["model"] = Value::Null;

        assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(invalid_manager).is_err());
        assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(invalid_uuid).is_err());
        assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(invalid_defaults).is_err());
        assert!(
            serde_json::from_value::<FleetManagedSettingsDelivery>(invalid_context_pack).is_err()
        );
    }

    #[test]
    fn managed_settings_delivery_rejects_excessive_collections() {
        let mut delivery = managed_settings_delivery_json();
        let instruction = delivery["profile"]["document"]["instructions"][0].clone();
        let instructions = delivery["profile"]["document"]["instructions"]
            .as_array_mut()
            .expect("instructions should be an array");
        for _ in 1..=MAX_MANAGED_SETTINGS_COLLECTION_ENTRIES {
            instructions.push(instruction.clone());
        }

        assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(delivery).is_err());
    }

    #[test]
    fn managed_settings_delivery_enforces_safe_revision_range() {
        let mut delivery = managed_settings_delivery_json();
        delivery["profile"]["revision"] = serde_json::json!(MAX_MANAGED_SETTINGS_REVISION);

        assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(delivery.clone()).is_ok());

        delivery["profile"]["revision"] = serde_json::json!(MAX_MANAGED_SETTINGS_REVISION + 1);

        assert!(serde_json::from_value::<FleetManagedSettingsDelivery>(delivery).is_err());
    }

    #[test]
    fn project_commands_validate_names_and_allowed_fields() {
        for name in [
            "../escape",
            "C:\\projects",
            "/etc",
            ".hidden",
            "CON",
            "nul.txt",
            "com1",
            "name.",
            "with space",
            "a/b",
        ] {
            assert!(serde_json::from_value::<ProductCommand>(serde_json::json!({"kind": "create-project", "name": name, "initializeGit": false})).is_err(), "{name}");
        }
        let clone = serde_json::json!({"kind": "clone-project", "name": "my-project", "repository": "https://example.com/repo.git", "shallow": false});
        let parsed: ProductCommand = serde_json::from_value(clone.clone()).unwrap();
        assert!(parsed.kind.is_workspace_command());
        assert_eq!(serde_json::to_value(parsed).unwrap(), clone);
        let mut invalid = clone;
        invalid["workspace"] = serde_json::json!("/arbitrary");
        assert!(serde_json::from_value::<ProductCommand>(invalid).is_err());
    }
}
