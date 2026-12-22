import type {
  ModelProvider,
  AgentCliProvider,
  ReasoningMode,
  RuntimeAgentLimitOverrides,
  RunMode,
  UserApiProvider,
} from "../../core/runtime-contract.generated.js";
import type { TaskDeterministicAction } from "../../core/types.js";

export type CommandName =
  | "live-voice"
  | "run-detection"
  | "commit-message"
  | "skills"
  | "mcp-apps"
  | "knowledge"
  | "research"
  | "update"
  | "run"
  | "chat"
  | "interview"
  | "media-flow-agent"
  | "speech"
  | "ralph"
  | "scheduler"
  | "fleet"
  | "cloud"
  | "mcp"
  | "provider-sync"
  | "set-api"
  | "set-global-memory"
  | "inspect"
  | "instructions"
  | "config"
  | "memory"
  | "tools"
  | "set-default-model"
  | "help";

export type ConfigCliAction =
  | "show"
  | "list"
  | "get"
  | "set"
  | "unset"
  | "edit";

export interface ConfigCliOptions {
  action: ConfigCliAction;
  setting?: string;
  value?: string;
}

export type SchedulerCliAction =
  | "list"
  | "create"
  | "pause"
  | "resume"
  | "delete"
  | "runs"
  | "events"
  | "event"
  | "run-due"
  | "run-all-due"
  | "poll-all"
  | "inspect-ralph"
  | "trigger"
  | "retry"
  | "cancel"
  | "sync-prompts"
  | "service"
  | "service-all";

export type RalphCliAction =
  | "list"
  | "snapshot"
  | "show"
  | "validate"
  | "validate-json"
  | "delete"
  | "save"
  | "run"
  | "resume"
  | "run-detail"
  | "runs"
  | "log"
  | "revisions"
  | "restore"
  | "create"
  | "interview"
  | "watches";
export type RalphCliGenerationMode = "do-it" | "interview";
export type RalphCliGenerationTarget = "flow" | "prompt-block" | "refactor";
export type RalphCliScope = "user" | "workspace";
export type RalphWatchCliAction = "list" | "create" | "delete" | "sync" | "run";

export type McpCliAction =
  | "servers"
  | "cache"
  | "discover"
  | "refresh"
  | "oauth-authorize"
  | "oauth-start"
  | "oauth-finish"
  | "call-tool"
  | "read-resource"
  | "get-prompt"
  | "usage"
  | "lifecycle-hook"
  | "cleanup"
  | "proxy"
  | "broker"
  | "presence"
  | "serve"
  | "connect"
  | "integrations"
  | "integration-connect"
  | "integration-disconnect"
  | "detected"
  | "detected-connect"
  | "detected-pair-request"
  | "detected-pair-wait"
  | "detected-pair-cancel"
  | "recipes"
  | "recipe-enable"
  | "recipe-disable"
  | "tool-changes"
  | "tool-change-approve"
  | "tool-change-decline"
  | "view-records";

export type ProviderSyncCliAction =
  | "plan"
  | "enable"
  | "status"
  | "disable"
  | "refresh"
  | "doctor"
  | "daemon";

export type FleetCliAction =
  | "status"
  | "settings-export"
  | "settings-upload"
  | "enroll"
  | "enable"
  | "disable"
  | "reset"
  | "service";

export interface FleetCliOptions {
  action: FleetCliAction;
  serviceAction?:
    | "run"
    | "install"
    | "uninstall"
    | "start"
    | "stop"
    | "restart"
    | "status"
    | "unit";
  managerUrl?: string;
  enrollmentKey?: string;
  displayName?: string;
}

export type InstructionCliGroup =
  | "registry"
  | "profiles"
  | "assignments"
  | "workspaces"
  | "transfer"
  | "recovery";
export type InstructionCliAction =
  | "registry-list"
  | "validate"
  | "resolve"
  | "profile-list"
  | "profile-show"
  | "profile-create"
  | "profile-edit"
  | "profile-duplicate"
  | "profile-delete"
  | "assignment-list"
  | "assignment-set"
  | "assignment-relink"
  | "assignment-remove"
  | "workspace-list"
  | "workspace-configure"
  | "workspace-relink"
  | "workspace-remove"
  | "transfer-export"
  | "transfer-import"
  | "recovery-status"
  | "recovery-restore"
  | "recovery-export"
  | "recovery-reset";

export interface SchedulerCliOptions {
  action: SchedulerCliAction;
  subject?: string;
  name?: string;
  cron?: string;
  triggers?: string[];
  triggerFilters?: string[];
  triggerRecoveryFilters?: string[];
  triggerFiringMode?: string;
  triggerCooldownMs?: number;
  triggerRepeatMs?: number;
  triggerDebounceMs?: number;
  triggerDedupeKeyTemplate?: string;
  triggerMaxEvents?: number;
  triggerWindowMs?: number;
  intervalMs?: number;
  delayMs?: number;
  runAt?: number;
  timezone?: string;
  schedulerTarget?: "prompt" | "ralph-flow";
  prompt?: string;
  promptFile?: string;
  scheduledRalphFlow?: string;
  scheduledRalphFlowScope?: "workspace" | "user";
  scheduledRalphParams?: string[];
  scheduledRalphRunLogScope?: "workspace" | "user";
  scheduledRalphMaxTransitions?: number;
  scheduledRalphProfile?: "unattended";
  scheduledRalphResumePolicy?: "never" | "recoverable";
  scheduledRalphAllowedRoots?: string[];
  scheduledRalphAllowCommands?: boolean;
  scheduledRalphAllowWrites?: boolean;
  scheduledRalphAllowNetwork?: boolean;
  scheduledRalphAllowMcpTools?: boolean;
  contextPacks?: string[];
  macros?: string[];
  missedRunPolicy?: string;
  missedRunGraceMs?: number;
  retryAttempts?: number;
  retryMinMs?: number;
  retryMaxMs?: number;
  retryFactor?: number;
  retryRandomize?: boolean;
  dedupeKey?: string;
  requestId?: string;
  ttlMs?: number;
  maxDurationMs?: number;
  concurrencyKey?: string;
  concurrencyLimit?: number;
  historyLimit?: number;
  maxCatchUpRuns?: number;
  eventType?: string;
  eventKind?: string;
  eventSource?: string;
  eventPayloadJson?: string;
  eventDedupeKey?: string;
  eventOccurredAt?: number;
  servicePollMs?: number;
  serviceIdleShutdownMs?: number;
  serviceAbandonedRunStaleMs?: number;
  serviceMaxIterations?: number;
  serviceMaxRunsPerTick?: number;
  serviceStartEventType?: string;
  serviceStartEventKind?: string;
  serviceStartEventDedupeKey?: string;
}

export interface RalphCliOptions {
  action: RalphCliAction;
  subject?: string;
  scope?: RalphCliScope;
  name?: string;
  prompt?: string;
  promptFile?: string;
  flowJson?: string;
  flowJsonFile?: string;
  expectedFingerprint?: string;
  existingFlowJson?: string;
  existingFlowJsonFile?: string;
  revision?: string;
  generationMode?: RalphCliGenerationMode;
  target?: RalphCliGenerationTarget;
  params?: string[];
  paramsFile?: string;
  inputJson?: string;
  inputJsonFile?: string;
  retryCurrent?: boolean;
  isolated?: boolean;
  maxRounds?: number;
  maxTransitions?: number;
  instructionBoundaryPolicy?:
    | "require-match"
    | "original-boundary"
    | "new-boundary";
  trace?: boolean;
  watchAction?: RalphWatchCliAction;
  watchJson?: string;
  watchJsonFile?: string;
}

export interface TaskInterviewCliOptions {
  prompt?: string;
  promptFile?: string;
  inputJson?: string;
  inputJsonFile?: string;
  maxRounds?: number;
}

export interface McpCliOptions {
  action: McpCliAction;
  scope?: "user";
  serverId?: string;
  target?: string;
  argumentsJson?: string;
  includeDisabled?: boolean;
  agent?: string;
  phase?: string;
  unusedDays?: number;
  neverUsedDays?: number;
  apply?: boolean;
}

export interface ProviderSyncCliOptions {
  action: ProviderSyncCliAction;
  provider?: AgentCliProvider;
}

export interface InstructionCliOptions {
  action: InstructionCliAction;
  group?: InstructionCliGroup;
  subject?: string;
  secondarySubject?: string;
  name?: string;
  description?: string;
  profileIds?: string[];
  expectedRevision?: number;
  expectedDigest?: string;
  surface?: "api" | "cli";
  includeContent?: boolean;
  includeWorkspaces?: boolean;
  decisionsFile?: string;
  confirmAssignmentRemoval?: boolean;
  ralphFlow?: string;
  ralphFlowScope?: RalphCliScope;
  prompt?: string;
  promptFile?: string;
  path?: string;
  metadataJson?: string;
}

export interface ParsedCliArgs {
  skills?: { request?: unknown; inputJsonFile?: string };
  mcpApps?: { request?: unknown; inputJsonFile?: string };
  liveVoice?: { request?: unknown; inputJsonFile?: string };
  workspaceLibrary?: { request?: unknown; inputJsonFile?: string };
  update?: { check: boolean };
  commitMessage?: { repositoryRoot: string };
  mediaFlowAgent?: { inputJsonFile: string };
  speech?: { inputJsonFile: string };
  command: CommandName;
  helpTopic?: string;
  task?: string;
  config?: ConfigCliOptions;
  memory?: { action: "forget"; scope: "workspace" | "global"; id: string };
  interview?: TaskInterviewCliOptions;
  ralph?: RalphCliOptions;
  scheduler?: SchedulerCliOptions;
  mcp?: McpCliOptions;
  providerSync?: ProviderSyncCliOptions;
  fleet?: FleetCliOptions;
  cloud?:
    | { action: "connect"; origin: string; name?: string }
    | { action: "status" | "request" }
    | { action: "disconnect"; id: string }
    | { action: "run"; id: string; runtime?: string; once: boolean };
  instructions?: InstructionCliOptions;
  mode?: RunMode;
  provider?: UserApiProvider;
  runtimeProvider?: Exclude<ModelProvider, "unconfigured">;
  key?: string;
  model?: string;
  defaultModel?: string;
  reasoning?: ReasoningMode;
  sessionMemoryEnabled?: boolean;
  globalMemoryEnabled?: boolean;
  setGlobalMemoryEnabled?: boolean;
  agentLimits?: RuntimeAgentLimitOverrides;
  conversationContextFile?: string;
  contextPaths?: string[];
  imagePaths?: string[];
  deterministicAction?: TaskDeterministicAction;
  skipFileChangeDetection?: boolean;
  json: boolean;
  verbose: boolean;
  workspaceRoot: string;
}
