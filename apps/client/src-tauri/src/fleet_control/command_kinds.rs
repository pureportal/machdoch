const TASK_ID_COMMANDS: &[&str] = &["cancel", "retry", "continue", "cancel-prompt-enhancement"];

const SESSION_ID_COMMANDS: &[&str] = &[
    "submit-message",
    "edit-message",
    "replay-message",
    "add-context-attachments",
    "set-running-message-action",
    "update-queued-message",
    "move-queued-message",
    "reorder-queued-message",
    "remove-queued-message",
    "retry-queued-message",
    "remove-queued-attachment",
    "clear-queued-attachments",
    "pause-queue",
    "resume-queue",
    "activate-session",
    "archive-session",
    "pin-session",
    "duplicate-session",
    "branch-session",
    "delete-session",
    "rename-session",
    "tag-session",
    "clear-session-history",
    "reset-session-time",
    "move-session-to-top",
    "clear-session-mode",
    "clear-session-reasoning",
    "update-draft",
    "restore-prompt-history",
    "set-session-model",
    "set-session-mode",
    "set-adaptive-controller",
    "set-parallel-agent-mode",
    "set-goal-mode",
    "set-session-reasoning",
    "set-session-context-window",
    "set-session-workspace",
    "clear-session-workspace",
    "set-session-git-branch",
    "clear-session-git-branch",
    "set-prompt-enhancement-mode",
    "set-interview",
    "set-session-memory",
    "forget-session-memory",
    "set-global-memory",
    "set-workspace-memory",
    "set-ui-control",
    "remove-attachment",
    "clear-attachments",
    "apply-context-pack",
    "save-context-pack",
    "import-context-packs",
    "save-message-context-pack",
    "speak-message",
    "share-message",
    "set-speech-input-recording",
];

const SESSION_MUTATION_COMMANDS: &[&str] = &[
    "add-workspace",
    "remove-workspace",
    "relink-workspace",
    "create-session",
    "open-quick-chat",
    "stop-speaking",
    "set-auto-speak",
    "delete-context-pack",
    "generate-media",
];

const ENABLED_COMMANDS: &[&str] = &[
    "set-auto-speak",
    "set-speech-input-recording",
    "set-session-memory",
    "set-global-memory",
    "set-workspace-memory",
    "set-ui-control",
    "set-interview",
];

const CONTEXT_PACK_ID_COMMANDS: &[&str] = &["apply-context-pack", "delete-context-pack"];
const MEMORY_ID_COMMANDS: &[&str] = &["forget-session-memory"];
const MESSAGE_ID_COMMANDS: &[&str] = &[
    "save-message-context-pack",
    "speak-message",
    "share-message",
    "edit-message",
    "replay-message",
    "update-queued-message",
    "move-queued-message",
    "reorder-queued-message",
    "remove-queued-message",
    "retry-queued-message",
    "remove-queued-attachment",
    "clear-queued-attachments",
];

const RUN_ID_COMMANDS: &[&str] = &["ralph-resume-run", "cancel-media-run"];

const FLOW_ID_COMMANDS: &[&str] = &["ralph-run"];
const RALPH_COMMANDS: &[&str] = &["ralph-run", "ralph-resume-run"];

const SUPPORTED_REASONING_MODES: &[&str] = &[
    "default", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "aeon",
];

const SUPPORTED_COMMAND_GROUPS: &[&[&str]] = &[
    &["refresh-provider-models"],
    TASK_ID_COMMANDS,
    SESSION_ID_COMMANDS,
    SESSION_MUTATION_COMMANDS,
    RUN_ID_COMMANDS,
    RALPH_COMMANDS,
];

#[derive(Debug, PartialEq, Eq)]
pub(super) struct CommandRequirements {
    pub(super) task_id: bool,
    pub(super) session_id: bool,
    pub(super) enabled: bool,
    pub(super) memory_id: bool,
    pub(super) context_pack_id: bool,
    pub(super) message_id: bool,
    pub(super) run_id: bool,
    pub(super) flow_id: bool,
}

pub(super) fn is_supported_command(kind: &str) -> bool {
    SUPPORTED_COMMAND_GROUPS
        .iter()
        .any(|commands| includes_command(commands, kind))
}

pub(super) fn command_requirements(kind: &str) -> CommandRequirements {
    CommandRequirements {
        task_id: requires_task_id(kind),
        session_id: requires_session_id(kind),
        enabled: requires_enabled(kind),
        memory_id: requires_memory_id(kind),
        context_pack_id: requires_context_pack_id(kind),
        message_id: requires_message_id(kind),
        run_id: requires_run_id(kind),
        flow_id: requires_flow_id(kind),
    }
}

pub(super) fn is_supported_reasoning(value: Option<&str>) -> bool {
    matches!(value, Some(value) if SUPPORTED_REASONING_MODES.contains(&value))
}

pub(super) fn supported_reasoning_modes_label() -> String {
    SUPPORTED_REASONING_MODES.join(", ")
}

fn requires_task_id(kind: &str) -> bool {
    includes_command(TASK_ID_COMMANDS, kind)
}

fn requires_session_id(kind: &str) -> bool {
    includes_command(SESSION_ID_COMMANDS, kind)
}

fn requires_enabled(kind: &str) -> bool {
    includes_command(ENABLED_COMMANDS, kind)
}

fn requires_context_pack_id(kind: &str) -> bool {
    includes_command(CONTEXT_PACK_ID_COMMANDS, kind)
}

fn requires_memory_id(kind: &str) -> bool {
    includes_command(MEMORY_ID_COMMANDS, kind)
}

fn requires_message_id(kind: &str) -> bool {
    includes_command(MESSAGE_ID_COMMANDS, kind)
}

fn requires_run_id(kind: &str) -> bool {
    includes_command(RUN_ID_COMMANDS, kind)
}

fn requires_flow_id(kind: &str) -> bool {
    includes_command(FLOW_ID_COMMANDS, kind)
}

fn includes_command(commands: &[&str], kind: &str) -> bool {
    commands.contains(&kind)
}

#[cfg(test)]
mod tests {
    use super::{
        command_requirements, is_supported_command, is_supported_reasoning,
        requires_context_pack_id, requires_enabled, requires_flow_id, requires_memory_id,
        requires_message_id, requires_run_id, requires_session_id, requires_task_id,
        supported_reasoning_modes_label, CommandRequirements, CONTEXT_PACK_ID_COMMANDS,
        MEMORY_ID_COMMANDS, MESSAGE_ID_COMMANDS, RUN_ID_COMMANDS,
    };

    #[test]
    fn supported_command_groups_cover_fleet_command_targets() {
        assert!(is_supported_command("cancel"));
        assert!(is_supported_command("update-draft"));
        assert!(is_supported_command("set-session-reasoning"));
        assert!(is_supported_command("submit-message"));
        assert!(is_supported_command("ralph-run"));
        assert!(is_supported_command("ralph-resume-run"));
        assert!(is_supported_command("generate-media"));
        assert!(is_supported_command("cancel-media-run"));
        assert!(!is_supported_command("approval-decision"));
    }

    #[test]
    fn required_identifier_predicates_match_command_groups() {
        assert!(requires_task_id("cancel"));
        assert!(requires_session_id("rename-session"));
        assert!(requires_session_id("set-session-reasoning"));
        assert!(requires_session_id("set-workspace-memory"));
        assert!(requires_context_pack_id("delete-context-pack"));
        assert!(requires_memory_id("forget-session-memory"));
        assert!(requires_message_id("speak-message"));
        assert!(requires_run_id("ralph-resume-run"));
        assert!(requires_flow_id("ralph-run"));

        assert!(!requires_task_id("submit-message"));
        assert!(requires_session_id("submit-message"));
        assert!(!requires_session_id("create-session"));
    }

    #[test]
    fn command_requirements_aggregate_required_fields() {
        assert_eq!(
            command_requirements("speak-message"),
            CommandRequirements {
                task_id: false,
                session_id: true,
                enabled: false,
                memory_id: false,
                context_pack_id: false,
                message_id: true,
                run_id: false,
                flow_id: false,
            }
        );
    }

    #[test]
    fn commands_with_required_secondary_targets_are_supported() {
        for kind in CONTEXT_PACK_ID_COMMANDS
            .iter()
            .chain(MEMORY_ID_COMMANDS)
            .chain(MESSAGE_ID_COMMANDS)
            .chain(RUN_ID_COMMANDS)
        {
            assert!(is_supported_command(kind), "{kind} should be supported");
        }
    }

    #[test]
    fn enabled_value_is_required_only_for_toggle_commands() {
        assert!(requires_enabled("set-session-memory"));
        assert!(requires_enabled("set-global-memory"));
        assert!(requires_enabled("set-workspace-memory"));
        assert!(requires_enabled("set-ui-control"));
        assert!(!requires_enabled("submit-message"));
        assert!(!requires_enabled("set-session-mode"));
        assert!(!requires_enabled("set-session-reasoning"));
    }

    #[test]
    fn supported_reasoning_modes_match_fleet_command_validation() {
        assert!(is_supported_reasoning(Some("default")));
        assert!(is_supported_reasoning(Some("xhigh")));
        assert!(is_supported_reasoning(Some("ultra")));
        assert!(is_supported_reasoning(Some("aeon")));
        assert!(!is_supported_reasoning(None));
        assert!(!is_supported_reasoning(Some("maximum")));
        assert_eq!(
            supported_reasoning_modes_label(),
            "default, none, minimal, low, medium, high, xhigh, max, ultra, aeon"
        );
    }
}
