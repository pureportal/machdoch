import {
  REASONING_MODES,
  USER_API_PROVIDERS,
  VALID_MODEL_PROVIDERS,
} from "../../core/runtime-contract.generated.js";
import type {
  ModelProvider,
  ReasoningMode,
  RunMode,
  UserApiProvider,
} from "../../core/runtime-contract.generated.js";
import type {
  CommandName,
  FleetCliAction,
  InstructionCliAction,
  McpCliAction,
  ProviderSyncCliAction,
  RalphCliAction,
  RalphCliGenerationMode,
  RalphCliGenerationTarget,
  RalphCliScope,
  RalphWatchCliAction,
  SchedulerCliAction,
} from "./cli-args-types.js";

export const VALID_MODES: ReadonlySet<RunMode> = new Set(["ask", "machdoch"]);
export const VALID_MODE_DESCRIPTION = "ask or machdoch";
export const VALID_PROVIDERS: ReadonlySet<UserApiProvider> = new Set(
  USER_API_PROVIDERS,
);
export const VALID_PROVIDER_DESCRIPTION = USER_API_PROVIDERS.join(", ");
export const VALID_RUNTIME_PROVIDERS: ReadonlySet<
  Exclude<ModelProvider, "unconfigured">
> = new Set(VALID_MODEL_PROVIDERS);
export const VALID_RUNTIME_PROVIDER_DESCRIPTION =
  VALID_MODEL_PROVIDERS.join(", ");
export const VALID_REASONING_MODES: ReadonlySet<ReasoningMode> = new Set(
  REASONING_MODES,
);
export const VALID_REASONING_MODE_DESCRIPTION =
  "default, none, minimal, low, medium, high, xhigh, max, ultra, or aeon";
export const VALID_BOOLEAN_TOGGLE_VALUES: ReadonlySet<string> = new Set([
  "on",
  "off",
]);
export const VALID_MEMORY_OVERRIDE_VALUES: ReadonlySet<string> = new Set([
  "inherit",
  "on",
  "off",
]);
export const COMMANDS_WITHOUT_POSITIONALS: ReadonlySet<CommandName> = new Set([
  "media-flow-agent",
  "speech",
  "inspect",
  "config",
  "memory",
  "tools",
  "help",
]);
export const SCHEDULER_ACTIONS: ReadonlySet<SchedulerCliAction> = new Set([
  "list",
  "create",
  "pause",
  "resume",
  "delete",
  "runs",
  "events",
  "event",
  "run-due",
  "run-all-due",
  "poll-all",
  "inspect-ralph",
  "trigger",
  "retry",
  "cancel",
  "sync-prompts",
  "service",
  "service-all",
]);
export const SCHEDULER_ACTIONS_REQUIRING_SUBJECT: ReadonlySet<SchedulerCliAction> =
  new Set([
    "pause",
    "resume",
    "delete",
    "trigger",
    "retry",
    "cancel",
    "inspect-ralph",
  ]);
export const MCP_ACTIONS: ReadonlySet<McpCliAction> = new Set([
  "servers",
  "cache",
  "discover",
  "refresh",
  "oauth-authorize",
  "oauth-start",
  "oauth-finish",
  "call-tool",
  "read-resource",
  "get-prompt",
  "usage",
  "lifecycle-hook",
  "cleanup",
  "proxy",
  "broker",
  "presence",
  "serve",
  "connect",
  "integrations",
  "integration-connect",
  "integration-disconnect",
  "detected",
  "detected-connect",
  "detected-pair-request",
  "detected-pair-wait",
  "detected-pair-cancel",
  "recipes",
  "recipe-enable",
  "recipe-disable",
  "tool-changes",
  "tool-change-approve",
  "tool-change-decline",
  "view-records",
]);
export const MCP_ACTIONS_REQUIRING_SERVER: ReadonlySet<McpCliAction> = new Set([
  "discover",
  "refresh",
  "oauth-authorize",
  "oauth-start",
  "oauth-finish",
  "call-tool",
  "read-resource",
  "get-prompt",
  "proxy",
  "integration-connect",
  "integration-disconnect",
  "detected-connect",
  "detected-pair-request",
  "detected-pair-wait",
  "detected-pair-cancel",
  "recipe-enable",
  "recipe-disable",
  "tool-change-approve",
  "tool-change-decline",
]);
export const MCP_ACTIONS_WITH_OPTIONAL_TARGET: ReadonlySet<McpCliAction> =
  new Set(["integration-connect"]);
export const MCP_ACTIONS_REQUIRING_TARGET: ReadonlySet<McpCliAction> = new Set([
  "oauth-finish",
  "call-tool",
  "read-resource",
  "get-prompt",
  "detected-connect",
  "detected-pair-request",
  "detected-pair-wait",
  "detected-pair-cancel",
  "tool-change-approve",
  "tool-change-decline",
]);
export const PROVIDER_SYNC_ACTIONS: ReadonlySet<ProviderSyncCliAction> =
  new Set([
    "plan",
    "enable",
    "status",
    "disable",
    "refresh",
    "doctor",
    "daemon",
  ]);
export const FLEET_ACTIONS: ReadonlySet<FleetCliAction> = new Set([
  "status",
  "settings-export",
  "settings-upload",
  "enroll",
  "enable",
  "disable",
  "reset",
  "service",
]);
export const INSTRUCTION_ACTIONS: ReadonlySet<InstructionCliAction> = new Set([
  "registry-list",
  "validate",
  "resolve",
  "profile-list",
  "profile-show",
  "profile-create",
  "profile-edit",
  "profile-duplicate",
  "profile-delete",
  "assignment-list",
  "assignment-set",
  "assignment-relink",
  "assignment-remove",
  "workspace-list",
  "workspace-configure",
  "workspace-relink",
  "workspace-remove",
  "transfer-export",
  "transfer-import",
  "recovery-status",
  "recovery-restore",
  "recovery-export",
  "recovery-reset",
]);
export const RALPH_ACTIONS: ReadonlySet<RalphCliAction> = new Set([
  "list",
  "snapshot",
  "show",
  "validate",
  "validate-json",
  "delete",
  "save",
  "run",
  "resume",
  "run-detail",
  "runs",
  "log",
  "revisions",
  "restore",
  "create",
  "interview",
  "watches",
]);
export const RALPH_ACTIONS_REQUIRING_SUBJECT: ReadonlySet<RalphCliAction> =
  new Set([
    "show",
    "validate",
    "delete",
    "save",
    "run",
    "resume",
    "run-detail",
    "log",
    "revisions",
    "restore",
  ]);
export const RALPH_GENERATION_MODES: ReadonlySet<RalphCliGenerationMode> =
  new Set(["do-it", "interview"]);
export const RALPH_GENERATION_TARGETS: ReadonlySet<RalphCliGenerationTarget> =
  new Set(["flow", "prompt-block", "refactor"]);
export const RALPH_SCOPES: ReadonlySet<RalphCliScope> = new Set([
  "workspace",
  "user",
]);
export const RALPH_WATCH_ACTIONS: ReadonlySet<RalphWatchCliAction> = new Set([
  "list",
  "create",
  "delete",
  "sync",
  "run",
]);
