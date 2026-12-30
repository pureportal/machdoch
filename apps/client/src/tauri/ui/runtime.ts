import {
  canUseDeviceSettings,
  getRemoteDeviceSettingsPlatform,
  invokeDeviceSettingsCommand,
} from "./device-settings-platform";
import { deviceSettingsCommands } from "@machdoch/fleet-protocol/device-settings";
import { ProviderModelCatalogStore } from "./provider-model-catalog-store";
import { observeDesktopTasks } from "./lib/task-analytics.js";
import {
  taskTimeoutSchema,
  type TaskExecutionTimeoutState,
} from "@machdoch/fleet-protocol/task-thinking";
import {
  composerHistorySelectionSchema,
  productRunningMessageActionSchema,
  type ComposerHistorySelection,
  type ProductRunningMessageAction,
} from "@machdoch/fleet-protocol";
import {
  isMediaPoseMap,
  type MediaPoseMap,
} from "@machdoch/media-studio/core/media/contracts.js";
import {
  contextPackDefinitionSchema,
  contextPackExportSchema,
} from "@machdoch/fleet-protocol/context-pack-contract";
import type {
  SaveSmartContextPackInput,
  SmartContextPackExportPayload,
} from "@machdoch/client-ui/context-packs/model";
import {
  getRemoteWorkspacePlatform,
  invokeWorkspaceTools,
} from "./workspace-management/workspace-platform";
import { encodeWorkspaceFileContent } from "@machdoch/fleet-protocol/workspace";
import type {
  WorkspaceGitCommitDetail,
  WorkspaceGitDiff,
  WorkspaceGitGraph,
  WorkspaceGitGraphScope,
  WorkspacePullRequestOverview,
  WorkspaceGitRepositoryDiscovery,
  WorkspaceGitRepositoriesStatus,
  WorkspaceGitOverview,
  WorkspaceGitOverviewSection,
  WorkspaceGitUntrackedFiles,
  WorkspaceGitAction,
  WorkspaceGitActionOptions,
  WorkspaceGitSummary,
  WorkspaceGitBranchStatus,
  WorkspaceGitBranchSwitchTarget,
  WorkspaceGitBranchSwitchResult,
  WorkspaceEntryKind,
  WorkspaceDirectoryPage,
  WorkspaceFileDocument,
  WorkspaceFileSaveResult,
  WorkspaceShellDiscovery,
  WorkspaceTerminalStarted,
  WorkspaceTerminalEvent,
} from "@machdoch/fleet-protocol/workspace-contract";
export type {
  WorkspaceGitChange,
  WorkspaceGitCommitDetail,
  WorkspaceGitCommitFile,
  WorkspaceGitGraph,
  WorkspaceGitGraphBase,
  WorkspaceGitGraphCommit,
  WorkspaceGitGraphRef,
  WorkspaceGitGraphScope,
  WorkspaceGitPatchKind,
  WorkspaceGitPatch,
  WorkspaceGitDiff,
  WorkspaceGitBranch,
  WorkspaceGitRemote,
  WorkspaceGitCommit,
  WorkspaceGitStash,
  WorkspaceGitWorktree,
  WorkspaceGitOperation,
  WorkspaceGitSummary,
  WorkspacePullRequest,
  WorkspacePullRequestOverview,
  WorkspaceGitRepository,
  WorkspaceGitRepositoryDiscovery,
  WorkspaceGitRepositoryStatus,
  WorkspaceGitRepositoriesStatus,
  WorkspaceGitResetMode,
  WorkspaceGitBranchRepository,
  WorkspaceGitBranchStatus,
  WorkspaceGitBranchSwitchTarget,
  WorkspaceGitBranchSwitchResult,
  WorkspaceGitOverview,
  WorkspaceGitOverviewSection,
  WorkspaceGitUntrackedFiles,
  WorkspaceGitAction,
  WorkspaceGitActionOptions,
  WorkspaceEntryKind,
  WorkspaceDirectoryEntry,
  WorkspaceDirectoryPage,
  WorkspaceFileKind,
  WorkspaceFilePreviewKind,
  WorkspaceFileDocument,
  WorkspaceFileSaveResult,
  WorkspaceShell,
  WorkspaceShellDiscovery,
  WorkspaceTerminalStarted,
  WorkspaceTerminalEvent,
} from "@machdoch/fleet-protocol/workspace-contract";
import { createInstructionMutationArguments } from "@machdoch/fleet-protocol/instruction-command";
import type {
  InstructionRegistryResult,
  InstructionMutationInput,
  InstructionMutationResult,
} from "@machdoch/fleet-protocol/instruction-contract";
export type {
  InstructionProfileView,
  InstructionWorkspaceView,
  InstructionLibraryRecoveryView,
  InstructionRegistryResult,
  InstructionMutationInput,
  InstructionMutationResult,
} from "@machdoch/fleet-protocol/instruction-contract";
import type {
  SchedulerJobStatus,
  SchedulerRunStatus,
  SchedulerRunSource,
  SchedulerScheduleSummary,
  SchedulerCreateScheduleInput,
  SchedulerTriggerSummary,
  SchedulerCreateTriggerInput,
  SchedulerRetrySummary,
  SchedulerQueueSummary,
  SchedulerJobSummary,
  SchedulerRunSummary,
  SchedulerContextPackInput,
  SchedulerRalphFlowPermissionsInput,
  SchedulerRalphFlowInput,
  SchedulerRalphFlowSummary,
  SchedulerCreateJobInput,
  SchedulerListJobsResult,
  SchedulerListRunsResult,
  SchedulerJobActionResult,
  SchedulerRunActionResult,
  SchedulerRunHandle,
  SchedulerEnqueueSummary,
  SchedulerRunDueResult,
  SchedulerRalphVariableReadinessSummary,
  SchedulerRalphReadinessResult,
  SchedulerFleetRunResult,
  SchedulerTriggerResult,
  SchedulerRetryResult,
  SchedulerPromptDefinitionSummary,
  SchedulerPromptSyncResult,
} from "@machdoch/fleet-protocol/scheduler-contract";
export type {
  SchedulerJobStatus,
  SchedulerRunStatus,
  SchedulerRunSource,
  SchedulerMissedRunPolicy,
  SchedulerScheduleSummary,
  SchedulerCreateScheduleInput,
  SchedulerTriggerSummary,
  SchedulerCreateTriggerInput,
  SchedulerRetrySummary,
  SchedulerQueueSummary,
  SchedulerJobSummary,
  SchedulerRunSummary,
  SchedulerContextPackInput,
  SchedulerRalphFlowPermissionsInput,
  SchedulerRalphFlowInput,
  SchedulerRalphFlowSummary,
  SchedulerCreateJobInput,
  SchedulerListJobsResult,
  SchedulerListRunsResult,
  SchedulerJobActionResult,
  SchedulerRunActionResult,
  SchedulerRunHandle,
  SchedulerEnqueueSummary,
  SchedulerRunDueResult,
  SchedulerRalphVariableReadinessSummary,
  SchedulerRalphReadinessResult,
  SchedulerFleetRunResult,
  SchedulerTriggerResult,
  SchedulerRetryResult,
  SchedulerPromptDefinitionSummary,
  SchedulerPromptSyncResult,
} from "@machdoch/fleet-protocol/scheduler-contract";
import type {
  ActiveDesktopTaskSummary,
  RecentDesktopTaskResult,
} from "../../shared/task-run-state.js";
import { getRemoteRalphPlatform } from "./ralph/ralph-platform";
import { getRemoteSchedulerPlatform } from "./scheduler/scheduler-platform";
import { getRemoteInstructionPlatform } from "./instruction-management/instruction-platform";
import * as tauriCore from "@tauri-apps/api/core";
import { invoke as analyticsInvoke } from "./lib/analytics-invoke";
import { VALID_SPEECH_TO_TEXT_PROVIDERS } from "../../core/runtime-contract.generated.js";
import type {
  FleetManagedSettingsDelivery,
  FleetManagedSettingsDocument,
  FleetManagedPrompt,
  ProductAttachment,
  ProductCommandKind,
  WorkspaceCommand,
  ProductMessage,
  ProductSession,
  ProductShell,
} from "@machdoch/fleet-protocol";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { AgentModelImageMediaType } from "@machdoch/model-runtime/types";
import type {
  ConversationMemoryEntry,
  TaskConversationContext,
  TaskDeterministicAction,
  TaskActionOutput,
  TaskExecutionProgress,
  TaskExecutionChangedLineRange,
  TaskExecutionFileChange,
  TaskExecutionResult,
  TaskRunPreview,
} from "../../core/types.js";
import type { ReasoningLesson } from "../../core/reasoning-bank.js";
import { validateTaskDeterministicAction } from "../../core/_helpers/deterministic-action-validation.js";
import {
  getDiscoveredModelCapabilities,
  replaceDiscoveredModelCapabilities,
} from "@machdoch/model-runtime/model-capabilities";
import { normalizeDesktopTaskRunError } from "./desktop-task-error.js";
import { getDevTaskBridge } from "./dev-task-bridge";
import { normalizeMcpConfigSaveError } from "./mcp-config-error.js";
import type { RunMode } from "../../core/runtime-contract.generated.js";
import type { MediaAssetReference } from "@machdoch/media-studio/core/media/contracts.js";
import type {
  RalphGenerationEvent,
  RalphGenerationInterviewSession,
  RalphGenerationInterviewStatus,
} from "../../core/ralph-generation.js";
import type {
  TaskInterviewSession,
  TaskInterviewStatus,
} from "../../core/task-interview.js";
import type {
  RalphFlow,
  RalphFlowDeleteResult,
  RalphFlowScope,
  RalphInputField,
  RalphInputValue,
  RalphFlowRevisionSummary,
  RalphFlowSummary,
  RalphInputResponse,
  RalphRunLogReadResult,
  RalphRunRecord,
  RalphRunSummaryStatus,
  RalphRunResult,
  RalphRunSummary,
  RalphValidationResult,
} from "../../core/ralph.js";
import type { RalphSnapshot } from "../../core/ralph-snapshot.js";
import {
  AGENT_LIMIT_BOUNDS,
  DEFAULT_USER_AGENT_LIMITS_SETTINGS,
  DEFAULT_USER_INTERNAL_TASK_MODEL_SETTINGS,
  DEFAULT_USER_REVIEW_MODEL_SETTINGS,
  DEFAULT_USER_DESKTOP_SETTINGS,
  DEFAULT_USER_WORKSPACE_RUN_SETTINGS,
  DESKTOP_SETTING_BOUNDS,
  MODEL_PROVIDERS,
  REASONING_MODES,
  RUN_MODES,
  USER_API_PROVIDERS,
  USER_AUDIO_AI_PROVIDERS,
  USER_WEB_SEARCH_PROVIDERS,
  VALID_MODEL_PROVIDERS,
  WORKSPACE_RUN_SETTING_BOUNDS,
  isContextWindow,
  isReasoningExecutionMode,
} from "../../core/runtime-contract.generated.js";
import { MAX_GOAL_OBJECTIVE_CHARS } from "@machdoch/fleet-protocol/runtime-options";
import { MAX_TASK_INPUT_BYTES } from "../../shared/task-input-limits.js";
import type {
  WorkspaceRunConfigurationDocument,
  WorkspaceRunInputValues,
  WorkspaceRunLogBatch,
  WorkspaceRunSnapshot,
} from "../../shared/workspace-run.js";
import { THIRD_PARTY_MCP_PRESETS } from "../../core/mcp/presets.js";
import {
  MCP_CONFIG_SCHEMA_VERSION,
  type McpConfigFile,
  type McpOAuthFlowResult,
  type McpServerConfig,
} from "../../core/mcp/types.js";
import type {
  AudioProvider,
  AudioProviderAvailability as SharedAudioProviderAvailability,
  SpeechToTextProviderAvailability as SharedSpeechToTextProviderAvailability,
  RuntimeAgentLimits as SharedRuntimeAgentLimits,
  WorkspaceCompatibilityConfig as SharedRuntimeCompatibilityConfig,
  RuntimeSnapshot as SharedRuntimeSnapshot,
  ReasoningMode as SharedReasoningMode,
  ReasoningExecutionMode as SharedReasoningExecutionMode,
  ContextWindow as SharedContextWindow,
  ReleaseStage as SharedReleaseStage,
  RuntimeWebSearchConfig as SharedRuntimeWebSearchConfig,
  SpeechToTextProvider as SharedSpeechToTextProvider,
  UserAgentLimitsSettings as SharedUserAgentLimitsSettings,
  UserDesktopSettings as SharedUserDesktopSettings,
  UserInternalTaskModelSettings as SharedUserInternalTaskModelSettings,
  UserApiProvider as SharedUserApiProvider,
  UserReviewModelSettings as SharedUserReviewModelSettings,
  UserProviderApiKeys as SharedUserProviderApiKeys,
  UserSpeechToTextSettings as SharedUserSpeechToTextSettings,
  UserWebSearchApiKeys as SharedUserWebSearchApiKeys,
  UserWebSearchProvider,
  UserWebSearchSettings as SharedUserWebSearchSettings,
  UserVoiceSettings as SharedUserVoiceSettings,
  UserWorkspaceRunSettings as SharedUserWorkspaceRunSettings,
  VoiceAiProvider as SharedVoiceAiProvider,
  WebSearchProvider as SharedWebSearchProvider,
  WebSearchProviderAvailability as SharedWebSearchProviderAvailability,
  ProviderAvailability as SharedRuntimeProviderAvailability,
} from "../../core/runtime-contract.generated.js";
import {
  SUPPORTED_PROVIDER_ORDER,
  type ProviderModelCatalogSnapshot,
  type RuntimeProvider,
} from "./model-catalog";
import {
  createMockExecutionFixture,
  createPreviewFixture,
} from "./preview/fixtures";
import {
  createPreviewWorkspaceEntry,
  discoverPreviewWorkspaceShells,
  listPreviewWorkspaceDirectory,
  readPreviewWorkspaceFile,
  renamePreviewWorkspaceEntry,
  resolvePreviewWorkspaceFileSource,
  savePreviewWorkspaceFile,
  startPreviewWorkspaceTerminal,
  stopPreviewWorkspaceTerminal,
  stopPreviewWorkspaceTerminals,
  writePreviewWorkspaceTerminal,
} from "./workspace-management/workspace-preview-runtime";
import {
  discoverPreviewWorkspaceGitRepositories,
  loadPreviewWorkspaceGitBranchStatus,
  loadPreviewWorkspaceGitRepositoriesStatus,
  loadPreviewWorkspaceGitCommit,
  loadPreviewWorkspaceGitDiff,
  loadPreviewWorkspaceGitFingerprint,
  loadPreviewWorkspaceGitGraph,
  loadPreviewWorkspaceGitOverview,
  loadPreviewWorkspaceGitSummary,
  loadPreviewWorkspacePullRequests,
  runPreviewWorkspaceGitAction,
  switchPreviewWorkspaceGitBranches,
} from "./workspace-management/workspace-preview-git";
import { searchPreviewCloudIssues } from "./workspace-management/workspace-preview-git-reads";
import {
  listPreviewInstructions,
  mutatePreviewInstructions,
} from "./instruction-management/instruction-preview-library";
import {
  loadPreviewWorkspaceRunDocument,
  loadPreviewWorkspaceRunSnapshot,
  precheckPreviewWorkspaceRunJson,
  runPreviewWorkspaceRunAction,
  savePreviewWorkspaceRunDocument,
} from "./workspace-management/workspace-preview-run";

export type UserApiKeyProvider = SharedUserApiProvider;

export type WebSearchProvider = SharedWebSearchProvider;

export type VoiceAiProvider = SharedVoiceAiProvider;

export type SpeechToTextProvider = SharedSpeechToTextProvider;

export type UserWebSearchApiKeyProvider = UserWebSearchProvider;

export type UserVoiceAiProvider = AudioProvider;

export type UserSpeechToTextProvider = Exclude<SpeechToTextProvider, "none">;

export const MAIN_WINDOW_LABEL = "main";
export const QUICK_VOICE_WINDOW_LABEL = "quick-voice";
export const TRAY_MENU_WINDOW_LABEL = "tray-menu";
export const DESKTOP_SETTINGS_CHANGED_EVENT =
  "machdoch://desktop-settings-changed";
export const USER_SETTINGS_CHANGED_EVENT = "machdoch://user-settings-changed";
export const QUICK_VOICE_START_EVENT = "machdoch://quick-voice-start";
export const OPEN_QUICK_CHAT_EVENT = "machdoch://open-quick-chat";
export const FILE_MANAGER_INVOCATION_EVENT =
  "machdoch://file-manager-invocation";

export const USER_API_KEY_PROVIDER_ORDER: UserApiKeyProvider[] = [
  ...USER_API_PROVIDERS,
];

export const USER_API_KEY_PROVIDER_LABELS: Record<UserApiKeyProvider, string> =
  {
    openai: "OpenAI",
    anthropic: "Anthropic",
    google: "Google",
    langdock: "Langdock",
    quiver: "Quiver",
    recraft: "Recraft",
  };

export const getUserApiKeyProviderLabel = (
  provider: UserApiKeyProvider,
): string => USER_API_KEY_PROVIDER_LABELS[provider];

export const USER_VOICE_AI_PROVIDER_ORDER: UserVoiceAiProvider[] = [
  ...USER_AUDIO_AI_PROVIDERS,
];

import { isLocalSpeechProvider } from "../../shared/local-speech";

export const USER_SPEECH_TO_TEXT_PROVIDER_ORDER: UserSpeechToTextProvider[] = [
  ...VALID_SPEECH_TO_TEXT_PROVIDERS.filter((provider) => provider !== "none"),
];

export {
  isLocalSpeechProvider,
  speechProviderLabel,
} from "../../shared/local-speech";

export const USER_API_KEY_PROVIDER_PORTAL_URLS: Record<
  UserApiKeyProvider,
  string
> = {
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://platform.claude.com/settings/keys",
  google: "https://aistudio.google.com/app/apikey",
  langdock: "https://app.langdock.com",
  quiver: "https://app.quiver.ai",
  recraft: "https://www.recraft.ai/profile/api",
};

export const USER_WEB_SEARCH_PROVIDER_ORDER: UserWebSearchApiKeyProvider[] = [
  ...USER_WEB_SEARCH_PROVIDERS,
];

export const MCP_PRESET_SUMMARIES: readonly McpPresetSummary[] =
  THIRD_PARTY_MCP_PRESETS.map((preset) => ({
    id: preset.id,
    title: preset.title,
    description: preset.description,
    serverId: preset.server.id,
    serverTitle: preset.server.title ?? preset.server.id,
  }));

export type UserProviderApiKeys = SharedUserProviderApiKeys;

export type UserWebSearchApiKeys = SharedUserWebSearchApiKeys;

export type RuntimeProviderAvailability = SharedRuntimeProviderAvailability;

export type WebSearchProviderAvailability = SharedWebSearchProviderAvailability;

export type VoiceProviderAvailability = SharedAudioProviderAvailability;

export type SpeechToTextProviderAvailability =
  SharedSpeechToTextProviderAvailability;

export type RuntimeWebSearchConfig = SharedRuntimeWebSearchConfig;

export type UserWebSearchSettings = SharedUserWebSearchSettings;

export type UserVoiceSettings = SharedUserVoiceSettings;

export type UserSpeechToTextSettings = SharedUserSpeechToTextSettings;

export interface UserMemorySettings {
  globalEnabled: boolean;
  workspaceDefaultEnabled?: boolean;
  entries: ConversationMemoryEntry[];
}

export type UserAgentLimitsSettings = SharedUserAgentLimitsSettings;

export type UserReviewModelSettings = SharedUserReviewModelSettings;

export type UserInternalTaskModelSettings = SharedUserInternalTaskModelSettings;

export type UserDesktopSettings = SharedUserDesktopSettings;

export type UserWorkspaceRunSettings = SharedUserWorkspaceRunSettings;

export type McpConfigScope = "user" | "workspace";

export interface McpConfigDocument {
  scope: McpConfigScope;
  path: string;
  exists: boolean;
  raw: string;
}

export interface McpPresetSummary {
  id: string;
  title: string;
  description: string;
  serverId: string;
  serverTitle: string;
}

export interface DroppedPathEntry {
  path: string;
  kind: "directory" | "file" | "other" | string;
  name: string;
  parent?: string;
}

export interface DroppedPathsResolution {
  entries: DroppedPathEntry[];
  workspaceRoot: string | null;
}

export type FileManagerInvocation =
  | { kind: "folder"; path: string }
  | { kind: "files"; paths: string[] };

export interface FileManagerInvocationRoute {
  destination: "chat" | "workspace-management";
  workspaceRoot: string | null;
  attachmentPaths: string[];
}

export interface ClipboardImageAttachmentInput {
  blob: Blob;
  mediaType?: AgentModelImageMediaType;
  fileName?: string;
}

export interface FilePreviewReadResult {
  content: string;
  bytesRead: number;
  maxBytes: number;
  truncated: boolean;
  lossy: boolean;
}

export interface TranscribedSpeechText {
  provider: UserSpeechToTextProvider;
  text: string;
  mimeType: string;
  detectedLanguage?: string;
}

export type RuntimeCompatibilityConfig = SharedRuntimeCompatibilityConfig;

export type RuntimeAgentLimits = SharedRuntimeAgentLimits;

export type RuntimeSnapshot = SharedRuntimeSnapshot;

export type ReasoningMode = SharedReasoningMode;
export type ReasoningExecutionMode = SharedReasoningExecutionMode;
export type ContextWindow = SharedContextWindow;
export type ReleaseStage = SharedReleaseStage;

export const REASONING_MODE_ORDER: readonly ReasoningMode[] = [
  ...REASONING_MODES,
];

export interface DesktopTaskRunResponse {
  execution: TaskExecutionResult;
  preview?: TaskRunPreview;
}

export interface TaskFileChangePage {
  files: TaskExecutionFileChange[];
  nextCursor?: number;
}

export interface TaskFileChangeHunkPage {
  ranges: TaskExecutionChangedLineRange[];
  nextCursor?: number;
}

export interface DesktopTaskProgressEvent {
  taskId: string;
  progress: TaskExecutionProgress;
  timestamp: number;
}

export interface FleetConnectionStatus {
  enabled: boolean;
  phase: "disabled" | "connecting" | "connected" | "error";
  managerUrl?: string;
  managerId?: string;
  instanceId?: string;
  displayName?: string;
  lastError?: string;
  settingsSync?: FleetManagedSettingsSyncStatus;
}

export interface FleetManagedSettingsSyncStatus {
  phase: "syncing" | "applied" | "error";
  profileId?: string;
  profileName?: string;
  revision?: number;
  /** Assigned profiles, highest priority first. */
  layers?: Array<{ profileId: string; name: string; revision: number }>;
  /** Items that could not be applied as delivered. */
  warnings?: string[];
  snapshotCapturedAt?: number;
  lastAttemptAt: number;
  lastAppliedAt?: number;
  lastError?: string;
}

export interface FleetSettingsSnapshotStatus {
  requested: boolean;
  capturedAt: number | null;
}

export type FleetSettingsProposal =
  | {
      kind: "instruction";
      item: FleetManagedSettingsDocument["instructions"][number];
      note?: string;
    }
  | {
      kind: "contextPack";
      item: FleetManagedSettingsDocument["contextPacks"][number];
      note?: string;
    }
  | {
      kind: "prompt";
      item: FleetManagedSettingsDocument["prompts"][number];
      note?: string;
    }
  | {
      kind: "mcpServer";
      item: NonNullable<FleetManagedSettingsDocument["mcpServers"]>[number];
      note?: string;
    };

export type FleetControlCommandKind = Exclude<
  ProductCommandKind,
  WorkspaceCommand["kind"]
>;

export interface FleetControlCommandEvent {
  commandId: string;
  kind: FleetControlCommandKind;
  taskId?: string;
  sessionId?: string;
  specialKind?: "pose";
  poseScene?: MediaPoseMap;
  history?: ComposerHistorySelection;
  prompt?: string;
  goalObjective?: string;
  iterationCount?: number;
  iterationMode?: "repeat-prompt" | "continue" | "repeat-prompt-and-continue";
  runningAction?: ProductRunningMessageAction;
  direction?: -1 | 1;
  targetIndex?: number;
  variableValues?: Record<string, string>;
  contextPack?: SaveSmartContextPackInput;
  importedContextPacks?: SmartContextPackExportPayload;
  paths?: string[];
  title?: string;
  tags?: string[];
  provider?: string;
  model?: string;
  modelId?: string;
  mode?: string;
  reasoning?: string;
  promptEnhancementMode?: string;
  workspace?: string;
  destinationWorkspace?: string;
  branch?: string;
  enabled?: boolean;
  memoryId?: string;
  attachmentId?: string;
  contextPackId?: string;
  messageId?: string;
  targetSessionId?: string;
  runId?: string;
  flowId?: string;
  scope?: "workspace" | "user" | "global";
  parameters?: Record<string, string>;
  maxTransitions?: number;
  target?: "image" | "svg";
  aspectRatio?: "1:1" | "4:5" | "16:9" | "9:16";
  outputCount?: number;
  outputFormat?: "png" | "jpeg" | "webp" | "svg";
  transparentBackground?: boolean;
  createdAt: number;
}

export type FleetShellAttachmentSnapshot = ProductAttachment;

export type FleetShellSessionSnapshot = ProductSession;

export type FleetShellTraceEntrySnapshot = NonNullable<
  ProductMessage["source"]
>["entries"][number];

export type FleetShellMessageSourceSnapshot = NonNullable<
  ProductMessage["source"]
>;

export type FleetShellMessageActionsSnapshot = ProductMessage["actions"];

export type FleetShellMessageSnapshot = ProductMessage;

export type FleetShellComposerSnapshot = NonNullable<ProductShell["composer"]>;

export type FleetShellProviderStatusSnapshot = NonNullable<
  ProductShell["runtime"]
>["providerStatuses"][number];

export type FleetShellRuntimeCapabilitySnapshot = NonNullable<
  NonNullable<ProductShell["runtime"]>["uiControl"]
>;

export type FleetShellRuntimeSnapshot = NonNullable<ProductShell["runtime"]>;

export type FleetShellSchedulerJobSnapshot = NonNullable<
  ProductShell["scheduler"]
>["jobs"][number];

export type FleetShellSchedulerRunSnapshot = NonNullable<
  ProductShell["scheduler"]
>["runs"][number];

export type FleetShellSchedulerSnapshot = NonNullable<
  ProductShell["scheduler"]
>;

export type FleetShellRalphSnapshot = NonNullable<ProductShell["ralph"]>;

export type FleetShellContextPackSnapshot =
  ProductShell["contextPacks"][number];

export type FleetShellVoiceSnapshot = NonNullable<ProductShell["voice"]>;

export type FleetShellQuickTaskSnapshot = NonNullable<
  ProductShell["quickTask"]
>;

export type FleetShellMediaSnapshot = NonNullable<ProductShell["media"]>;

export type FleetControlShellSnapshot = ProductShell;

export interface McpCommandDiscoveryResult {
  workspaceRoot: string;
  discovery: unknown;
  cachePath?: string | null;
}

export interface McpCommandServersResult {
  workspaceRoot: string;
  defaults?: unknown;
  paths?: unknown;
  servers: unknown[];
}

export interface McpCommandCacheResult {
  workspaceRoot: string;
  cachePath?: string;
  servers: Record<string, unknown>;
}

export interface McpCommandOAuthResult {
  workspaceRoot: string;
  result: McpOAuthFlowResult;
}

export interface ProviderSyncTargetStatus {
  provider: "codex-cli" | "claude-cli" | "copilot-cli";
  scope: "user" | "workspace";
  state:
    | "unseen"
    | "not-installed"
    | "planning"
    | "writing"
    | "filesystem-current"
    | "provider-current"
    | "degraded";
  targetPaths: string[];
  bundleDigest?: string;
  updatedAt: string;
  warnings: string[];
  error?: string;
}

export interface ProviderSyncStatus {
  schemaVersion: 1;
  enabled: boolean;
  daemon: {
    running: boolean;
    pid?: number;
    autostartInstalled: boolean;
    autostartPath?: string;
  };
  workspaceRoot: string;
  lastAttemptedAt?: string;
  lastReconciledAt?: string;
  error?: string;
  targets: ProviderSyncTargetStatus[];
}

export interface RalphListFlowsResult {
  workspaceRoot: string;
  scope?: RalphFlowScope;
  flows: RalphFlowSummary[];
}

export interface RalphFlowResult {
  path: string;
  scope?: RalphFlowScope;
  flow: RalphFlow;
}

export interface RalphValidateFlowResult {
  path: string;
  scope?: RalphFlowScope;
  validation: RalphValidationResult;
}

export interface RalphListFlowRevisionsResult {
  flow: string;
  scope?: RalphFlowScope;
  revisions: RalphFlowRevisionSummary[];
}

export interface RalphCreateFlowInput {
  name?: string;
  scope?: RalphFlowScope;
  prompt: string;
  maxRounds?: number;
  existingFlow?: RalphFlow;
  expectedFingerprint?: string;
  target?: "flow" | "prompt-block" | "refactor";
  generationMode?: "do-it" | "interview";
  mode?: RunMode;
  provider?: RuntimeProvider;
  model?: string;
  reasoning?: RuntimeSnapshot["reasoning"];
  taskId?: string;
  maxTransitions?: number;
}

export interface RalphCreateFlowResult {
  generationRunId?: string | null;
  status: "created" | "blocked";
  flowPath: string;
  generationLogPath?: string | null;
  traceLogPath?: string | null;
  rounds: number;
  validation: RalphValidationResult;
  summary: string;
  flow: RalphFlow | null;
  events?: RalphGenerationEvent[];
  generatorResults?: Array<
    Pick<TaskExecutionResult, "status" | "summary" | "reason" | "executedTools">
  >;
  validatorResults?: Array<
    Pick<TaskExecutionResult, "status" | "summary" | "reason" | "executedTools">
  >;
}

export interface RalphGenerationInterviewInput {
  name?: string;
  scope?: RalphFlowScope;
  prompt: string;
  maxTurns?: number;
  existingFlow?: RalphFlow;
  target?: "flow" | "prompt-block" | "refactor";
  session?: RalphGenerationInterviewSession;
  answers?: Record<string, RalphInputValue>;
  answerComments?: Record<string, string>;
  mode?: RunMode;
  provider?: RuntimeProvider;
  model?: string;
  reasoning?: RuntimeSnapshot["reasoning"];
  taskId?: string;
}

export interface RalphGenerationInterviewResult {
  status: RalphGenerationInterviewStatus;
  session: RalphGenerationInterviewSession;
  fields: RalphInputField[];
  summary: string;
  finalPrompt?: string | null;
  provider?: string | null;
  model?: string | null;
  result?: Pick<
    TaskExecutionResult,
    "status" | "summary" | "reason" | "executedTools"
  > | null;
}

export interface TaskInterviewInput {
  prompt: string;
  maxTurns?: number;
  session?: TaskInterviewSession;
  contextNotes?: string[];
  answers?: Record<string, RalphInputValue>;
  answerComments?: Record<string, string>;
  mode?: RunMode;
  provider?: RuntimeProvider;
  model?: string;
  reasoning?: RuntimeSnapshot["reasoning"];
  taskId: string;
  sessionId: string;
}

export interface TaskInterviewResult {
  status: TaskInterviewStatus;
  session: TaskInterviewSession;
  fields: RalphInputField[];
  summary: string;
  finalPrompt?: string | null;
  provider?: string | null;
  model?: string | null;
  result?: Pick<
    TaskExecutionResult,
    "status" | "summary" | "reason" | "executedTools"
  > | null;
}

export interface RalphSaveFlowInput {
  flow: RalphFlow;
  scope?: RalphFlowScope;
  expectedFingerprint?: string;
}

export interface RalphSaveFlowResult {
  path: string;
  flow: RalphFlow;
  validation: RalphValidationResult;
}

export type RalphDeleteFlowResult = RalphFlowDeleteResult;

export interface RalphRestoreFlowRevisionInput {
  name: string;
  revision: string;
  scope?: RalphFlowScope;
  expectedFingerprint?: string;
}

export interface RalphRestoreFlowRevisionResult {
  path: string;
  flow: RalphFlow;
  validation: RalphValidationResult;
  revision: RalphFlowRevisionSummary;
}

export interface RalphRunFlowInput {
  name: string;
  isolated?: boolean;
  scope?: RalphFlowScope;
  params?: Record<string, string>;
  mode?: RunMode;
  provider?: RuntimeProvider;
  model?: string;
  reasoning?: RuntimeSnapshot["reasoning"];
  taskId?: string;
  maxTransitions?: number;
}

export interface RalphRunFlowResult {
  run: RalphRunResult;
  runLogPath?: string;
  runRecordPath?: string;
  traceLogPath?: string;
}

export interface RalphResumeRunInput {
  runId: string;
  inputResponse?: RalphInputResponse;
  retryCurrent?: boolean;
  scope?: RalphFlowScope;
  mode?: RunMode;
  provider?: RuntimeProvider;
  model?: string;
  reasoning?: RuntimeSnapshot["reasoning"];
  taskId?: string;
  maxTransitions?: number;
}

export interface RalphListRunsResult {
  runs: RalphRunSummary[];
}

export interface RalphRunDetailResult {
  scope?: RalphFlowScope;
  path: string;
  record: RalphRunRecord;
  effectiveStatus: RalphRunSummaryStatus;
}

export type RalphRunLogResult = RalphRunLogReadResult;

export type {
  ActiveDesktopTaskSummary,
  RecentDesktopTaskOutcome,
  RecentDesktopTaskResult,
} from "../../shared/task-run-state.js";

const DEFAULT_MOCK_WORKSPACE_ROOT = "/mock/home/path";
const DESKTOP_TASK_PROGRESS_EVENT = "desktop-task-progress";
const FLEET_CONTROL_COMMAND_EVENT = "fleet-control-command";
const FLEET_CONTROL_COMMAND_KINDS = [
  "cancel",
  "retry",
  "continue",
  "submit-message",
  "edit-message",
  "restore-prompt-history",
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
  "create-session",
  "open-quick-chat",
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
  "set-session-model",
  "refresh-provider-models",
  "set-session-mode",
  "set-adaptive-controller",
  "set-parallel-agent-mode",
  "set-goal-mode",
  "set-session-reasoning",
  "set-session-context-window",
  "set-session-workspace",
  "add-workspace",
  "remove-workspace",
  "relink-workspace",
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
  "save-context-pack",
  "import-context-packs",
  "delete-context-pack",
  "save-message-context-pack",
  "speak-message",
  "share-message",
  "stop-speaking",
  "set-auto-speak",
  "set-speech-input-recording",
  "ralph-run",
  "ralph-resume-run",
  "generate-media",
  "cancel-media-run",
] as const satisfies ReadonlyArray<FleetControlCommandKind>;
const FLEET_CONTROL_RUN_MODES = ["ask", "machdoch"] as const;
const SCHEDULER_JOB_STATUSES = [
  "active",
  "paused",
  "completed",
  "deleted",
] as const satisfies ReadonlyArray<SchedulerJobStatus>;
const SCHEDULER_RUN_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "timed_out",
  "expired",
  "skipped",
] as const satisfies ReadonlyArray<SchedulerRunStatus>;
const SCHEDULER_RUN_SOURCES = [
  "schedule",
  "manual",
  "manual-retry",
  "event",
] as const satisfies ReadonlyArray<SchedulerRunSource>;
const CLIPBOARD_IMAGE_EXTENSION_BY_MEDIA_TYPE: Record<
  AgentModelImageMediaType,
  string
> = {
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const TASK_EXECUTION_PROGRESS_STATES = [
  "starting",
  "resolving-context",
  "checking-inputs",
  "checking-tools",
  "planning",
  "executing",
  "verifying",
  "monitoring",
  "planned",
  "completed",
  "blocked",
  "unsupported",
  "cancelled",
] as const satisfies ReadonlyArray<TaskExecutionProgress["state"]>;
const TASK_EXECUTION_SECTION_AUDIENCES = [
  "user",
  "internal",
] as const satisfies ReadonlyArray<
  NonNullable<TaskExecutionProgress["outputSections"][number]["audience"]>
>;
const TASK_EXECUTION_SECTION_TONES = [
  "neutral",
  "info",
  "success",
  "warning",
  "danger",
] as const satisfies ReadonlyArray<
  NonNullable<TaskExecutionProgress["outputSections"][number]["tone"]>
>;
const TASK_ACTION_OUTPUT_STREAMS = [
  "stdout",
  "stderr",
] as const satisfies ReadonlyArray<TaskActionOutput["stream"]>;
const MODEL_STREAM_KINDS = [
  "assistant",
  "tool-call",
  "reasoning",
  "status",
  "tool-result",
] as const satisfies ReadonlyArray<
  NonNullable<TaskExecutionProgress["modelStream"]>["kind"]
>;
const TASK_TIMELINE_EVENT_KINDS = [
  "state",
  "agent",
  "model-call",
  "tool-call",
  "retry",
  "validator",
  "output",
] as const satisfies ReadonlyArray<
  NonNullable<TaskExecutionProgress["timelineEvent"]>["kind"]
>;
const TASK_TIMELINE_EVENT_PHASES = [
  "started",
  "streaming",
  "completed",
  "failed",
  "skipped",
  "usage",
  "passed",
  "requested-continuation",
  "rejected",
] as const satisfies ReadonlyArray<
  NonNullable<TaskExecutionProgress["timelineEvent"]>["phase"]
>;
const TASK_TIMELINE_EVENT_TONES = [
  "neutral",
  "info",
  "success",
  "warning",
  "danger",
] as const satisfies ReadonlyArray<
  NonNullable<TaskExecutionProgress["timelineEvent"]>["tone"]
>;

const canListenToDesktopTaskProgress = (): boolean => {
  const importMeta = import.meta as ImportMeta & {
    env?: { MODE?: string };
  };

  return tauriCore.isTauri() || importMeta.env?.MODE === "test";
};

const canInvokeTauriCommands = (): boolean => {
  return tauriCore.isTauri() && typeof tauriCore.invoke === "function";
};

const canConvertTauriFileSources = (): boolean => {
  return tauriCore.isTauri() && typeof tauriCore.convertFileSrc === "function";
};

const canEmitTauriWindowEvents = (): boolean => {
  if (typeof window === "undefined") {
    return false;
  }

  return tauriCore.isTauri() && "__TAURI_INTERNALS__" in window;
};

const normalizeWorkspaceRoot = (
  workspaceRoot: string | null | undefined,
): string | null => {
  const normalizedWorkspaceRoot = workspaceRoot?.trim();

  return normalizedWorkspaceRoot ? normalizedWorkspaceRoot : null;
};

const WINDOWS_NAMESPACED_PATH_PREFIX_PATTERN = /^\\\\[?.]\\/u;
const WINDOWS_NAMESPACED_UNC_PATH_PREFIX_PATTERN = /^\\\\[?.]\\UNC\\/iu;

const isWindowsDriveAbsolutePath = (path: string): boolean =>
  /^[a-zA-Z]:[\\/]/u.test(path);

const normalizeLocalFileSourcePath = (path: string): string => {
  const normalizedPath = path.trim();
  const uncPrefixMatch =
    WINDOWS_NAMESPACED_UNC_PATH_PREFIX_PATTERN.exec(normalizedPath);

  if (uncPrefixMatch) {
    return `\\\\${normalizedPath.slice(uncPrefixMatch[0].length)}`;
  }

  const namespacePrefixMatch =
    WINDOWS_NAMESPACED_PATH_PREFIX_PATTERN.exec(normalizedPath);

  if (!namespacePrefixMatch) {
    return normalizedPath;
  }

  const pathWithoutPrefix = normalizedPath.slice(
    namespacePrefixMatch[0].length,
  );

  if (isWindowsDriveAbsolutePath(pathWithoutPrefix)) {
    return pathWithoutPrefix;
  }

  return normalizedPath;
};

const isRuntimeRunMode = (mode: string): mode is RuntimeSnapshot["mode"] => {
  return RUN_MODES.includes(mode as RuntimeSnapshot["mode"]);
};

const isRuntimeReasoningMode = (
  reasoning: string,
): reasoning is RuntimeSnapshot["reasoning"] => {
  return REASONING_MODES.includes(reasoning as RuntimeSnapshot["reasoning"]);
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isTimelineMetadataValue = (value: unknown): boolean => {
  return (
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
};

const isTaskExecutionTokenUsage = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false;
  }

  return [
    value.inputTokens,
    value.outputTokens,
    value.totalTokens,
    value.cachedInputTokens,
    value.cacheReadInputTokens,
    value.cacheWriteInputTokens,
    value.toolUseInputTokens,
    value.reasoningTokens,
  ].every(
    (entry) =>
      entry === undefined ||
      (typeof entry === "number" && Number.isFinite(entry) && entry >= 0),
  );
};

const isTaskExecutionTimelineEvent = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false;
  }

  return (
    TASK_TIMELINE_EVENT_KINDS.includes(
      value.kind as NonNullable<TaskExecutionProgress["timelineEvent"]>["kind"],
    ) &&
    TASK_TIMELINE_EVENT_PHASES.includes(
      value.phase as NonNullable<
        TaskExecutionProgress["timelineEvent"]
      >["phase"],
    ) &&
    typeof value.label === "string" &&
    (value.detail === undefined || typeof value.detail === "string") &&
    (value.tone === undefined ||
      TASK_TIMELINE_EVENT_TONES.includes(
        value.tone as NonNullable<
          Exclude<TaskExecutionProgress["timelineEvent"], undefined>["tone"]
        >,
      )) &&
    (value.provider === undefined ||
      MODEL_PROVIDERS.includes(
        value.provider as (typeof MODEL_PROVIDERS)[number],
      )) &&
    (value.model === undefined || typeof value.model === "string") &&
    (value.toolName === undefined || typeof value.toolName === "string") &&
    (value.callId === undefined || typeof value.callId === "string") &&
    (value.stream === undefined ||
      TASK_ACTION_OUTPUT_STREAMS.includes(
        value.stream as TaskActionOutput["stream"],
      )) &&
    (value.tokenUsage === undefined ||
      isTaskExecutionTokenUsage(value.tokenUsage)) &&
    (value.metadata === undefined ||
      (isRecord(value.metadata) &&
        Object.values(value.metadata).every(isTimelineMetadataValue)))
  );
};

const isTaskExecutionProgress = (
  value: unknown,
): value is TaskExecutionProgress => {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.task === "string" &&
    RUN_MODES.includes(value.mode as RuntimeSnapshot["mode"]) &&
    TASK_EXECUTION_PROGRESS_STATES.includes(
      value.state as TaskExecutionProgress["state"],
    ) &&
    typeof value.message === "string" &&
    Array.isArray(value.executedTools) &&
    value.executedTools.every((tool) => typeof tool === "string") &&
    Array.isArray(value.outputSections) &&
    value.outputSections.every((section) => {
      if (!isRecord(section)) {
        return false;
      }

      return (
        typeof section.title === "string" &&
        Array.isArray(section.lines) &&
        section.lines.every((line) => typeof line === "string") &&
        (section.audience === undefined ||
          TASK_EXECUTION_SECTION_AUDIENCES.includes(
            section.audience as NonNullable<
              TaskExecutionProgress["outputSections"][number]["audience"]
            >,
          )) &&
        (section.tone === undefined ||
          TASK_EXECUTION_SECTION_TONES.includes(
            section.tone as NonNullable<
              TaskExecutionProgress["outputSections"][number]["tone"]
            >,
          ))
      );
    }) &&
    typeof value.cancellable === "boolean" &&
    (value.reason === undefined || typeof value.reason === "string") &&
    (value.assistantText === undefined ||
      typeof value.assistantText === "string") &&
    (value.timeout === undefined ||
      (isRecord(value.timeout) &&
        typeof value.timeout.startedAt === "number" &&
        Number.isFinite(value.timeout.startedAt) &&
        typeof value.timeout.lastActivityAt === "number" &&
        Number.isFinite(value.timeout.lastActivityAt) &&
        value.timeout.lastActivityAt >= value.timeout.startedAt &&
        (value.timeout.idleTimeoutMs === null ||
          (typeof value.timeout.idleTimeoutMs === "number" &&
            Number.isFinite(value.timeout.idleTimeoutMs) &&
            value.timeout.idleTimeoutMs > 0)) &&
        (value.timeout.absoluteTimeoutMs === null ||
          (typeof value.timeout.absoluteTimeoutMs === "number" &&
            Number.isFinite(value.timeout.absoluteTimeoutMs) &&
            value.timeout.absoluteTimeoutMs > 0)))) &&
    (value.modelStream === undefined ||
      (isRecord(value.modelStream) &&
        MODEL_STREAM_KINDS.includes(
          value.modelStream.kind as NonNullable<
            TaskExecutionProgress["modelStream"]
          >["kind"],
        ) &&
        typeof value.modelStream.label === "string" &&
        typeof value.modelStream.content === "string" &&
        (value.modelStream.complete === undefined ||
          typeof value.modelStream.complete === "boolean"))) &&
    (value.actionOutput === undefined ||
      (isRecord(value.actionOutput) &&
        typeof value.actionOutput.toolName === "string" &&
        TASK_ACTION_OUTPUT_STREAMS.includes(
          value.actionOutput.stream as TaskActionOutput["stream"],
        ) &&
        typeof value.actionOutput.chunk === "string")) &&
    (value.timelineEvent === undefined ||
      isTaskExecutionTimelineEvent(value.timelineEvent))
  );
};

const isDesktopTaskProgressEvent = (
  value: unknown,
): value is DesktopTaskProgressEvent => {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.taskId === "string" &&
    typeof value.timestamp === "number" &&
    Number.isFinite(value.timestamp) &&
    isTaskExecutionProgress(value.progress)
  );
};

const normalizeNullableStringField = (value: unknown): string | null => {
  if (value === null || value === undefined) {
    return null;
  }

  return typeof value === "string" ? value : null;
};

const normalizeNullableNumberField = (value: unknown): number | null => {
  if (value === null || value === undefined) {
    return null;
  }

  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const isNullableStringPayloadField = (value: unknown): boolean => {
  return value === null || value === undefined || typeof value === "string";
};

const isNullableNumberPayloadField = (value: unknown): boolean => {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "number" && Number.isFinite(value))
  );
};

const isFleetControlCommandEvent = (
  value: unknown,
): value is FleetControlCommandEvent => {
  return (
    isRecord(value) &&
    typeof value.commandId === "string" &&
    FLEET_CONTROL_COMMAND_KINDS.includes(
      value.kind as FleetControlCommandKind,
    ) &&
    (value.taskId === undefined || typeof value.taskId === "string") &&
    (value.sessionId === undefined || typeof value.sessionId === "string") &&
    (value.specialKind === undefined ||
      (value.kind === "create-session" && value.specialKind === "pose")) &&
    (value.poseScene === undefined ||
      (value.kind === "create-session" &&
        value.specialKind === "pose" &&
        isMediaPoseMap(value.poseScene))) &&
    (value.prompt === undefined || typeof value.prompt === "string") &&
    (value.history === undefined ||
      composerHistorySelectionSchema.safeParse(value.history).success) &&
    (value.kind !== "restore-prompt-history" ||
      (value.history !== undefined && typeof value.prompt === "string")) &&
    (value.goalObjective === undefined ||
      (typeof value.goalObjective === "string" &&
        value.goalObjective.trim().length > 0 &&
        value.goalObjective.trim().length <= MAX_GOAL_OBJECTIVE_CHARS)) &&
    (value.iterationCount === undefined ||
      (Number.isInteger(value.iterationCount) &&
        Number(value.iterationCount) >= 1 &&
        Number(value.iterationCount) <= 20)) &&
    (value.iterationMode === undefined ||
      ["repeat-prompt", "continue", "repeat-prompt-and-continue"].includes(
        String(value.iterationMode),
      )) &&
    (value.runningAction === undefined ||
      productRunningMessageActionSchema.safeParse(value.runningAction)
        .success) &&
    (value.direction === undefined ||
      value.direction === -1 ||
      value.direction === 1) &&
    (value.targetIndex === undefined ||
      (Number.isInteger(value.targetIndex) &&
        Number(value.targetIndex) >= 0 &&
        Number(value.targetIndex) <= 511)) &&
    (value.paths === undefined ||
      (Array.isArray(value.paths) &&
        value.paths.length > 0 &&
        value.paths.length <= 64 &&
        value.paths.every(
          (path) =>
            typeof path === "string" &&
            path.length > 0 &&
            path.length <= 2048 &&
            !path.includes("\0"),
        ))) &&
    (value.variableValues === undefined ||
      (isRecord(value.variableValues) &&
        Object.keys(value.variableValues).length <= 64 &&
        Object.entries(value.variableValues).every(
          ([key, entry]) =>
            key.length <= 240 &&
            typeof entry === "string" &&
            entry.length <= 12000,
        ))) &&
    (value.contextPack === undefined ||
      contextPackDefinitionSchema.safeParse(value.contextPack).success) &&
    (value.importedContextPacks === undefined ||
      contextPackExportSchema.safeParse(value.importedContextPacks).success) &&
    (value.kind !== "save-context-pack" || value.contextPack !== undefined) &&
    (value.kind !== "import-context-packs" ||
      (value.importedContextPacks !== undefined &&
        ["workspace", "global"].includes(String(value.scope)))) &&
    (value.title === undefined || typeof value.title === "string") &&
    (value.tags === undefined ||
      (Array.isArray(value.tags) &&
        value.tags.every((tag) => typeof tag === "string"))) &&
    (value.provider === undefined || typeof value.provider === "string") &&
    (value.model === undefined || typeof value.model === "string") &&
    (value.modelId === undefined || typeof value.modelId === "string") &&
    (value.mode === undefined || typeof value.mode === "string") &&
    (value.kind !== "set-session-mode" ||
      FLEET_CONTROL_RUN_MODES.includes(
        value.mode as (typeof FLEET_CONTROL_RUN_MODES)[number],
      )) &&
    (value.kind !== "set-adaptive-controller" ||
      ["default", "enabled", "disabled"].includes(String(value.mode))) &&
    (value.kind !== "set-parallel-agent-mode" ||
      ["disabled", "read-only", "machdoch", "native"].includes(
        String(value.mode),
      )) &&
    (value.kind !== "set-goal-mode" ||
      ["machdoch", "native"].includes(String(value.mode))) &&
    (value.reasoning === undefined || typeof value.reasoning === "string") &&
    (value.promptEnhancementMode === undefined ||
      typeof value.promptEnhancementMode === "string") &&
    (!["set-session-reasoning", "ralph-run", "ralph-resume-run"].includes(
      value.kind as string,
    ) ||
      value.reasoning === undefined ||
      isRuntimeReasoningMode(value.reasoning)) &&
    (value.workspace === undefined || typeof value.workspace === "string") &&
    (value.destinationWorkspace === undefined ||
      typeof value.destinationWorkspace === "string") &&
    (value.kind !== "set-session-git-branch" ||
      (typeof value.branch === "string" && value.branch.trim().length > 0)) &&
    (value.enabled === undefined || typeof value.enabled === "boolean") &&
    (value.memoryId === undefined || typeof value.memoryId === "string") &&
    (value.attachmentId === undefined ||
      typeof value.attachmentId === "string") &&
    (value.contextPackId === undefined ||
      typeof value.contextPackId === "string") &&
    (value.messageId === undefined || typeof value.messageId === "string") &&
    (value.runId === undefined || typeof value.runId === "string") &&
    (value.flowId === undefined || typeof value.flowId === "string") &&
    (value.scope === undefined ||
      value.scope === "workspace" ||
      value.scope === "user" ||
      value.scope === "global") &&
    (value.parameters === undefined ||
      (isRecord(value.parameters) &&
        Object.values(value.parameters).every(
          (parameter) => typeof parameter === "string",
        ))) &&
    (value.maxTransitions === undefined ||
      (typeof value.maxTransitions === "number" &&
        Number.isInteger(value.maxTransitions) &&
        value.maxTransitions >= 1 &&
        value.maxTransitions <= 1_000_000)) &&
    (value.target === undefined ||
      value.target === "image" ||
      value.target === "svg") &&
    (value.aspectRatio === undefined ||
      (typeof value.aspectRatio === "string" &&
        ["1:1", "4:5", "16:9", "9:16"].includes(value.aspectRatio))) &&
    (value.outputCount === undefined ||
      (typeof value.outputCount === "number" &&
        Number.isInteger(value.outputCount) &&
        value.outputCount >= 1 &&
        value.outputCount <= 8)) &&
    (value.outputFormat === undefined ||
      (typeof value.outputFormat === "string" &&
        ["png", "jpeg", "webp", "svg"].includes(value.outputFormat))) &&
    (value.transparentBackground === undefined ||
      typeof value.transparentBackground === "boolean") &&
    typeof value.createdAt === "number" &&
    Number.isFinite(value.createdAt)
  );
};

const isSchedulerScheduleSummary = (
  value: unknown,
): value is SchedulerScheduleSummary => {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }

  switch (value.type) {
    case "cron":
      return (
        typeof value.expression === "string" &&
        typeof value.timezone === "string"
      );
    case "interval":
      return (
        typeof value.intervalMs === "number" &&
        Number.isFinite(value.intervalMs) &&
        typeof value.anchorAt === "number" &&
        Number.isFinite(value.anchorAt)
      );
    case "delay":
      return typeof value.runAt === "number" && Number.isFinite(value.runAt);
    default:
      return false;
  }
};

const isSchedulerRetrySummary = (
  value: unknown,
): value is SchedulerRetrySummary => {
  return (
    isRecord(value) &&
    typeof value.maxAttempts === "number" &&
    Number.isFinite(value.maxAttempts) &&
    typeof value.factor === "number" &&
    Number.isFinite(value.factor) &&
    typeof value.minTimeoutMs === "number" &&
    Number.isFinite(value.minTimeoutMs) &&
    typeof value.maxTimeoutMs === "number" &&
    Number.isFinite(value.maxTimeoutMs) &&
    typeof value.randomize === "boolean"
  );
};

const normalizeSchedulerTriggerSummary = (
  value: unknown,
): SchedulerTriggerSummary | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.kind !== "string" ||
    typeof value.enabled !== "boolean"
  ) {
    return null;
  }

  return {
    id: value.id,
    kind: value.kind,
    enabled: value.enabled,
    ...(typeof value.name === "string" ? { name: value.name } : {}),
    ...(typeof value.eventType === "string"
      ? { eventType: value.eventType }
      : {}),
    ...(isSchedulerScheduleSummary(value.schedule)
      ? { schedule: value.schedule }
      : {}),
    ...(typeof value.nextRunAt === "number" && Number.isFinite(value.nextRunAt)
      ? { nextRunAt: value.nextRunAt }
      : {}),
    ...(isRecord(value.filters) ? { filters: value.filters } : {}),
    ...(isRecord(value.recoveryFilters)
      ? { recoveryFilters: value.recoveryFilters }
      : {}),
    ...(value.firingMode === "event" || value.firingMode === "state"
      ? { firingMode: value.firingMode }
      : {}),
    ...(typeof value.cooldownMs === "number" &&
    Number.isFinite(value.cooldownMs)
      ? { cooldownMs: value.cooldownMs }
      : {}),
    ...(typeof value.repeatIntervalMs === "number" &&
    Number.isFinite(value.repeatIntervalMs)
      ? { repeatIntervalMs: value.repeatIntervalMs }
      : {}),
    ...(typeof value.debounceMs === "number" &&
    Number.isFinite(value.debounceMs)
      ? { debounceMs: value.debounceMs }
      : {}),
    ...(typeof value.dedupeKeyTemplate === "string"
      ? { dedupeKeyTemplate: value.dedupeKeyTemplate }
      : {}),
    ...(isRecord(value.maxEventsPerWindow) &&
    typeof value.maxEventsPerWindow.maxEvents === "number" &&
    Number.isFinite(value.maxEventsPerWindow.maxEvents) &&
    typeof value.maxEventsPerWindow.windowMs === "number" &&
    Number.isFinite(value.maxEventsPerWindow.windowMs)
      ? {
          maxEventsPerWindow: {
            maxEvents: value.maxEventsPerWindow.maxEvents,
            windowMs: value.maxEventsPerWindow.windowMs,
          },
        }
      : {}),
  };
};

const normalizeSchedulerTriggerList = (
  value: unknown,
): SchedulerTriggerSummary[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }

  const triggers = value.map(normalizeSchedulerTriggerSummary);

  return triggers.every((trigger): trigger is SchedulerTriggerSummary =>
    Boolean(trigger),
  )
    ? triggers
    : null;
};

const isSchedulerQueueSummary = (
  value: unknown,
): value is SchedulerQueueSummary => {
  return (
    isRecord(value) &&
    typeof value.concurrencyKey === "string" &&
    typeof value.concurrencyLimit === "number" &&
    Number.isFinite(value.concurrencyLimit)
  );
};

const normalizeStringRecord = (
  value: unknown,
): Record<string, string> | null => {
  if (!isRecord(value)) {
    return null;
  }

  const entries = Object.entries(value);

  if (entries.some((entry) => typeof entry[1] !== "string")) {
    return null;
  }

  return Object.fromEntries(entries) as Record<string, string>;
};

const normalizeSchedulerRalphFlowPermissions = (
  value: unknown,
): SchedulerRalphFlowPermissionsInput | null => {
  if (
    !isRecord(value) ||
    !Array.isArray(value.allowedRoots) ||
    value.allowedRoots.some((entry) => typeof entry !== "string") ||
    typeof value.allowCommands !== "boolean" ||
    typeof value.allowWrites !== "boolean" ||
    typeof value.allowNetwork !== "boolean" ||
    typeof value.allowMcpTools !== "boolean"
  ) {
    return null;
  }

  return {
    allowedRoots: value.allowedRoots,
    allowCommands: value.allowCommands,
    allowWrites: value.allowWrites,
    allowNetwork: value.allowNetwork,
    allowMcpTools: value.allowMcpTools,
  };
};

const normalizeSchedulerRalphFlowSummary = (
  value: unknown,
): SchedulerRalphFlowSummary | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    (value.scope !== "workspace" && value.scope !== "user")
  ) {
    return null;
  }

  const params = normalizeStringRecord(value.params);
  const permissions = normalizeSchedulerRalphFlowPermissions(value.permissions);

  if (!params || !permissions) {
    return null;
  }

  return {
    id: value.id,
    scope: value.scope,
    params,
    ...(typeof value.maxTransitions === "number" &&
    Number.isFinite(value.maxTransitions)
      ? { maxTransitions: value.maxTransitions }
      : {}),
    ...(value.runLogScope === "workspace" || value.runLogScope === "user"
      ? { runLogScope: value.runLogScope }
      : {}),
    ...(value.executionProfile === "unattended"
      ? { executionProfile: value.executionProfile }
      : {}),
    ...(value.resumePolicy === "never" || value.resumePolicy === "recoverable"
      ? { resumePolicy: value.resumePolicy }
      : {}),
    permissions,
  };
};

const normalizeSchedulerJobSummary = (
  value: unknown,
): SchedulerJobSummary | null => {
  const targetType =
    value && isRecord(value) && value.targetType === "ralph-flow"
      ? "ralph-flow"
      : "prompt";
  const ralphFlow =
    value && isRecord(value) && value.ralphFlow !== null
      ? normalizeSchedulerRalphFlowSummary(value.ralphFlow)
      : null;

  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    !SCHEDULER_JOB_STATUSES.includes(value.status as SchedulerJobStatus) ||
    !(value.schedule === null || isSchedulerScheduleSummary(value.schedule)) ||
    !normalizeSchedulerTriggerList(value.triggers) ||
    typeof value.triggerLabel !== "string" ||
    (value.targetType !== undefined &&
      value.targetType !== "prompt" &&
      value.targetType !== "ralph-flow") ||
    (targetType === "ralph-flow" && !ralphFlow) ||
    typeof value.workspaceRoot !== "string" ||
    typeof value.prompt !== "string" ||
    !isNullableNumberPayloadField(value.nextRunAt) ||
    !isNullableNumberPayloadField(value.lastStartedAt) ||
    !isNullableNumberPayloadField(value.lastFinishedAt) ||
    !isSchedulerQueueSummary(value.queue) ||
    !isSchedulerRetrySummary(value.retry) ||
    !isNullableStringPayloadField(value.dedupeKey) ||
    !isNullableNumberPayloadField(value.ttlMs) ||
    !isNullableNumberPayloadField(value.maxDurationMs)
  ) {
    return null;
  }

  return {
    id: value.id,
    name: value.name,
    status: value.status as SchedulerJobStatus,
    schedule: value.schedule,
    triggers: normalizeSchedulerTriggerList(value.triggers) ?? [],
    triggerLabel: value.triggerLabel,
    targetType,
    workspaceRoot: value.workspaceRoot,
    prompt: value.prompt,
    ralphFlow,
    nextRunAt: normalizeNullableNumberField(value.nextRunAt),
    lastStartedAt: normalizeNullableNumberField(value.lastStartedAt),
    lastFinishedAt: normalizeNullableNumberField(value.lastFinishedAt),
    queue: value.queue,
    retry: value.retry,
    dedupeKey: normalizeNullableStringField(value.dedupeKey),
    ttlMs: normalizeNullableNumberField(value.ttlMs),
    maxDurationMs: normalizeNullableNumberField(value.maxDurationMs),
  };
};

const normalizeSchedulerRunSummary = (
  value: unknown,
): SchedulerRunSummary | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.jobId !== "string" ||
    !SCHEDULER_RUN_SOURCES.includes(value.source as SchedulerRunSource) ||
    !SCHEDULER_RUN_STATUSES.includes(value.status as SchedulerRunStatus) ||
    typeof value.scheduledFor !== "number" ||
    !Number.isFinite(value.scheduledFor) ||
    typeof value.enqueuedAt !== "number" ||
    !Number.isFinite(value.enqueuedAt) ||
    typeof value.updatedAt !== "number" ||
    !Number.isFinite(value.updatedAt) ||
    typeof value.attempt !== "number" ||
    !Number.isFinite(value.attempt) ||
    typeof value.maxAttempts !== "number" ||
    !Number.isFinite(value.maxAttempts) ||
    typeof value.queueKey !== "string" ||
    !isNullableNumberPayloadField(value.startedAt) ||
    !isNullableNumberPayloadField(value.finishedAt) ||
    !isNullableNumberPayloadField(value.nextAttemptAt) ||
    !isNullableNumberPayloadField(value.expiresAt) ||
    !isNullableStringPayloadField(value.error) ||
    !isNullableStringPayloadField(value.summary)
  ) {
    return null;
  }

  return {
    id: value.id,
    jobId: value.jobId,
    source: value.source as SchedulerRunSource,
    status: value.status as SchedulerRunStatus,
    scheduledFor: value.scheduledFor,
    enqueuedAt: value.enqueuedAt,
    updatedAt: value.updatedAt,
    attempt: value.attempt,
    maxAttempts: value.maxAttempts,
    queueKey: value.queueKey,
    startedAt: normalizeNullableNumberField(value.startedAt),
    finishedAt: normalizeNullableNumberField(value.finishedAt),
    nextAttemptAt: normalizeNullableNumberField(value.nextAttemptAt),
    expiresAt: normalizeNullableNumberField(value.expiresAt),
    error: normalizeNullableStringField(value.error),
    summary: normalizeNullableStringField(value.summary),
  };
};

const normalizeSchedulerRunHandle = (
  value: unknown,
): SchedulerRunHandle | null => {
  if (
    !isRecord(value) ||
    typeof value.jobId !== "string" ||
    typeof value.runId !== "string"
  ) {
    return null;
  }

  return {
    jobId: value.jobId,
    runId: value.runId,
  };
};

const normalizeSchedulerEnqueueSummary = (
  value: unknown,
): SchedulerEnqueueSummary | null => {
  if (!isRecord(value) || typeof value.deduplicated !== "boolean") {
    return null;
  }

  const handle = normalizeSchedulerRunHandle(value.handle);
  const run = normalizeSchedulerRunSummary(value.run);

  if (!handle || !run) {
    return null;
  }

  return {
    handle,
    run,
    deduplicated: value.deduplicated,
  };
};

const normalizeSchedulerJobList = (
  value: unknown,
): SchedulerJobSummary[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }

  const jobs = value.map(normalizeSchedulerJobSummary);

  return jobs.every((job): job is SchedulerJobSummary => Boolean(job))
    ? jobs
    : null;
};

const normalizeSchedulerRunList = (
  value: unknown,
): SchedulerRunSummary[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }

  const runs = value.map(normalizeSchedulerRunSummary);

  return runs.every((run): run is SchedulerRunSummary => Boolean(run))
    ? runs
    : null;
};

const normalizeSchedulerListJobsResult = (
  value: unknown,
): SchedulerListJobsResult | null => {
  if (!isRecord(value) || typeof value.workspaceRoot !== "string") {
    return null;
  }

  const jobs = normalizeSchedulerJobList(value.jobs);

  if (!jobs) {
    return null;
  }

  return {
    workspaceRoot: value.workspaceRoot,
    jobs,
  };
};

const normalizeSchedulerListRunsResult = (
  value: unknown,
): SchedulerListRunsResult | null => {
  if (!isRecord(value) || typeof value.workspaceRoot !== "string") {
    return null;
  }

  const runs = normalizeSchedulerRunList(value.runs);

  if (!runs) {
    return null;
  }

  return {
    workspaceRoot: value.workspaceRoot,
    runs,
  };
};

const normalizeSchedulerJobActionResult = (
  value: unknown,
): SchedulerJobActionResult | null => {
  if (!isRecord(value)) {
    return null;
  }

  const job = normalizeSchedulerJobSummary(value.job);

  return job ? { job } : null;
};

const normalizeSchedulerRunActionResult = (
  value: unknown,
): SchedulerRunActionResult | null => {
  if (!isRecord(value)) {
    return null;
  }

  const run = normalizeSchedulerRunSummary(value.run);

  return run ? { run } : null;
};

const normalizeSchedulerRunDueResult = (
  value: unknown,
): SchedulerRunDueResult | null => {
  if (!isRecord(value)) {
    return null;
  }

  const queued = normalizeSchedulerRunList(value.queued);
  const runs = normalizeSchedulerRunList(value.runs);

  if (!queued || !runs) {
    return null;
  }

  return {
    queued,
    runs,
  };
};

const normalizeSchedulerFleetRunResult = (
  value: unknown,
): SchedulerFleetRunResult | null => {
  if (
    !isRecord(value) ||
    typeof value.recovered !== "number" ||
    typeof value.queued !== "number" ||
    typeof value.runs !== "number" ||
    !Array.isArray(value.workspaces)
  ) {
    return null;
  }

  const workspaces = value.workspaces.flatMap((entry) => {
    if (
      !isRecord(entry) ||
      typeof entry.workspaceRoot !== "string" ||
      typeof entry.recovered !== "number" ||
      typeof entry.queued !== "number" ||
      typeof entry.runs !== "number"
    ) {
      return [];
    }

    return [
      {
        workspaceRoot: entry.workspaceRoot,
        recovered: entry.recovered,
        queued: entry.queued,
        runs: entry.runs,
        ...(typeof entry.error === "string" ? { error: entry.error } : {}),
      },
    ];
  });

  if (workspaces.length !== value.workspaces.length) {
    return null;
  }

  return {
    recovered: value.recovered,
    queued: value.queued,
    runs: value.runs,
    workspaces,
  };
};

const normalizeSchedulerRalphReadinessResult = (
  value: unknown,
): SchedulerRalphReadinessResult | null => {
  if (
    !isRecord(value) ||
    typeof value.ready !== "boolean" ||
    typeof value.flowId !== "string" ||
    !Array.isArray(value.variables) ||
    !Array.isArray(value.autoResolvedHumanBlockIds) ||
    !Array.isArray(value.blockingHumanBlockIds) ||
    !Array.isArray(value.errors) ||
    !Array.isArray(value.warnings)
  ) {
    return null;
  }

  const variables: SchedulerRalphVariableReadinessSummary[] =
    value.variables.flatMap(
      (entry): SchedulerRalphVariableReadinessSummary[] => {
        if (
          !isRecord(entry) ||
          typeof entry.name !== "string" ||
          typeof entry.type !== "string" ||
          typeof entry.required !== "boolean" ||
          (entry.source !== "parameter" &&
            entry.source !== "default" &&
            entry.source !== "missing")
        ) {
          return [];
        }

        return [
          {
            name: entry.name,
            type: entry.type,
            required: entry.required,
            ...(typeof entry.default === "string"
              ? { default: entry.default }
              : {}),
            ...(typeof entry.value === "string" ? { value: entry.value } : {}),
            source: entry.source,
          },
        ];
      },
    );
  const stringLists = [
    value.autoResolvedHumanBlockIds,
    value.blockingHumanBlockIds,
    value.errors,
    value.warnings,
  ];

  if (
    variables.length !== value.variables.length ||
    stringLists.some((entries) =>
      entries.some((entry) => typeof entry !== "string"),
    )
  ) {
    return null;
  }

  return {
    ready: value.ready,
    flowId: value.flowId,
    ...(typeof value.flowName === "string" ? { flowName: value.flowName } : {}),
    ...(typeof value.flowFingerprint === "string"
      ? { flowFingerprint: value.flowFingerprint }
      : {}),
    variables,
    autoResolvedHumanBlockIds: value.autoResolvedHumanBlockIds as string[],
    blockingHumanBlockIds: value.blockingHumanBlockIds as string[],
    errors: value.errors as string[],
    warnings: value.warnings as string[],
  };
};

const normalizeSchedulerTriggerResult = (
  value: unknown,
): SchedulerTriggerResult | null => {
  if (!isRecord(value)) {
    return null;
  }

  const queued = normalizeSchedulerEnqueueSummary(value.queued);
  const runs = normalizeSchedulerRunList(value.runs);

  if (!queued || !runs) {
    return null;
  }

  return {
    queued,
    runs,
  };
};

const normalizeSchedulerRetryResult = (
  value: unknown,
): SchedulerRetryResult | null => {
  if (!isRecord(value)) {
    return null;
  }

  const handle = normalizeSchedulerRunHandle(value.handle);
  const runs = normalizeSchedulerRunList(value.runs);

  if (!handle || !runs) {
    return null;
  }

  return {
    handle,
    runs,
  };
};

const normalizeSchedulerPromptDefinitionSummary = (
  value: unknown,
): SchedulerPromptDefinitionSummary | null => {
  if (
    !isRecord(value) ||
    typeof value.path !== "string" ||
    typeof value.name !== "string" ||
    typeof value.enabled !== "boolean" ||
    !Array.isArray(value.warnings) ||
    !value.warnings.every((warning) => typeof warning === "string")
  ) {
    return null;
  }

  return {
    path: value.path,
    name: value.name,
    enabled: value.enabled,
    warnings: value.warnings,
  };
};

const normalizeSchedulerPromptSyncResult = (
  value: unknown,
): SchedulerPromptSyncResult | null => {
  if (
    !isRecord(value) ||
    typeof value.workspaceRoot !== "string" ||
    !Array.isArray(value.discovered)
  ) {
    return null;
  }

  const discovered = value.discovered.map(
    normalizeSchedulerPromptDefinitionSummary,
  );
  const syncedJobs = normalizeSchedulerJobList(value.syncedJobs);
  const pausedJobs = normalizeSchedulerJobList(value.pausedJobs ?? []);

  if (
    !syncedJobs ||
    !pausedJobs ||
    !discovered.every(
      (definition): definition is SchedulerPromptDefinitionSummary =>
        Boolean(definition),
    )
  ) {
    return null;
  }

  return {
    workspaceRoot: value.workspaceRoot,
    discovered,
    syncedJobs,
    pausedJobs,
  };
};

const createProviderAvailabilitySnapshot = (
  configuredProviders: RuntimeProvider[],
): RuntimeProviderAvailability[] => {
  return SUPPORTED_PROVIDER_ORDER.map((provider) => ({
    provider,
    configured: configuredProviders.includes(provider),
  }));
};

const createUnavailableProviderAvailability =
  (): RuntimeProviderAvailability[] => {
    return createProviderAvailabilitySnapshot([]);
  };

const createUnavailableProviderModelCatalog =
  (): ProviderModelCatalogSnapshot => ({
    generatedAt: Date.now(),
    providers: SUPPORTED_PROVIDER_ORDER.map((provider) => ({
      provider,
      source: "curated-fallback",
      available: false,
      error: "Provider model discovery is unavailable in this runtime.",
      models: [],
    })),
  });

const createWebSearchAvailabilitySnapshot = (
  configuredProviders: UserWebSearchApiKeyProvider[],
): WebSearchProviderAvailability[] => {
  return USER_WEB_SEARCH_PROVIDER_ORDER.map((provider) => ({
    provider,
    configured: configuredProviders.includes(provider),
  }));
};

const createUnavailableWebSearchAvailability =
  (): WebSearchProviderAvailability[] => {
    return createWebSearchAvailabilitySnapshot([]);
  };

const createDefaultUserWebSearchSettings = (): UserWebSearchSettings => {
  return {
    activeProvider: "none",
    apiKeys: {},
    providerAvailability: createUnavailableWebSearchAvailability(),
  };
};

const createVoiceAvailabilitySnapshot = (
  configuredProviders: UserVoiceAiProvider[],
): VoiceProviderAvailability[] => {
  return USER_VOICE_AI_PROVIDER_ORDER.map((provider) => ({
    provider,
    configured: configuredProviders.includes(provider),
  }));
};

const createDefaultUserVoiceSettings = (): UserVoiceSettings => {
  return {
    activeProvider: "none",
    providerAvailability: createVoiceAvailabilitySnapshot([]),
  };
};

const createSpeechToTextAvailabilitySnapshot = (
  configuredProviders: UserSpeechToTextProvider[],
): SpeechToTextProviderAvailability[] => {
  return USER_SPEECH_TO_TEXT_PROVIDER_ORDER.map((provider) => ({
    provider,
    configured:
      isLocalSpeechProvider(provider) || configuredProviders.includes(provider),
  }));
};

const createDefaultUserSpeechToTextSettings = (): UserSpeechToTextSettings => {
  return {
    activeProvider: "whisper",
    inputDeviceId: null,
    keyTerms: [],
    speechContext: "",
    autoTranslateToEnglish: false,
    autoFormat: false,
    providerAvailability: createSpeechToTextAvailabilitySnapshot([]),
  };
};

const createDefaultUserMemorySettings = (): UserMemorySettings => {
  return {
    globalEnabled: false,
    workspaceDefaultEnabled: true,
    entries: [],
  };
};

const createDefaultMcpConfig = (): McpConfigFile => {
  return {
    schemaVersion: MCP_CONFIG_SCHEMA_VERSION,
    defaults: {
      enabled: true,
      securityProfile: "weak",
      exposure: "hybrid",
      directTools: true,
      timeoutMs: 60_000,
      maxTotalTimeoutMs: 300_000,
      idleShutdownMs: 900_000,
      maxResponseChars: 60_000,
      cache: {
        enabled: true,
        ttlMs: 900_000,
        forceRefresh: false,
      },
      roots: "workspace",
      sampling: "disabled",
      tasks: "optional",
      elicitation: "form",
    },
    servers: [],
  };
};

export const createDefaultMcpConfigRaw = (): string => {
  return `${JSON.stringify(createDefaultMcpConfig(), null, 2)}\n`;
};

const createFallbackMcpConfigPath = (
  scope: McpConfigScope,
  workspaceRoot?: string | null,
): string => {
  if (scope === "user") {
    return "Global MCP config path is available in the desktop app.";
  }

  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  if (!normalizedWorkspaceRoot) {
    return "Select a workspace to edit workspace MCP config.";
  }

  return `${normalizedWorkspaceRoot.replace(/\\/gu, "/")}/.machdoch/mcp/mcp.json`;
};

export const createFallbackMcpConfigDocument = (
  scope: McpConfigScope,
  workspaceRoot?: string | null,
): McpConfigDocument => {
  return {
    scope,
    path: createFallbackMcpConfigPath(scope, workspaceRoot),
    exists: false,
    raw: createDefaultMcpConfigRaw(),
  };
};

const parseMcpConfigObject = (raw: string): Record<string, unknown> => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `MCP config must be valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }

  if (!isRecord(parsed)) {
    throw new Error("MCP config must be a JSON object.");
  }
  if (parsed.schemaVersion !== MCP_CONFIG_SCHEMA_VERSION) {
    throw new Error(
      `MCP config schemaVersion must be ${MCP_CONFIG_SCHEMA_VERSION}; recreate the configuration.`,
    );
  }

  return parsed;
};

export const normalizeMcpConfigRaw = (raw: string): string => {
  return `${JSON.stringify(parseMcpConfigObject(raw), null, 2)}\n`;
};

const normalizeMcpServerId = (value: string): string => {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 80);
};

const cloneMcpServerConfig = (
  server: McpServerConfig,
): Record<string, unknown> => {
  return JSON.parse(JSON.stringify(server)) as Record<string, unknown>;
};

const getMcpConfigServerArray = (
  value: unknown,
): Array<Record<string, unknown>> => {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => (isRecord(entry) ? [{ ...entry }] : []));
  }

  if (!isRecord(value)) {
    return [];
  }

  return Object.entries(value).flatMap(([id, entry]) => {
    if (!isRecord(entry)) {
      return [];
    }

    return [{ id, ...entry }];
  });
};

export const createMcpConfigRawWithPreset = (
  raw: string,
  presetId: string,
): string => {
  const config = parseMcpConfigObject(raw);
  const preset = THIRD_PARTY_MCP_PRESETS.find(
    (candidate) => candidate.id === presetId,
  );

  if (!preset) {
    throw new Error(`Unknown MCP preset \`${presetId}\`.`);
  }

  const servers = getMcpConfigServerArray(config.servers);
  const presetServer = {
    ...cloneMcpServerConfig(preset.server),
    id: preset.server.id,
    preset: preset.id,
    enabled: true,
  };
  const existingIndex = servers.findIndex((server) => {
    return (
      typeof server.id === "string" &&
      normalizeMcpServerId(server.id) === preset.server.id
    );
  });

  if (existingIndex >= 0) {
    servers[existingIndex] = {
      ...presetServer,
      ...servers[existingIndex],
      id: preset.server.id,
      preset: preset.id,
      enabled: true,
    };
  } else {
    servers.push(presetServer);
  }

  return `${JSON.stringify(
    {
      ...config,
      schemaVersion: MCP_CONFIG_SCHEMA_VERSION,
      defaults: isRecord(config.defaults)
        ? config.defaults
        : createDefaultMcpConfig().defaults,
      servers,
    },
    null,
    2,
  )}\n`;
};

const clampIntegerSetting = (
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, Math.round(value)));
};

const clampNumberSetting = (
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, value));
};

const createDefaultUserAgentLimitsSettings = (): UserAgentLimitsSettings => {
  return { ...DEFAULT_USER_AGENT_LIMITS_SETTINGS };
};

const createDefaultUserWorkspaceRunSettings = (): UserWorkspaceRunSettings => {
  return { ...DEFAULT_USER_WORKSPACE_RUN_SETTINGS };
};

const normalizeUserWorkspaceRunSettings = (
  settings: UserWorkspaceRunSettings,
): UserWorkspaceRunSettings => {
  const healthCheckIntervalMs = clampIntegerSetting(
    settings.healthCheckIntervalMs,
    WORKSPACE_RUN_SETTING_BOUNDS.healthCheckIntervalMs.min,
    WORKSPACE_RUN_SETTING_BOUNDS.healthCheckIntervalMs.max,
    DEFAULT_USER_WORKSPACE_RUN_SETTINGS.healthCheckIntervalMs,
  );

  return {
    startupDelayMs: clampIntegerSetting(
      settings.startupDelayMs,
      WORKSPACE_RUN_SETTING_BOUNDS.startupDelayMs.min,
      WORKSPACE_RUN_SETTING_BOUNDS.startupDelayMs.max,
      DEFAULT_USER_WORKSPACE_RUN_SETTINGS.startupDelayMs,
    ),
    healthCheckIntervalMs,
    healthCheckTimeoutMs: Math.min(
      healthCheckIntervalMs,
      clampIntegerSetting(
        settings.healthCheckTimeoutMs,
        WORKSPACE_RUN_SETTING_BOUNDS.healthCheckTimeoutMs.min,
        WORKSPACE_RUN_SETTING_BOUNDS.healthCheckTimeoutMs.max,
        DEFAULT_USER_WORKSPACE_RUN_SETTINGS.healthCheckTimeoutMs,
      ),
    ),
    healthCheckFailureThreshold: clampIntegerSetting(
      settings.healthCheckFailureThreshold,
      WORKSPACE_RUN_SETTING_BOUNDS.healthCheckFailureThreshold.min,
      WORKSPACE_RUN_SETTING_BOUNDS.healthCheckFailureThreshold.max,
      DEFAULT_USER_WORKSPACE_RUN_SETTINGS.healthCheckFailureThreshold,
    ),
    sequentialReadinessTimeoutMs: clampIntegerSetting(
      settings.sequentialReadinessTimeoutMs,
      WORKSPACE_RUN_SETTING_BOUNDS.sequentialReadinessTimeoutMs.min,
      WORKSPACE_RUN_SETTING_BOUNDS.sequentialReadinessTimeoutMs.max,
      DEFAULT_USER_WORKSPACE_RUN_SETTINGS.sequentialReadinessTimeoutMs,
    ),
  };
};

const createDefaultUserReviewModelSettings = (): UserReviewModelSettings => {
  return { ...DEFAULT_USER_REVIEW_MODEL_SETTINGS };
};

const createDefaultUserInternalTaskModelSettings =
  (): UserInternalTaskModelSettings => {
    return { ...DEFAULT_USER_INTERNAL_TASK_MODEL_SETTINGS };
  };

const normalizeUserAgentLimitsSettings = (
  settings: UserAgentLimitsSettings,
): UserAgentLimitsSettings => {
  return {
    automaticRetries: settings.automaticRetries,
    retryAttempts: clampIntegerSetting(
      settings.retryAttempts,
      AGENT_LIMIT_BOUNDS.retryAttempts.min,
      AGENT_LIMIT_BOUNDS.retryAttempts.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.retryAttempts,
    ),
    stopQueueOnFailure: settings.stopQueueOnFailure,
    infinite: settings.infinite === true,
    executorTurns: clampIntegerSetting(
      settings.executorTurns,
      AGENT_LIMIT_BOUNDS.executorTurns.min,
      AGENT_LIMIT_BOUNDS.executorTurns.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.executorTurns,
    ),
    autopilotExecutorIterations: clampIntegerSetting(
      settings.autopilotExecutorIterations,
      AGENT_LIMIT_BOUNDS.autopilotExecutorIterations.min,
      AGENT_LIMIT_BOUNDS.autopilotExecutorIterations.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.autopilotExecutorIterations,
    ),
    goalPasses: clampIntegerSetting(
      settings.goalPasses,
      AGENT_LIMIT_BOUNDS.goalPasses.min,
      AGENT_LIMIT_BOUNDS.goalPasses.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalPasses,
    ),
    goalStalledPasses: clampIntegerSetting(
      settings.goalStalledPasses,
      AGENT_LIMIT_BOUNDS.goalStalledPasses.min,
      AGENT_LIMIT_BOUNDS.goalStalledPasses.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalStalledPasses,
    ),
    goalVerificationMinutes: clampIntegerSetting(
      settings.goalVerificationMinutes,
      AGENT_LIMIT_BOUNDS.goalVerificationMinutes.min,
      AGENT_LIMIT_BOUNDS.goalVerificationMinutes.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalVerificationMinutes,
    ),
    backgroundWaitMinutes: clampIntegerSetting(
      settings.backgroundWaitMinutes,
      AGENT_LIMIT_BOUNDS.backgroundWaitMinutes.min,
      AGENT_LIMIT_BOUNDS.backgroundWaitMinutes.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.backgroundWaitMinutes,
    ),
    usageLimitWaitMinutes: clampIntegerSetting(
      settings.usageLimitWaitMinutes,
      AGENT_LIMIT_BOUNDS.usageLimitWaitMinutes.min,
      AGENT_LIMIT_BOUNDS.usageLimitWaitMinutes.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.usageLimitWaitMinutes,
    ),
    questionTimeoutMinutes: clampIntegerSetting(
      settings.questionTimeoutMinutes,
      AGENT_LIMIT_BOUNDS.questionTimeoutMinutes.min,
      AGENT_LIMIT_BOUNDS.questionTimeoutMinutes.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.questionTimeoutMinutes,
    ),
  };
};

const normalizeUserReviewModelSettings = (
  settings: UserReviewModelSettings,
): UserReviewModelSettings => {
  const provider = settings.provider?.trim();
  const model = settings.model?.trim();

  if (
    settings.mode !== "dedicated" ||
    !provider ||
    !VALID_MODEL_PROVIDERS.includes(
      provider as (typeof VALID_MODEL_PROVIDERS)[number],
    ) ||
    !model
  ) {
    return { mode: "base" };
  }

  return {
    mode: "dedicated",
    provider: provider as (typeof VALID_MODEL_PROVIDERS)[number],
    model,
    ...(settings.reasoning ? { reasoning: settings.reasoning } : {}),
  };
};

const normalizeUserInternalTaskModelSettings = (
  settings: UserInternalTaskModelSettings,
): UserInternalTaskModelSettings => {
  const provider = settings.provider?.trim();
  const model = settings.model?.trim();
  const reasoning = REASONING_MODES.includes(settings.reasoning)
    ? settings.reasoning
    : DEFAULT_USER_INTERNAL_TASK_MODEL_SETTINGS.reasoning;

  if (
    !provider ||
    !VALID_MODEL_PROVIDERS.includes(
      provider as (typeof VALID_MODEL_PROVIDERS)[number],
    ) ||
    !model
  ) {
    return { reasoning };
  }

  return {
    provider: provider as (typeof VALID_MODEL_PROVIDERS)[number],
    model,
    reasoning,
  };
};

const createDefaultUserDesktopSettings = (): UserDesktopSettings => {
  return { ...DEFAULT_USER_DESKTOP_SETTINGS };
};

const normalizeUserDesktopSettings = (
  settings: UserDesktopSettings,
): UserDesktopSettings => {
  const quickVoiceShortcut =
    settings.quickVoiceShortcut.trim() ||
    DEFAULT_USER_DESKTOP_SETTINGS.quickVoiceShortcut;

  return {
    ...settings,
    quickVoiceShortcut,
    aiContextMaxMessages: clampIntegerSetting(
      settings.aiContextMaxMessages,
      DESKTOP_SETTING_BOUNDS.aiContextMaxMessages.min,
      DESKTOP_SETTING_BOUNDS.aiContextMaxMessages.max,
      DEFAULT_USER_DESKTOP_SETTINGS.aiContextMaxMessages,
    ),
    chatIdleTimeoutMinutes: clampIntegerSetting(
      settings.chatIdleTimeoutMinutes,
      DESKTOP_SETTING_BOUNDS.chatIdleTimeoutMinutes.min,
      DESKTOP_SETTING_BOUNDS.chatIdleTimeoutMinutes.max,
      DEFAULT_USER_DESKTOP_SETTINGS.chatIdleTimeoutMinutes,
    ),
    inactiveSessionArchiveDays: clampIntegerSetting(
      settings.inactiveSessionArchiveDays,
      DESKTOP_SETTING_BOUNDS.inactiveSessionArchiveDays.min,
      DESKTOP_SETTING_BOUNDS.inactiveSessionArchiveDays.max,
      DEFAULT_USER_DESKTOP_SETTINGS.inactiveSessionArchiveDays,
    ),
    archivedSessionRetentionDays: clampIntegerSetting(
      settings.archivedSessionRetentionDays,
      DESKTOP_SETTING_BOUNDS.archivedSessionRetentionDays.min,
      DESKTOP_SETTING_BOUNDS.archivedSessionRetentionDays.max,
      DEFAULT_USER_DESKTOP_SETTINGS.archivedSessionRetentionDays,
    ),
    quickVoiceSilenceSeconds: clampNumberSetting(
      settings.quickVoiceSilenceSeconds,
      DESKTOP_SETTING_BOUNDS.quickVoiceSilenceSeconds.min,
      DESKTOP_SETTING_BOUNDS.quickVoiceSilenceSeconds.max,
      DEFAULT_USER_DESKTOP_SETTINGS.quickVoiceSilenceSeconds,
    ),
    quickVoiceMaxMessages: clampIntegerSetting(
      settings.quickVoiceMaxMessages,
      DESKTOP_SETTING_BOUNDS.quickVoiceMaxMessages.min,
      DESKTOP_SETTING_BOUNDS.quickVoiceMaxMessages.max,
      DEFAULT_USER_DESKTOP_SETTINGS.quickVoiceMaxMessages,
    ),
  };
};

const getFallbackDroppedPathName = (path: string): string => {
  const normalizedPath = path.replace(/\\/gu, "/");
  const name = normalizedPath.split("/").filter(Boolean).at(-1);

  return name ?? path;
};

const getFallbackDroppedPathParent = (path: string): string | undefined => {
  const lastSeparatorIndex = Math.max(
    path.lastIndexOf("/"),
    path.lastIndexOf("\\"),
  );

  if (lastSeparatorIndex <= 0) {
    return undefined;
  }

  return path.slice(0, lastSeparatorIndex);
};

const createFallbackDroppedPathsResolution = (
  paths: string[],
): DroppedPathsResolution => {
  const entries = paths
    .map((path) => path.trim())
    .filter((path) => path.length > 0)
    .map((path) => {
      const parent = getFallbackDroppedPathParent(path);

      return {
        path,
        kind: "other",
        name: getFallbackDroppedPathName(path),
        ...(parent ? { parent } : {}),
      } satisfies DroppedPathEntry;
    });

  return {
    entries,
    workspaceRoot: entries[0]?.parent ?? null,
  };
};

const normalizeClipboardImageMediaType = (
  mediaType: string | undefined,
): AgentModelImageMediaType | undefined => {
  const normalizedMediaType = mediaType?.trim().toLowerCase();

  return normalizedMediaType &&
    normalizedMediaType in CLIPBOARD_IMAGE_EXTENSION_BY_MEDIA_TYPE
    ? (normalizedMediaType as AgentModelImageMediaType)
    : undefined;
};

const getFallbackClipboardImagePath = (
  mediaType: AgentModelImageMediaType,
  fileName: string | undefined,
): string => {
  const normalizedFileName = fileName?.trim();

  return `/mock/${normalizedFileName || `clipboard-image.${CLIPBOARD_IMAGE_EXTENSION_BY_MEDIA_TYPE[mediaType]}`}`;
};

const encodeBinaryStringAsBase64 = (binary: string): string => {
  if (typeof btoa === "function") {
    return btoa(binary);
  }

  return Buffer.from(binary, "binary").toString("base64");
};

const blobToBase64 = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 32_768;
  let binary = "";

  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }

  return encodeBinaryStringAsBase64(binary);
};

const emitDesktopSettingsChanged = async (
  settings: UserDesktopSettings,
): Promise<void> => {
  if (!canEmitTauriWindowEvents()) {
    return;
  }

  try {
    await getCurrentWindow().emit(DESKTOP_SETTINGS_CHANGED_EVENT, settings);
  } catch (error) {
    console.error("Failed to broadcast desktop settings update", error);
  }
};

const loadTauriValueOrFallback = async <T>(
  command: string,
  fallback: () => T,
  errorMessage: string,
  errorFallback: () => T = fallback,
  throwOnTauriError = false,
): Promise<T> => {
  const remote = getRemoteDeviceSettingsPlatform();
  if (remote && Object.hasOwn(deviceSettingsCommands, command))
    return remote.invoke<T>(command);
  if (!canInvokeTauriCommands()) {
    return fallback();
  }

  try {
    return await analyticsInvoke<T>(command);
  } catch (error) {
    console.error(errorMessage, error);
    if (throwOnTauriError) {
      throw error instanceof Error ? error : new Error(String(error));
    }
    return errorFallback();
  }
};

export const loadGlobalProviderAvailability = async (): Promise<
  RuntimeProviderAvailability[]
> => {
  if (getRemoteDeviceSettingsPlatform())
    return invokeDeviceSettingsCommand("get_global_provider_availability");
  const remote = getRemoteRalphPlatform();
  if (remote) return remote.providers;

  return loadTauriValueOrFallback(
    "get_global_provider_availability",
    createUnavailableProviderAvailability,
    "Failed to load global provider availability",
    createUnavailableProviderAvailability,
  );
};

const fetchProviderModelCatalog = async (
  provider: RuntimeProvider,
  forceRefresh: boolean,
  devicePlatform: ReturnType<typeof getRemoteDeviceSettingsPlatform>,
  ralphPlatform: ReturnType<typeof getRemoteRalphPlatform>,
): Promise<ProviderModelCatalogSnapshot> => {
  if (devicePlatform) {
    const snapshot = await devicePlatform.invoke<ProviderModelCatalogSnapshot>(
      "get_provider_model_catalog",
      { provider, forceRefresh },
    );
    return snapshot;
  }
  const remote = ralphPlatform;
  if (remote) return remote.catalog;

  const snapshot = canInvokeTauriCommands()
    ? await analyticsInvoke<ProviderModelCatalogSnapshot>(
        "get_provider_model_catalog",
        { provider, forceRefresh },
      )
    : createUnavailableProviderModelCatalog();

  return snapshot;
};

const localModelCatalogScope = {};
const providerModelCatalogStores = new WeakMap<
  object,
  ProviderModelCatalogStore
>();
let activeModelCatalogScope: object | undefined;

export const getProviderModelCatalogStore = (): ProviderModelCatalogStore => {
  const devicePlatform = getRemoteDeviceSettingsPlatform();
  const ralphPlatform = getRemoteRalphPlatform();
  const scope = devicePlatform ?? ralphPlatform ?? localModelCatalogScope;
  let store = providerModelCatalogStores.get(scope);
  if (!store) {
    store = new ProviderModelCatalogStore(
      (provider, forceRefresh) =>
        fetchProviderModelCatalog(
          provider,
          forceRefresh,
          devicePlatform,
          ralphPlatform,
        ),
      (provider) => {
        const currentScope =
          getRemoteDeviceSettingsPlatform() ??
          getRemoteRalphPlatform() ??
          localModelCatalogScope;
        if (currentScope === scope) {
          replaceDiscoveredModelCapabilities(
            provider.provider,
            provider.models,
          );
        }
      },
    );
    providerModelCatalogStores.set(scope, store);
  }
  if (activeModelCatalogScope !== scope) {
    activeModelCatalogScope = scope;
    const catalog = store.getSnapshot().catalog;
    for (const provider of SUPPORTED_PROVIDER_ORDER) {
      replaceDiscoveredModelCapabilities(
        provider,
        catalog?.providers.find((entry) => entry.provider === provider)
          ?.models ?? [],
      );
    }
  }
  return store;
};

export const loadProviderModelCatalog =
  (): Promise<ProviderModelCatalogSnapshot> =>
    getProviderModelCatalogStore().load();

export const loadUserProviderApiKeys =
  async (): Promise<UserProviderApiKeys> => {
    return loadTauriValueOrFallback(
      "get_user_provider_api_keys",
      () => ({}),
      "Failed to load user provider API keys",
      () => ({}),
      true,
    );
  };

export const saveUserProviderApiKey = async (
  provider: UserApiKeyProvider,
  apiKey: string,
): Promise<RuntimeProviderAvailability[]> => {
  const normalizedApiKey = apiKey.trim();

  if (!normalizedApiKey) {
    throw new Error("Expected a non-empty API key.");
  }

  if (!canUseDeviceSettings()) {
    const runtimeProvider = SUPPORTED_PROVIDER_ORDER.find(
      (entry): entry is Extract<RuntimeProvider, UserApiKeyProvider> =>
        entry === provider,
    );
    return createProviderAvailabilitySnapshot(
      runtimeProvider ? [runtimeProvider] : [],
    );
  }

  try {
    const result = await invokeDeviceSettingsCommand<
      RuntimeProviderAvailability[]
    >("save_user_provider_api_key", {
      provider,
      apiKey: normalizedApiKey,
    });
    getProviderModelCatalogStore().invalidate();
    await emitUserSettingsChanged("provider-keys");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const deleteUserProviderApiKey = async (
  provider: UserApiKeyProvider,
): Promise<RuntimeProviderAvailability[]> => {
  if (!canUseDeviceSettings()) {
    return createProviderAvailabilitySnapshot([]);
  }
  const result = await invokeDeviceSettingsCommand<
    RuntimeProviderAvailability[]
  >("delete_user_provider_api_key", { provider });
  getProviderModelCatalogStore().invalidate();
  await emitUserSettingsChanged("provider-keys");
  return result;
};

export const openUserProviderApiKeyPortal = async (
  provider: UserApiKeyProvider,
): Promise<void> => {
  const portalUrl = USER_API_KEY_PROVIDER_PORTAL_URLS[provider];

  if (tauriCore.isTauri()) {
    try {
      await openUrl(portalUrl);
      return;
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(portalUrl, "_blank", "noopener,noreferrer");
    return;
  }

  throw new Error("The provider API key page could not be opened.");
};

export const loadUserWebSearchSettings =
  async (): Promise<UserWebSearchSettings> => {
    return loadTauriValueOrFallback(
      "get_user_web_search_settings",
      createDefaultUserWebSearchSettings,
      "Failed to load user web-search settings",
      createDefaultUserWebSearchSettings,
      true,
    );
  };

export const loadUserVoiceSettings = async (): Promise<UserVoiceSettings> => {
  return loadTauriValueOrFallback(
    "get_user_voice_settings",
    createDefaultUserVoiceSettings,
    "Failed to load user voice settings",
    createDefaultUserVoiceSettings,
    true,
  );
};

export const loadUserSpeechToTextSettings =
  async (): Promise<UserSpeechToTextSettings> => {
    return loadTauriValueOrFallback(
      "get_user_speech_to_text_settings",
      createDefaultUserSpeechToTextSettings,
      "Failed to load user speech-to-text settings",
      createDefaultUserSpeechToTextSettings,
      true,
    );
  };

export const loadUserDesktopSettings =
  async (): Promise<UserDesktopSettings> => {
    return loadTauriValueOrFallback(
      "get_user_desktop_settings",
      createDefaultUserDesktopSettings,
      "Failed to load user desktop settings",
      createDefaultUserDesktopSettings,
      true,
    );
  };

export const loadUserAnswerLanguage = async (): Promise<string> => {
  return invokeDeviceSettingsCommand<string>("get_user_answer_language");
};

export const saveUserAnswerLanguage = async (
  language: string,
): Promise<string> => {
  const normalizedLanguage = language.trim();
  const savedLanguage = await invokeDeviceSettingsCommand<string>(
    "save_user_answer_language",
    { language: normalizedLanguage },
  );
  await emitUserSettingsChanged("answer-language");
  return savedLanguage;
};

export const loadUserMemorySettings = async (): Promise<UserMemorySettings> => {
  if (getRemoteDeviceSettingsPlatform())
    return invokeDeviceSettingsCommand("get_user_memory_settings");
  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.transport.invoke<UserMemorySettings>(
      "get_user_memory_settings",
    );
  return loadTauriValueOrFallback(
    "get_user_memory_settings",
    createDefaultUserMemorySettings,
    "Failed to load user memory settings",
    createDefaultUserMemorySettings,
    true,
  );
};

export const loadWorkspaceMemoryEntries = async (
  workspaceRoot?: string | null,
): Promise<ConversationMemoryEntry[]> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  const remote = getRemoteWorkspacePlatform();
  if (remote && normalizedWorkspaceRoot)
    return remote.transport.invoke<ConversationMemoryEntry[]>(
      "get_workspace_memory_entries",
      { workspaceRoot: normalizedWorkspaceRoot },
    );

  if (!normalizedWorkspaceRoot || !canInvokeTauriCommands()) {
    return [];
  }

  try {
    return await analyticsInvoke<ConversationMemoryEntry[]>(
      "get_workspace_memory_entries",
      { workspaceRoot: normalizedWorkspaceRoot },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspaceReasoningBankLessons = async (
  workspaceRoot: string,
): Promise<ReasoningLesson[]> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace to view ReasoningBank.");
  }
  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.transport.invoke<ReasoningLesson[]>(
      "get_workspace_reasoning_bank_lessons",
      { workspaceRoot: normalizedWorkspaceRoot },
    );
  if (!canInvokeTauriCommands()) return [];
  return await analyticsInvoke<ReasoningLesson[]>(
    "get_workspace_reasoning_bank_lessons",
    { workspaceRoot: normalizedWorkspaceRoot },
  );
};

export const loadMcpConfigDocument = async (
  scope: McpConfigScope,
  workspaceRoot?: string | null,
): Promise<McpConfigDocument> => {
  if (scope === "workspace") {
    const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

    if (!normalizedWorkspaceRoot) {
      return createFallbackMcpConfigDocument("workspace", workspaceRoot);
    }

    const remote = getRemoteWorkspacePlatform();
    if (remote)
      return remote.transport.invoke<McpConfigDocument>(
        "get_workspace_mcp_config_document",
        { workspaceRoot: normalizedWorkspaceRoot },
      );

    if (!canInvokeTauriCommands()) {
      return createFallbackMcpConfigDocument(
        "workspace",
        normalizedWorkspaceRoot,
      );
    }

    try {
      return await analyticsInvoke<McpConfigDocument>(
        "get_workspace_mcp_config_document",
        { workspaceRoot: normalizedWorkspaceRoot },
      );
    } catch (error) {
      console.error("Failed to load workspace MCP config", error);
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  if (getRemoteDeviceSettingsPlatform())
    return invokeDeviceSettingsCommand("get_user_mcp_config_document");
  if (!canInvokeTauriCommands()) {
    return createFallbackMcpConfigDocument("user");
  }

  try {
    return await analyticsInvoke<McpConfigDocument>(
      "get_user_mcp_config_document",
    );
  } catch (error) {
    console.error("Failed to load global MCP config", error);
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadUserAgentLimitsSettings =
  async (): Promise<UserAgentLimitsSettings> => {
    return loadTauriValueOrFallback(
      "get_user_agent_limits_settings",
      createDefaultUserAgentLimitsSettings,
      "Failed to load user agent limit settings",
      createDefaultUserAgentLimitsSettings,
      true,
    );
  };

export const loadUserWorkspaceRunSettings =
  async (): Promise<UserWorkspaceRunSettings> => {
    return loadTauriValueOrFallback(
      "get_user_workspace_run_settings",
      createDefaultUserWorkspaceRunSettings,
      "Failed to load Workspace Run settings",
      createDefaultUserWorkspaceRunSettings,
      true,
    );
  };

export const loadUserReviewModelSettings =
  async (): Promise<UserReviewModelSettings> => {
    return loadTauriValueOrFallback(
      "get_user_review_model_settings",
      createDefaultUserReviewModelSettings,
      "Failed to load user review-model settings",
      createDefaultUserReviewModelSettings,
      true,
    );
  };

export const loadUserInternalTaskModelSettings =
  async (): Promise<UserInternalTaskModelSettings> => {
    if (getRemoteDeviceSettingsPlatform())
      return invokeDeviceSettingsCommand(
        "get_user_internal_task_model_settings",
      );
    const remote = getRemoteRalphPlatform();
    if (remote) return remote.internalTaskModel;

    return loadTauriValueOrFallback(
      "get_user_internal_task_model_settings",
      createDefaultUserInternalTaskModelSettings,
      "Failed to load user internal-task model settings",
      createDefaultUserInternalTaskModelSettings,
      true,
    );
  };

export const loadDesktopLaunchId = async (): Promise<string | null> => {
  return loadTauriValueOrFallback<string | null>(
    "get_desktop_launch_id",
    () => null,
    "Failed to load desktop launch ID",
    () => null,
  );
};

export const loadActiveDesktopTaskIds = async (): Promise<string[] | null> => {
  if (!canInvokeTauriCommands()) {
    return null;
  }

  try {
    return await analyticsInvoke<string[]>("get_active_desktop_task_ids");
  } catch (error) {
    console.error("Failed to load active desktop task IDs", error);
    return null;
  }
};

export const loadActiveDesktopTasks = async (): Promise<
  ActiveDesktopTaskSummary[] | null
> => {
  const remote = getRemoteRalphPlatform();
  if (remote)
    return remote
      .invoke<ActiveDesktopTaskSummary[]>("get_active_desktop_tasks")
      .then((tasks) => {
        observeDesktopTasks(tasks);
        return tasks;
      });

  if (!canInvokeTauriCommands()) {
    return null;
  }

  try {
    const tasks = await analyticsInvoke<ActiveDesktopTaskSummary[]>(
      "get_active_desktop_tasks",
    );
    observeDesktopTasks(tasks);
    return tasks;
  } catch (error) {
    console.error("Failed to load active desktop tasks", error);
    return null;
  }
};

export const loadRecentDesktopTaskResults = async (
  taskIds: readonly string[],
): Promise<RecentDesktopTaskResult[] | null> => {
  const remote = getRemoteRalphPlatform();
  if (remote)
    return remote
      .invoke<RecentDesktopTaskResult[]>("get_recent_desktop_task_results", {
        taskIds: [...taskIds],
      })
      .then((tasks) => {
        observeDesktopTasks(tasks);
        return tasks;
      });

  if (!canInvokeTauriCommands()) {
    return null;
  }

  const normalizedTaskIds = taskIds
    .map((taskId) => taskId.trim())
    .filter((taskId) => taskId.length > 0);

  if (normalizedTaskIds.length === 0) {
    return [];
  }

  try {
    const tasks = await analyticsInvoke<RecentDesktopTaskResult[]>(
      "get_recent_desktop_task_results",
      { taskIds: normalizedTaskIds },
    );
    observeDesktopTasks(tasks);
    return tasks;
  } catch (error) {
    console.error("Failed to load recent desktop task results", error);
    return null;
  }
};

export const acknowledgeRecentDesktopTaskResults = async (
  taskIds: readonly string[],
): Promise<void> => {
  if (!canInvokeTauriCommands()) {
    return;
  }

  const normalizedTaskIds = taskIds
    .map((taskId) => taskId.trim())
    .filter(Boolean);

  if (normalizedTaskIds.length === 0) {
    return;
  }

  await analyticsInvoke("acknowledge_recent_desktop_task_results", {
    taskIds: normalizedTaskIds,
  });
};

export const saveUserGlobalMemoryEnabled = async (
  enabled: boolean,
): Promise<UserMemorySettings> => {
  if (!canUseDeviceSettings()) {
    return {
      ...createDefaultUserMemorySettings(),
      globalEnabled: enabled,
    };
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserMemorySettings>(
      "save_user_global_memory_enabled",
      { enabled },
    );
    await emitUserSettingsChanged("memory");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserWorkspaceMemoryDefaultEnabled = async (
  enabled: boolean,
): Promise<UserMemorySettings> => {
  if (!canUseDeviceSettings()) {
    return {
      ...createDefaultUserMemorySettings(),
      workspaceDefaultEnabled: enabled,
    };
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserMemorySettings>(
      "save_user_workspace_memory_default_enabled",
      { enabled },
    );
    await emitUserSettingsChanged("memory");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const forgetUserGlobalMemoryEntry = async (
  id: string,
): Promise<UserMemorySettings> => {
  if (!canUseDeviceSettings()) {
    return createDefaultUserMemorySettings();
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserMemorySettings>(
      "forget_user_global_memory_entry",
      { id },
    );
    await emitUserSettingsChanged("memory");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const forgetWorkspaceMemoryEntry = async (
  workspaceRoot: string,
  id: string,
): Promise<ConversationMemoryEntry[]> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before removing workspace memory.");
  }

  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.transport.invoke<ConversationMemoryEntry[]>(
      "forget_workspace_memory",
      { workspaceRoot: normalizedWorkspaceRoot, id },
    );

  if (!canInvokeTauriCommands()) {
    return [];
  }

  try {
    return await analyticsInvoke<ConversationMemoryEntry[]>(
      "forget_workspace_memory",
      { workspaceRoot: normalizedWorkspaceRoot, id },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveMcpConfigDocument = async (
  scope: McpConfigScope,
  raw: string,
  workspaceRoot?: string | null,
  expectedRaw?: string,
): Promise<McpConfigDocument> => {
  const normalizedRaw = normalizeMcpConfigRaw(raw);

  if (scope === "workspace") {
    const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

    if (!normalizedWorkspaceRoot) {
      throw new Error("Select a workspace before saving workspace MCP config.");
    }

    const remote = getRemoteWorkspacePlatform();
    if (remote) {
      if (expectedRaw === undefined)
        throw new Error(
          "Reload the workspace MCP configuration before saving.",
        );
      try {
        return await remote.transport.invoke<McpConfigDocument>(
          "save_workspace_mcp_config_document",
          {
            workspaceRoot: normalizedWorkspaceRoot,
            rawBase64: encodeWorkspaceFileContent(normalizedRaw),
            expectedRawBase64: encodeWorkspaceFileContent(expectedRaw),
          },
        );
      } catch (error) {
        throw normalizeMcpConfigSaveError(error);
      }
    }

    if (!canInvokeTauriCommands()) {
      return {
        ...createFallbackMcpConfigDocument(
          "workspace",
          normalizedWorkspaceRoot,
        ),
        exists: true,
        raw: normalizedRaw,
      };
    }

    try {
      const result = await analyticsInvoke<McpConfigDocument>(
        "save_workspace_mcp_config_document",
        {
          workspaceRoot: normalizedWorkspaceRoot,
          raw: normalizedRaw,
          ...(expectedRaw !== undefined ? { expectedRaw } : {}),
        },
      );
      await emitUserSettingsChanged("mcp");
      return result;
    } catch (error) {
      throw normalizeMcpConfigSaveError(error);
    }
  }

  if (getRemoteDeviceSettingsPlatform()) {
    if (expectedRaw === undefined)
      throw new Error("Reload the global MCP configuration before saving.");
    try {
      return await invokeDeviceSettingsCommand<McpConfigDocument>(
        "save_user_mcp_config_document",
        { raw: normalizedRaw, expectedRaw },
      );
    } catch (error) {
      throw normalizeMcpConfigSaveError(error);
    }
  }
  if (!canInvokeTauriCommands()) {
    return {
      ...createFallbackMcpConfigDocument("user"),
      exists: true,
      raw: normalizedRaw,
    };
  }

  try {
    const result = await analyticsInvoke<McpConfigDocument>(
      "save_user_mcp_config_document",
      {
        raw: normalizedRaw,
        ...(expectedRaw !== undefined ? { expectedRaw } : {}),
      },
    );
    await emitUserSettingsChanged("mcp");
    return result;
  } catch (error) {
    throw normalizeMcpConfigSaveError(error);
  }
};

export const saveUserDesktopSettings = async (
  settings: UserDesktopSettings,
): Promise<UserDesktopSettings> => {
  const normalizedSettings = normalizeUserDesktopSettings(settings);

  if (!canUseDeviceSettings()) {
    const nextSettings = {
      ...createDefaultUserDesktopSettings(),
      ...normalizedSettings,
    };

    await emitDesktopSettingsChanged(nextSettings);
    return nextSettings;
  }

  try {
    const nextSettings = await invokeDeviceSettingsCommand<UserDesktopSettings>(
      "save_user_desktop_settings",
      { settings: normalizedSettings },
    );

    await emitDesktopSettingsChanged(nextSettings);
    return nextSettings;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserAgentLimitsSettings = async (
  settings: UserAgentLimitsSettings,
): Promise<UserAgentLimitsSettings> => {
  const normalizedSettings = normalizeUserAgentLimitsSettings(settings);

  if (!canUseDeviceSettings()) {
    return normalizedSettings;
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserAgentLimitsSettings>(
      "save_user_agent_limits_settings",
      { settings: normalizedSettings },
    );
    await emitUserSettingsChanged("agent-limits");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserWorkspaceRunSettings = async (
  settings: UserWorkspaceRunSettings,
): Promise<UserWorkspaceRunSettings> => {
  const normalizedSettings = normalizeUserWorkspaceRunSettings(settings);

  if (!canUseDeviceSettings()) {
    return normalizedSettings;
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserWorkspaceRunSettings>(
      "save_user_workspace_run_settings",
      { settings: normalizedSettings },
    );
    await emitUserSettingsChanged("workspace-run");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserReviewModelSettings = async (
  settings: UserReviewModelSettings,
): Promise<UserReviewModelSettings> => {
  const normalizedSettings = normalizeUserReviewModelSettings(settings);

  if (!canUseDeviceSettings()) {
    return normalizedSettings;
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserReviewModelSettings>(
      "save_user_review_model_settings",
      { settings: normalizedSettings },
    );
    await emitUserSettingsChanged("review-model");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserInternalTaskModelSettings = async (
  settings: UserInternalTaskModelSettings,
): Promise<UserInternalTaskModelSettings> => {
  const normalizedSettings = normalizeUserInternalTaskModelSettings(settings);

  if (!canUseDeviceSettings()) {
    return normalizedSettings;
  }

  try {
    const result =
      await invokeDeviceSettingsCommand<UserInternalTaskModelSettings>(
        "save_user_internal_task_model_settings",
        { settings: normalizedSettings },
      );
    await emitUserSettingsChanged("internal-task-model");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveWorkspaceDefaultMode = async (
  workspaceRoot: string | null | undefined,
  mode: RuntimeSnapshot["mode"],
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before changing its default mode.");
  }

  if (!isRuntimeRunMode(mode)) {
    throw new Error("Expected workspace mode to be one of ask or machdoch.");
  }

  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return null;
  }

  try {
    return await invokeWorkspaceTools<string>("save_workspace_default_mode", {
      workspaceRoot: normalizedWorkspaceRoot,
      mode,
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveWorkspaceMemoryOverride = async (
  workspaceRoot: string | null | undefined,
  enabled: boolean | null,
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before changing workspace memory.");
  }

  if (enabled !== null && typeof enabled !== "boolean") {
    throw new Error(
      "Expected workspace memory to be default, enabled, or disabled.",
    );
  }

  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return null;
  }

  try {
    return await invokeWorkspaceTools<string>(
      "save_workspace_memory_override",
      {
        workspaceRoot: normalizedWorkspaceRoot,
        enabled,
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveWorkspaceAdaptiveControllerOverride = async (
  workspaceRoot: string | null | undefined,
  enabled: boolean | null,
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error(
      "Select a workspace before changing adaptive context & compute.",
    );
  }
  if (enabled !== null && typeof enabled !== "boolean") {
    throw new Error("Choose Default, Enabled, or Disabled.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) return null;
  return await invokeWorkspaceTools<string>(
    "save_workspace_adaptive_controller_override",
    {
      workspaceRoot: normalizedWorkspaceRoot,
      enabled,
    },
  );
};

export const saveWorkspaceReasoningBankEnabled = async (
  workspaceRoot: string | null | undefined,
  enabled: boolean,
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before changing ReasoningBank.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) return null;
  return await invokeWorkspaceTools<string>(
    "save_workspace_reasoning_bank_enabled",
    {
      workspaceRoot: normalizedWorkspaceRoot,
      enabled,
    },
  );
};

export const saveWorkspaceAutoGitignore = async (
  workspaceRoot: string | null | undefined,
  enabled: boolean,
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error(
      "Select a workspace before changing its .gitignore settings.",
    );
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) return null;
  return await invokeWorkspaceTools<string>("save_workspace_auto_gitignore", {
    workspaceRoot: normalizedWorkspaceRoot,
    enabled,
  });
};

export const saveWorkspaceGitFileSystemMonitor = async (
  workspaceRoot: string | null | undefined,
  enabled: boolean,
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before changing Git settings.");
  }
  return await invokeWorkspaceTools<string>("save_workspace_git_fsmonitor", {
    workspaceRoot: normalizedWorkspaceRoot,
    enabled,
  });
};

export const saveWorkspaceReleaseStage = async (
  workspaceRoot: string | null | undefined,
  releaseStage: ReleaseStage | null,
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before changing its release stage.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) return null;
  return await invokeWorkspaceTools<string>("save_workspace_release_stage", {
    workspaceRoot: normalizedWorkspaceRoot,
    releaseStage,
  });
};

export const saveWorkspaceReasoningMode = async (
  workspaceRoot: string | null | undefined,
  reasoning: RuntimeSnapshot["reasoning"],
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before changing its reasoning mode.");
  }

  if (!isRuntimeReasoningMode(reasoning)) {
    throw new Error(
      "Expected workspace reasoning to be one of default, none, minimal, low, medium, high, xhigh, max, ultra, or aeon.",
    );
  }

  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return null;
  }

  try {
    return await invokeWorkspaceTools<string>("save_workspace_reasoning_mode", {
      workspaceRoot: normalizedWorkspaceRoot,
      reasoning,
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveWorkspaceContextWindow = async (
  workspaceRoot: string | null | undefined,
  contextWindow: ContextWindow,
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before changing its context window.");
  }

  if (!isContextWindow(contextWindow)) {
    throw new Error(
      "Expected workspace context window to be lowest, default, or highest.",
    );
  }

  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return null;
  }

  try {
    return await invokeWorkspaceTools<string>("save_workspace_context_window", {
      workspaceRoot: normalizedWorkspaceRoot,
      contextWindow,
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveWorkspaceReasoningExecutionMode = async (
  workspaceRoot: string | null | undefined,
  reasoningMode: ReasoningExecutionMode,
): Promise<string | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before changing its reasoning mode.");
  }

  if (!isReasoningExecutionMode(reasoningMode)) {
    throw new Error("Expected workspace reasoning mode to be standard or pro.");
  }

  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return null;
  }

  try {
    return await invokeWorkspaceTools<string>(
      "save_workspace_reasoning_execution_mode",
      {
        workspaceRoot: normalizedWorkspaceRoot,
        reasoningMode,
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const subscribeToDesktopSettingsChanged = async (
  onChange: (settings: UserDesktopSettings) => void,
): Promise<() => void> => {
  const remote = getRemoteDeviceSettingsPlatform();
  if (remote)
    return remote.listen<UserDesktopSettings>(
      DESKTOP_SETTINGS_CHANGED_EVENT,
      (event) => onChange(event.payload),
    );
  if (!canEmitTauriWindowEvents()) {
    return () => {};
  }

  try {
    return await listen<UserDesktopSettings>(
      DESKTOP_SETTINGS_CHANGED_EVENT,
      (event) => {
        onChange(event.payload);
      },
    );
  } catch (error) {
    console.error("Failed to subscribe to desktop settings updates", error);
    return () => {};
  }
};

export type DesktopActivityState =
  | "idle"
  | "running"
  | "needs-input"
  | "failed"
  | "done";

export const syncDesktopActivityIndicator = async (
  state: DesktopActivityState,
): Promise<void> => {
  if (!canInvokeTauriCommands()) {
    return;
  }

  try {
    await analyticsInvoke("sync_desktop_activity_indicator", { state });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserWebSearchApiKey = async (
  provider: UserWebSearchApiKeyProvider,
  apiKey: string,
): Promise<UserWebSearchSettings> => {
  const normalizedApiKey = apiKey.trim();

  if (!normalizedApiKey) {
    throw new Error("Expected a non-empty API key.");
  }

  if (!canUseDeviceSettings()) {
    return {
      ...createDefaultUserWebSearchSettings(),
      apiKeys: {
        [provider]: normalizedApiKey,
      },
      providerAvailability: createWebSearchAvailabilitySnapshot([provider]),
    };
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserWebSearchSettings>(
      "save_user_web_search_api_key",
      {
        provider,
        apiKey: normalizedApiKey,
      },
    );
    await emitUserSettingsChanged("web-search");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const deleteUserWebSearchApiKey = async (
  provider: UserWebSearchApiKeyProvider,
): Promise<UserWebSearchSettings> => {
  if (!canUseDeviceSettings()) {
    return createDefaultUserWebSearchSettings();
  }
  const result = await invokeDeviceSettingsCommand<UserWebSearchSettings>(
    "delete_user_web_search_api_key",
    { provider },
  );
  await emitUserSettingsChanged("web-search");
  return result;
};

export const saveUserWebSearchActiveProvider = async (
  provider: WebSearchProvider,
): Promise<UserWebSearchSettings> => {
  if (!canUseDeviceSettings()) {
    return {
      ...createDefaultUserWebSearchSettings(),
      activeProvider: provider,
    };
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserWebSearchSettings>(
      "save_user_web_search_active_provider",
      {
        provider,
      },
    );
    await emitUserSettingsChanged("web-search");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserVoiceActiveProvider = async (
  provider: VoiceAiProvider,
): Promise<UserVoiceSettings> => {
  if (!canUseDeviceSettings()) {
    return {
      ...createDefaultUserVoiceSettings(),
      activeProvider: provider,
    };
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserVoiceSettings>(
      "save_user_voice_active_provider",
      { provider },
    );
    await emitUserSettingsChanged("voice");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserSpeechToTextActiveProvider = async (
  provider: SpeechToTextProvider,
): Promise<UserSpeechToTextSettings> => {
  if (!canUseDeviceSettings()) {
    return {
      ...createDefaultUserSpeechToTextSettings(),
      activeProvider: provider,
    };
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserSpeechToTextSettings>(
      "save_user_speech_to_text_active_provider",
      { provider },
    );
    await emitUserSettingsChanged("speech-to-text");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserSpeechToTextInputDevice = async (
  inputDeviceId: string | null,
): Promise<UserSpeechToTextSettings> => {
  const normalizedInputDeviceId = inputDeviceId?.trim() || null;

  if (!canUseDeviceSettings()) {
    return {
      ...createDefaultUserSpeechToTextSettings(),
      inputDeviceId: normalizedInputDeviceId,
    };
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserSpeechToTextSettings>(
      "save_user_speech_to_text_input_device",
      { inputDeviceId: normalizedInputDeviceId },
    );
    await emitUserSettingsChanged("speech-to-text");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const saveUserSpeechToTextKeyTerms = async (
  keyTerms: string[],
): Promise<UserSpeechToTextSettings> => {
  if (!canUseDeviceSettings()) {
    return { ...createDefaultUserSpeechToTextSettings(), keyTerms };
  }

  const result = await invokeDeviceSettingsCommand<UserSpeechToTextSettings>(
    "save_user_speech_to_text_key_terms",
    { keyTerms },
  );
  await emitUserSettingsChanged("speech-to-text");
  return result;
};

export const saveUserSpeechToTextContext = async (
  speechContext: string,
): Promise<UserSpeechToTextSettings> => {
  if (!canUseDeviceSettings()) {
    return { ...createDefaultUserSpeechToTextSettings(), speechContext };
  }

  const result = await invokeDeviceSettingsCommand<UserSpeechToTextSettings>(
    "save_user_speech_to_text_context",
    { speechContext },
  );
  await emitUserSettingsChanged("speech-to-text");
  return result;
};

export const saveUserSpeechToTextProcessing = async (options: {
  autoTranslateToEnglish: boolean;
  autoFormat: boolean;
}): Promise<UserSpeechToTextSettings> => {
  if (!canUseDeviceSettings()) {
    return { ...createDefaultUserSpeechToTextSettings(), ...options };
  }

  try {
    const result = await invokeDeviceSettingsCommand<UserSpeechToTextSettings>(
      "save_user_speech_to_text_processing",
      options,
    );
    await emitUserSettingsChanged("speech-to-text");
    return result;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const transcribeUserSpeechAudio = async (options: {
  provider: UserSpeechToTextProvider;
  audioBase64: string;
  mimeType: string;
  languageCode?: string;
  keyTerms: string[];
  speechContext: string;
  autoTranslateToEnglish: boolean;
  signal?: AbortSignal;
}): Promise<TranscribedSpeechText> => {
  const normalizedAudioBase64 = options.audioBase64.trim();
  const normalizedMimeType = options.mimeType.trim();

  if (!normalizedAudioBase64) {
    throw new Error("Expected non-empty audio data to transcribe.");
  }

  if (!normalizedMimeType) {
    throw new Error("Expected an audio MIME type.");
  }

  if (!canInvokeTauriCommands()) {
    throw new Error(
      "AI speech-to-text is only available in the desktop runtime.",
    );
  }

  const requestId = crypto.randomUUID();
  const signal = options.signal;
  signal?.throwIfAborted();
  await analyticsInvoke("begin_user_speech_transcription", { requestId });
  const cancel = (): void => {
    void analyticsInvoke("cancel_user_speech_transcription", {
      requestId,
    }).catch((error: unknown) => {
      console.error("Could not cancel speech transcription", error);
    });
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    return await analyticsInvoke<TranscribedSpeechText>(
      "transcribe_user_speech_audio",
      {
        requestId,
        provider: options.provider,
        audioBase64: normalizedAudioBase64,
        mimeType: normalizedMimeType,
        keyTerms: options.keyTerms,
        speechContext: options.speechContext,
        autoTranslateToEnglish: options.autoTranslateToEnglish,
        ...(options.languageCode?.trim()
          ? { languageCode: options.languageCode.trim() }
          : {}),
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
  }
};

export const loadWorkspaceRuntimeSnapshot = async (
  workspaceRoot: string | null | undefined,
): Promise<RuntimeSnapshot | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  const remote = getRemoteWorkspacePlatform();
  if (remote) {
    if (!normalizedWorkspaceRoot) throw new Error("Select a workspace first.");
    return remote.transport.invoke<RuntimeSnapshot>("get_runtime_snapshot", {
      workspaceRoot: normalizedWorkspaceRoot,
    });
  }

  if (!canInvokeTauriCommands()) {
    return null;
  }

  try {
    return await analyticsInvoke<RuntimeSnapshot>("get_runtime_snapshot", {
      workspaceRoot: normalizedWorkspaceRoot ?? "",
    });
  } catch (error) {
    console.error("Failed to load runtime snapshot", error);
    return null;
  }
};

export const cancelDesktopTask = async (taskId: string): Promise<void> => {
  const devBridge = getDevTaskBridge();
  if (devBridge) return devBridge.cancel(taskId);
  const remote = getRemoteRalphPlatform();
  if (remote) return remote.invoke("cancel_desktop_task", { taskId });

  if (canInvokeTauriCommands()) {
    return await analyticsInvoke("cancel_desktop_task", { taskId });
  }
};

export const resetDesktopTaskTimeout = async (
  taskId: string,
  idleTimeoutMinutes?: number,
): Promise<TaskExecutionTimeoutState> => {
  if (!canInvokeTauriCommands()) {
    throw new Error("Chat timeout controls require the desktop app.");
  }

  return taskTimeoutSchema.parse(
    await analyticsInvoke("reset_desktop_task_timeout", {
      taskId,
      idleTimeoutMinutes,
    }),
  );
};

const normalizeFleetConnectionStatus = (
  value: unknown,
): FleetConnectionStatus | null => {
  if (!isRecord(value) || typeof value.enabled !== "boolean") {
    return null;
  }
  const phases = new Set(["disabled", "connecting", "connected", "error"]);
  if (typeof value.phase !== "string" || !phases.has(value.phase)) {
    return null;
  }
  const optionalFields = [
    "managerUrl",
    "managerId",
    "instanceId",
    "displayName",
    "lastError",
  ] as const;
  if (
    optionalFields.some(
      (field) => value[field] !== undefined && typeof value[field] !== "string",
    ) ||
    (value.settingsSync !== undefined &&
      !normalizeFleetManagedSettingsSyncStatus(value.settingsSync))
  ) {
    return null;
  }
  return value as unknown as FleetConnectionStatus;
};

const normalizeFleetManagedSettingsSyncStatus = (
  value: unknown,
): FleetManagedSettingsSyncStatus | null => {
  if (!isRecord(value)) return null;
  if (!new Set(["syncing", "applied", "error"]).has(String(value.phase))) {
    return null;
  }
  const optionalStrings = ["profileId", "profileName", "lastError"] as const;
  if (
    optionalStrings.some(
      (field) => value[field] !== undefined && typeof value[field] !== "string",
    ) ||
    typeof value.lastAttemptAt !== "number" ||
    !Number.isInteger(value.lastAttemptAt) ||
    value.lastAttemptAt < 0
  ) {
    return null;
  }
  if (
    (value.warnings !== undefined &&
      (!Array.isArray(value.warnings) ||
        value.warnings.some((warning) => typeof warning !== "string"))) ||
    (value.layers !== undefined &&
      (!Array.isArray(value.layers) ||
        value.layers.some(
          (layer) =>
            !isRecord(layer) ||
            typeof layer.profileId !== "string" ||
            typeof layer.name !== "string" ||
            typeof layer.revision !== "number",
        )))
  ) {
    return null;
  }
  for (const field of [
    "revision",
    "lastAppliedAt",
    "snapshotCapturedAt",
  ] as const) {
    const fieldValue = value[field];
    if (
      fieldValue !== undefined &&
      (typeof fieldValue !== "number" ||
        !Number.isInteger(fieldValue) ||
        fieldValue < 0)
    ) {
      return null;
    }
  }
  return value as unknown as FleetManagedSettingsSyncStatus;
};

export const getFleetConnectionStatus =
  async (): Promise<FleetConnectionStatus> => {
    if (!canInvokeTauriCommands()) {
      return { enabled: false, phase: "disabled" };
    }
    const status = normalizeFleetConnectionStatus(
      await analyticsInvoke<unknown>("get_fleet_connection_status"),
    );
    if (!status) {
      throw new Error("The machdoch.cloud connection payload was invalid.");
    }
    return status;
  };

export const getFleetManagedSettings = async (
  knownEtag?: string,
): Promise<FleetManagedSettingsDelivery | null> => {
  if (!canInvokeTauriCommands()) {
    return null;
  }
  return analyticsInvoke<FleetManagedSettingsDelivery | null>(
    "get_fleet_managed_settings",
    { knownEtag: knownEtag ?? null },
  );
};

export async function exportFleetLocalSettings(
  workspaceRoot: string | null,
): Promise<FleetManagedSettingsDocument> {
  return analyticsInvoke<FleetManagedSettingsDocument>(
    "export_fleet_local_settings",
    { workspaceRoot },
  );
}

export async function captureFleetEnrollmentSettings(
  managerId: string,
  instanceId: string,
  document: FleetManagedSettingsDocument,
): Promise<void> {
  await analyticsInvoke("capture_fleet_enrollment_settings", {
    managerId,
    instanceId,
    document,
  });
}

export async function fleetEnrollmentCaptureRequired(): Promise<boolean> {
  return analyticsInvoke<boolean>("fleet_enrollment_capture_required");
}

export interface FleetManagedSettingsReportIdentity {
  profileId: string | null;
  revision: number | null;
  /** Present for layered (schema version 3) deliveries. */
  layers?: Array<{ profileId: string; revision: number }>;
}

export const reportFleetManagedSettingsApplied = async (
  managerId: string,
  identity: FleetManagedSettingsReportIdentity,
  warnings: string[] = [],
): Promise<void> => {
  if (!canInvokeTauriCommands()) return;
  await analyticsInvoke("report_fleet_managed_settings_applied", {
    managerId,
    profileId: identity.profileId,
    revision: identity.revision,
    layers: identity.layers ?? null,
    warnings: warnings.length ? warnings : null,
  });
};

export const reportFleetManagedSettingsFailure = async (
  managerId: string,
  identity: FleetManagedSettingsReportIdentity,
  error: string,
): Promise<void> => {
  if (!canInvokeTauriCommands()) return;
  await analyticsInvoke("report_fleet_managed_settings_failure", {
    managerId,
    profileId: identity.profileId,
    revision: identity.revision,
    error,
    layers: identity.layers ?? null,
  });
};

/**
 * Removes keys an older desktop copied from machdoch.cloud into the user config,
 * but only where the stored value still equals the managed value.
 */
export const releaseFleetManagedApiKeys = async (
  secrets: Record<string, string>,
): Promise<string[]> => {
  if (!canInvokeTauriCommands() || !Object.keys(secrets).length) return [];
  const released = await analyticsInvoke<string[]>(
    "release_fleet_managed_api_keys",
    { secrets },
  );
  if (released.length) await emitUserSettingsChanged("provider-keys");
  return released;
};

/** Returns null when machdoch.cloud predates device settings snapshots. */
export const getFleetSettingsSnapshotStatus =
  async (): Promise<FleetSettingsSnapshotStatus | null> => {
    if (!canInvokeTauriCommands()) return null;
    return analyticsInvoke<FleetSettingsSnapshotStatus | null>(
      "get_fleet_settings_snapshot_status",
    );
  };

/** Uploads the device baseline; false when machdoch.cloud predates snapshots. */
export const uploadFleetSettingsSnapshot = async (
  managerId: string,
  instanceId: string,
  document: FleetManagedSettingsDocument,
): Promise<boolean> => {
  if (!canInvokeTauriCommands()) return false;
  return analyticsInvoke<boolean>("upload_fleet_settings_snapshot", {
    managerId,
    instanceId,
    document,
  });
};

export const proposeFleetSetting = async (
  managerId: string,
  instanceId: string,
  proposal: FleetSettingsProposal,
): Promise<string> => {
  if (!canInvokeTauriCommands()) {
    throw new Error("Proposals require the Machdoch desktop app.");
  }
  return analyticsInvoke<string>("propose_fleet_setting", {
    managerId,
    instanceId,
    proposal,
  });
};

export const synchronizeFleetManagedPrompts = async (
  managerId: string,
  prompts: FleetManagedPrompt[],
): Promise<void> => {
  if (!canInvokeTauriCommands()) return;
  await analyticsInvoke("synchronize_fleet_managed_prompts", {
    managerId,
    prompts,
  });
};

export const enrollCloudServer = async (
  managerUrl: string,
  enrollmentKey: string,
  displayName: string,
): Promise<FleetConnectionStatus> => {
  if (!canInvokeTauriCommands()) {
    throw new Error(
      "machdoch.cloud enrollment is only available in the desktop app.",
    );
  }
  const status = normalizeFleetConnectionStatus(
    await analyticsInvoke<unknown>("enroll_cloud_server", {
      managerUrl,
      enrollmentKey,
      displayName,
    }),
  );
  if (!status) {
    throw new Error("The machdoch.cloud enrollment payload was invalid.");
  }
  return status;
};

export const signInCloudServer = async (
  managerUrl: string,
  displayName: string,
): Promise<FleetConnectionStatus> => {
  if (!canInvokeTauriCommands()) {
    throw new Error(
      "machdoch.cloud sign-in is only available in the desktop app.",
    );
  }
  const status = normalizeFleetConnectionStatus(
    await analyticsInvoke<unknown>("sign_in_cloud_server", {
      managerUrl,
      displayName,
    }),
  );
  if (!status) {
    throw new Error("The machdoch.cloud sign-in payload was invalid.");
  }
  return status;
};

export const cancelCloudSignIn = async (): Promise<void> => {
  if (!canInvokeTauriCommands()) return;
  await analyticsInvoke("cancel_cloud_sign_in");
};

export const defaultCloudClientName = async (): Promise<string> =>
  canInvokeTauriCommands()
    ? analyticsInvoke<string>("default_cloud_client_name")
    : "";

export const reconnectCloudServer =
  async (): Promise<FleetConnectionStatus> => {
    if (!canInvokeTauriCommands()) {
      throw new Error(
        "machdoch.cloud reconnect is only available in the desktop app.",
      );
    }
    const status = normalizeFleetConnectionStatus(
      await analyticsInvoke<unknown>("reconnect_cloud_server"),
    );
    if (!status) {
      throw new Error("The machdoch.cloud reconnect payload was invalid.");
    }
    return status;
  };

export const resetCloudServerConnection =
  async (): Promise<FleetConnectionStatus> => {
    if (!canInvokeTauriCommands()) {
      return { enabled: false, phase: "disabled" };
    }
    const status = normalizeFleetConnectionStatus(
      await analyticsInvoke<unknown>("reset_cloud_server_connection"),
    );
    if (!status) {
      throw new Error("The machdoch.cloud reset payload was invalid.");
    }
    return status;
  };

export const getPendingFleetControlCommands = async (): Promise<
  FleetControlCommandEvent[]
> => {
  if (!canInvokeTauriCommands()) {
    return [];
  }
  return analyticsInvoke<FleetControlCommandEvent[]>(
    "get_pending_fleet_control_commands",
  );
};

export const acknowledgeFleetControlCommand = async (
  commandId: string,
  error: string | null = null,
): Promise<boolean> => {
  if (!canInvokeTauriCommands()) {
    return false;
  }
  return analyticsInvoke<boolean>("acknowledge_fleet_control_command", {
    commandId,
    error,
  });
};

export const updateFleetControlShellSnapshot = async (
  snapshot: FleetControlShellSnapshot,
  sessionIds: string[],
): Promise<void> => {
  if (!canInvokeTauriCommands()) {
    return;
  }

  await analyticsInvoke("update_fleet_control_shell_snapshot", {
    snapshot,
    sessionIds,
  });
};

const assertSchedulerDesktopAvailable = (): never => {
  throw new Error("Scheduler management is only available in the desktop app.");
};

const assertRalphDesktopAvailable = (): never => {
  throw new Error(
    "Ralph flow management is only available in the desktop app.",
  );
};

const assertTaskInterviewDesktopAvailable = (): never => {
  throw new Error("Task interviews are only available in the desktop app.");
};

export const assertMcpDesktopAvailable = (): never => {
  throw new Error("MCP management is only available in the desktop app.");
};

const assertInstructionDesktopAvailable = (): never => {
  throw new Error(
    "Instruction management is only available in the desktop app.",
  );
};

const normalizeSchedulerCommandWorkspace = (
  workspaceRoot: string | null | undefined,
): string => {
  return normalizeWorkspaceRoot(workspaceRoot) ?? "";
};

const normalizeMcpCommandWorkspace = (
  workspaceRoot: string | null | undefined,
): string => {
  return normalizeWorkspaceRoot(workspaceRoot) ?? "";
};

const normalizeRalphCommandWorkspace = (
  workspaceRoot: string | null | undefined,
): string => {
  return normalizeWorkspaceRoot(workspaceRoot) ?? "";
};

const normalizeTaskInterviewCommandWorkspace = (
  workspaceRoot: string | null | undefined,
): string => {
  return normalizeWorkspaceRoot(workspaceRoot) ?? "";
};

const normalizeInstructionCommandWorkspace = (
  workspaceRoot: string | null | undefined,
): string => {
  return normalizeWorkspaceRoot(workspaceRoot) ?? "";
};

const runInstructionCommand = async <Result>(
  workspaceRoot: string | null | undefined,
  argumentsList: string[],
  fallback: () => Result,
): Promise<Result> => {
  const remote = getRemoteInstructionPlatform();
  if (remote)
    return remote.invoke<Result>("run_instruction_command", {
      request: {
        workspaceRoot: normalizeInstructionCommandWorkspace(workspaceRoot),
        arguments: argumentsList,
      },
    });
  if (!canInvokeTauriCommands()) {
    return fallback();
  }

  try {
    return await analyticsInvoke<Result>("run_instruction_command", {
      request: {
        workspaceRoot: normalizeInstructionCommandWorkspace(workspaceRoot),
        arguments: argumentsList,
      },
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const listInstructions = async (
  workspaceRoot: string | null | undefined,
): Promise<InstructionRegistryResult> => {
  if (!getRemoteInstructionPlatform() && !canInvokeTauriCommands()) {
    return listPreviewInstructions();
  }
  return runInstructionCommand<InstructionRegistryResult>(
    workspaceRoot,
    ["registry", "list", "--include-content"],
    assertInstructionDesktopAvailable,
  );
};

export const mutateInstructions = async (
  workspaceRoot: string | null | undefined,
  input: InstructionMutationInput,
): Promise<InstructionMutationResult> => {
  if (!getRemoteInstructionPlatform() && !canInvokeTauriCommands()) {
    return mutatePreviewInstructions(input);
  }
  return runInstructionCommand<InstructionMutationResult>(
    workspaceRoot,
    createInstructionMutationArguments(input),
    assertInstructionDesktopAvailable,
  );
};

export const loadWorkspaceGitRepositories = async (
  workspaceRoot: string,
  { refresh = false }: { refresh?: boolean } = {},
): Promise<WorkspaceGitRepositoryDiscovery> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before loading Git information.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return discoverPreviewWorkspaceGitRepositories(normalizedWorkspaceRoot);
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitRepositoryDiscovery>(
      "discover_workspace_git_repositories",
      {
        workspaceRoot: normalizedWorkspaceRoot,
        ...(refresh ? { refresh: true } : {}),
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspaceGitRepositoriesStatus = async (
  workspaceRoot: string,
  { refresh = false }: { refresh?: boolean } = {},
): Promise<WorkspaceGitRepositoriesStatus> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before loading Git information.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspaceGitRepositoriesStatus(normalizedWorkspaceRoot);
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitRepositoriesStatus>(
      "get_workspace_git_repositories_status",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          ...(refresh ? { refresh: true } : {}),
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspaceGitSummary = async (
  workspaceRoot: string,
): Promise<WorkspaceGitSummary | null> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before loading Git information.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspaceGitSummary(normalizedWorkspaceRoot);
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitSummary | null>(
      "get_workspace_git_summary",
      { workspaceRoot: normalizedWorkspaceRoot },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspaceGitFingerprint = async (
  workspaceRoot: string,
): Promise<string> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before loading Git information.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspaceGitFingerprint(normalizedWorkspaceRoot);
  }
  try {
    return await invokeWorkspaceTools<string>("get_workspace_git_fingerprint", {
      workspaceRoot: normalizedWorkspaceRoot,
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export interface WorkspaceGitOverviewView {
  sections?: WorkspaceGitOverviewSection[];
  untrackedFiles?: WorkspaceGitUntrackedFiles;
}

const overviewViewFields = (
  view: WorkspaceGitOverviewView,
): WorkspaceGitOverviewView => ({
  ...(view.sections ? { sections: [...new Set(view.sections)] } : {}),
  ...(view.untrackedFiles ? { untrackedFiles: view.untrackedFiles } : {}),
});

export const loadWorkspaceGitOverview = async (
  workspaceRoot: string,
  repositoryRoot: string,
  view: WorkspaceGitOverviewView = {},
): Promise<WorkspaceGitOverview> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRepositoryRoot = normalizeWorkspaceRoot(repositoryRoot);
  if (!normalizedWorkspaceRoot || !normalizedRepositoryRoot) {
    throw new Error("Select a Git repository before loading its status.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspaceGitOverview(
      normalizedWorkspaceRoot,
      normalizedRepositoryRoot,
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitOverview>(
      "get_workspace_git_overview",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          repositoryRoot: normalizedRepositoryRoot,
          ...overviewViewFields(view),
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspaceGitDiff = async (
  workspaceRoot: string,
  repositoryRoot: string,
  relativePath: string,
): Promise<WorkspaceGitDiff> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRepositoryRoot = normalizeWorkspaceRoot(repositoryRoot);
  const normalizedRelativePath = relativePath;
  if (!normalizedWorkspaceRoot || !normalizedRepositoryRoot) {
    throw new Error("Select a Git repository before loading a diff.");
  }
  if (!normalizedRelativePath) {
    throw new Error("Select a changed file to view its diff.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspaceGitDiff(
      normalizedWorkspaceRoot,
      normalizedRepositoryRoot,
      normalizedRelativePath,
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitDiff>(
      "get_workspace_git_diff",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          repositoryRoot: normalizedRepositoryRoot,
          relativePath: normalizedRelativePath,
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspaceGitGraph = async (
  workspaceRoot: string,
  repositoryRoot: string,
  scope: WorkspaceGitGraphScope,
): Promise<WorkspaceGitGraph> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRepositoryRoot = normalizeWorkspaceRoot(repositoryRoot);
  if (!normalizedWorkspaceRoot || !normalizedRepositoryRoot) {
    throw new Error("Select a Git repository before loading its history.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspaceGitGraph(
      normalizedWorkspaceRoot,
      normalizedRepositoryRoot,
      scope,
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitGraph>(
      "get_workspace_git_graph",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          repositoryRoot: normalizedRepositoryRoot,
          scope,
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspaceGitCommit = async (
  workspaceRoot: string,
  repositoryRoot: string,
  commit: string,
  { base, relativePath }: { base?: string; relativePath?: string } = {},
): Promise<WorkspaceGitCommitDetail> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRepositoryRoot = normalizeWorkspaceRoot(repositoryRoot);
  if (!normalizedWorkspaceRoot || !normalizedRepositoryRoot) {
    throw new Error("Select a Git repository before loading a commit.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspaceGitCommit(
      normalizedWorkspaceRoot,
      normalizedRepositoryRoot,
      commit,
      { base, relativePath },
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitCommitDetail>(
      "get_workspace_git_commit",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          repositoryRoot: normalizedRepositoryRoot,
          commit,
          ...(base ? { base } : {}),
          ...(relativePath ? { relativePath } : {}),
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspacePullRequests = async (
  workspaceRoot: string,
  repositoryRoot: string,
): Promise<WorkspacePullRequestOverview> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRepositoryRoot = normalizeWorkspaceRoot(repositoryRoot);
  if (!normalizedWorkspaceRoot || !normalizedRepositoryRoot) {
    throw new Error("Select a Git repository before loading pull requests.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspacePullRequests(
      normalizedWorkspaceRoot,
      normalizedRepositoryRoot,
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspacePullRequestOverview>(
      "get_workspace_pull_requests",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          repositoryRoot: normalizedRepositoryRoot,
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

const createWorkspaceGitActionFields = (
  options: WorkspaceGitActionOptions,
): WorkspaceGitActionOptions => {
  const fields: WorkspaceGitActionOptions = {};
  for (const key of [
    "worktreePath",
    "branchName",
    "startPoint",
    "parentBranch",
    "remoteName",
    "remoteUrl",
    "message",
    "stashRef",
    "commit",
    "tagName",
    "target",
    "title",
    "baseBranch",
  ] as const) {
    const value = options[key]?.trim();
    if (value) fields[key] = value;
  }
  if (options.paths?.length) fields.paths = options.paths;
  if (options.branchNames?.length) fields.branchNames = options.branchNames;
  const coAuthors = options.coAuthors
    ?.map((entry) => entry.trim())
    .filter(Boolean);
  if (coAuthors?.length) fields.coAuthors = coAuthors;
  for (const key of [
    "includeUntracked",
    "force",
    "draft",
    "amend",
    "signOff",
    "pushAfterCommit",
    "remote",
  ] as const) {
    if (options[key]) fields[key] = true;
  }
  if (options.resetMode) fields.resetMode = options.resetMode;
  if (options.side) fields.side = options.side;
  if (options.patch) {
    fields.patch = options.patch;
    fields.patchTarget = options.patchTarget ?? "index";
    fields.reverse = options.reverse ?? false;
  }
  if (options.body !== undefined) fields.body = options.body;
  return fields;
};

export const runWorkspaceGitAction = async (
  workspaceRoot: string,
  repositoryRoot: string,
  action: WorkspaceGitAction,
  options: WorkspaceGitActionOptions = {},
  view: WorkspaceGitOverviewView = {},
): Promise<WorkspaceGitOverview> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRepositoryRoot = normalizeWorkspaceRoot(repositoryRoot);
  if (!normalizedWorkspaceRoot || !normalizedRepositoryRoot) {
    throw new Error("Select a Git repository before running an action.");
  }
  const fields = createWorkspaceGitActionFields(options);
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return runPreviewWorkspaceGitAction(
      normalizedWorkspaceRoot,
      normalizedRepositoryRoot,
      action,
      fields,
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitOverview>(
      "run_workspace_git_action",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          repositoryRoot: normalizedRepositoryRoot,
          action,
          ...fields,
          ...overviewViewFields(view),
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const loadWorkspaceGitBranchStatus = async (
  workspaceRoot: string,
  branchName: string | null,
  { fetch = false }: { fetch?: boolean } = {},
): Promise<WorkspaceGitBranchStatus> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before loading Git information.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return loadPreviewWorkspaceGitBranchStatus(
      normalizedWorkspaceRoot,
      branchName,
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitBranchStatus>(
      "get_workspace_git_branch_status",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          ...(branchName ? { branchName } : {}),
          ...(fetch ? { fetch: true } : {}),
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const switchWorkspaceGitBranches = async (
  workspaceRoot: string,
  targets: readonly WorkspaceGitBranchSwitchTarget[],
  stashChanges: boolean,
): Promise<WorkspaceGitBranchSwitchResult[]> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    throw new Error("Select a workspace before switching branches.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return switchPreviewWorkspaceGitBranches(
      normalizedWorkspaceRoot,
      targets,
      stashChanges,
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspaceGitBranchSwitchResult[]>(
      "switch_workspace_git_branches",
      {
        request: {
          workspaceRoot: normalizedWorkspaceRoot,
          targets,
          stashChanges,
        },
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const WORKSPACE_RUN_STATE_EVENT = "workspace-run-state-changed";
export const WORKSPACE_RUN_LOG_EVENT = "workspace-run-log-appended";

export const loadWorkspaceRunConfigurationDocument = async (
  workspaceRoot: string,
): Promise<WorkspaceRunConfigurationDocument> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform())
    return loadPreviewWorkspaceRunDocument();
  try {
    return await invokeWorkspaceTools<WorkspaceRunConfigurationDocument>(
      "get_workspace_run_configuration_document",
      { workspaceRoot: root },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const loadWorkspaceRunSnapshot = async (
  workspaceRoot: string,
): Promise<WorkspaceRunSnapshot> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform())
    return loadPreviewWorkspaceRunSnapshot(root);
  try {
    return await invokeWorkspaceTools<WorkspaceRunSnapshot>(
      "get_workspace_run_snapshot",
      { workspaceRoot: root },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const saveWorkspaceRunConfigurationDocument = async (
  workspaceRoot: string,
  document: WorkspaceRunConfigurationDocument,
): Promise<WorkspaceRunSnapshot> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return savePreviewWorkspaceRunDocument(root, document);
  }
  try {
    return await invokeWorkspaceTools<WorkspaceRunSnapshot>(
      "save_workspace_run_configuration_document",
      {
        request: {
          workspaceRoot: root,
          ...(getRemoteWorkspacePlatform()
            ? {
                documentBase64: encodeWorkspaceFileContent(
                  JSON.stringify(document),
                ),
              }
            : { document }),
        },
      },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

const runWorkspaceConfigurationAction = async (
  action:
    | "start_workspace_run_configuration"
    | "stop_workspace_run_configuration"
    | "restart_workspace_run_configuration",
  workspaceRoot: string,
  configurationId?: string,
  inputs?: WorkspaceRunInputValues,
): Promise<WorkspaceRunSnapshot> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform())
    return runPreviewWorkspaceRunAction(
      root,
      action === "start_workspace_run_configuration"
        ? "start"
        : action === "stop_workspace_run_configuration"
          ? "stop"
          : "restart",
      configurationId,
      inputs,
    );
  try {
    return await invokeWorkspaceTools<WorkspaceRunSnapshot>(action, {
      request: {
        workspaceRoot: root,
        ...(configurationId?.trim()
          ? { configurationId: configurationId.trim() }
          : {}),
        ...(inputs ? { inputs } : {}),
      },
    });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const startWorkspaceRunConfiguration = async (
  workspaceRoot: string,
  configurationId?: string,
  inputs?: WorkspaceRunInputValues,
): Promise<WorkspaceRunSnapshot> =>
  runWorkspaceConfigurationAction(
    "start_workspace_run_configuration",
    workspaceRoot,
    configurationId,
    inputs,
  );

export const stopWorkspaceRunConfiguration = async (
  workspaceRoot: string,
  configurationId?: string,
): Promise<WorkspaceRunSnapshot> =>
  runWorkspaceConfigurationAction(
    "stop_workspace_run_configuration",
    workspaceRoot,
    configurationId,
  );

export const restartWorkspaceRunConfiguration = async (
  workspaceRoot: string,
  configurationId?: string,
  inputs?: WorkspaceRunInputValues,
): Promise<WorkspaceRunSnapshot> =>
  runWorkspaceConfigurationAction(
    "restart_workspace_run_configuration",
    workspaceRoot,
    configurationId,
    inputs,
  );

export const runWorkspaceRunDetection = async (
  workspaceRoot: string,
): Promise<unknown> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    throw new Error("Run detection is only available in the desktop app.");
  }
  try {
    return await invokeWorkspaceTools<unknown>(
      "run_workspace_run_detection_command",
      { workspaceRoot: root },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const precheckWorkspaceRunConfigurationJson = async (
  workspaceRoot: string,
  documentJson: string,
): Promise<WorkspaceRunConfigurationDocument> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return precheckPreviewWorkspaceRunJson(documentJson);
  }
  try {
    return await invokeWorkspaceTools<WorkspaceRunConfigurationDocument>(
      "precheck_workspace_run_configuration_json",
      {
        request: {
          workspaceRoot: root,
          ...(getRemoteWorkspacePlatform()
            ? { documentBase64: encodeWorkspaceFileContent(documentJson) }
            : { documentJson }),
        },
      },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const listenWorkspaceRunState = async (
  listener: (snapshot: WorkspaceRunSnapshot) => void,
  workspaceRoot?: string,
): Promise<() => void> => {
  const remote = getRemoteWorkspacePlatform();
  if (remote) {
    if (!workspaceRoot) throw new Error("Select a workspace first.");
    return remote.subscribeRunState(workspaceRoot, listener);
  }
  if (!canInvokeTauriCommands()) return () => undefined;
  return listen<WorkspaceRunSnapshot>(WORKSPACE_RUN_STATE_EVENT, (event) => {
    listener(event.payload);
  });
};

export const listenWorkspaceRunLogs = async (
  listener: (batch: WorkspaceRunLogBatch) => void,
): Promise<() => void> => {
  if (!canInvokeTauriCommands()) return () => undefined;
  return listen<WorkspaceRunLogBatch>(WORKSPACE_RUN_LOG_EVENT, (event) => {
    listener(event.payload);
  });
};

const requireWorkspaceRoot = (workspaceRoot: string): string => {
  const normalized = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalized) throw new Error("Select a workspace first.");
  return normalized;
};

const requireTerminalWorkspaceRoot = (workspaceRoot: string): string => {
  if (!workspaceRoot.trim()) throw new Error("Select a workspace first.");
  return workspaceRoot;
};

const requireWorkspaceRelativePath = (relativePath: string): string => {
  if (!relativePath) throw new Error("Expected a workspace-relative path.");
  return relativePath;
};

const normalizeWorkspaceToolsError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export const listWorkspaceDirectory = async (
  workspaceRoot: string,
  relativePath = ".",
  offset = 0,
): Promise<WorkspaceDirectoryPage> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  const path = requireWorkspaceRelativePath(relativePath);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("The directory page offset is invalid.");
  }
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return listPreviewWorkspaceDirectory(path, offset);
  }
  try {
    return await invokeWorkspaceTools<WorkspaceDirectoryPage>(
      "list_workspace_directory",
      { workspaceRoot: root, relativePath: path, offset },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const readWorkspaceFile = async (
  workspaceRoot: string,
  relativePath: string,
): Promise<WorkspaceFileDocument> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  const path = requireWorkspaceRelativePath(relativePath);
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform())
    return readPreviewWorkspaceFile(path);
  try {
    return await invokeWorkspaceTools<WorkspaceFileDocument>(
      "read_workspace_file",
      { workspaceRoot: root, relativePath: path },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const saveWorkspaceFile = async (
  workspaceRoot: string,
  relativePath: string,
  content: string,
  expectedRevision: string,
  options: { force?: boolean; bom?: boolean } = {},
): Promise<WorkspaceFileSaveResult> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  const path = requireWorkspaceRelativePath(relativePath);
  if (!expectedRevision) throw new Error("Reload the file before saving.");
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return savePreviewWorkspaceFile(
      path,
      content,
      expectedRevision,
      options.force ?? false,
      options.bom ?? false,
    );
  }
  try {
    return await invokeWorkspaceTools<WorkspaceFileSaveResult>(
      "save_workspace_file",
      {
        request: {
          workspaceRoot: root,
          relativePath: path,
          ...(getRemoteWorkspacePlatform()
            ? { contentBase64: encodeWorkspaceFileContent(content) }
            : { content }),
          expectedRevision,
          force: options.force ?? false,
          bom: options.bom ?? false,
        },
      },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const createWorkspaceEntry = async (
  workspaceRoot: string,
  parentPath: string,
  name: string,
  kind: WorkspaceEntryKind,
): Promise<string> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  const parent = requireWorkspaceRelativePath(parentPath);
  if (!name) throw new Error("Enter a name.");
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return createPreviewWorkspaceEntry(parent, name, kind);
  }
  try {
    return await invokeWorkspaceTools<string>("create_workspace_entry", {
      request: { workspaceRoot: root, parentPath: parent, name, kind },
    });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const renameWorkspaceEntry = async (
  workspaceRoot: string,
  relativePath: string,
  name: string,
): Promise<string> => {
  const root = requireWorkspaceRoot(workspaceRoot);
  const path = requireWorkspaceRelativePath(relativePath);
  if (!name) throw new Error("Enter a name.");
  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return renamePreviewWorkspaceEntry(path, name);
  }
  try {
    return await invokeWorkspaceTools<string>("rename_workspace_entry", {
      request: { workspaceRoot: root, relativePath: path, name },
    });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const discoverWorkspaceShells = async (
  workspaceRoot: string,
): Promise<WorkspaceShellDiscovery> => {
  const remote = getRemoteWorkspacePlatform();
  if (remote) {
    return remote.transport.invoke("discover_workspace_shells", {
      workspaceRoot: requireTerminalWorkspaceRoot(workspaceRoot),
    });
  }
  if (!canInvokeTauriCommands()) return discoverPreviewWorkspaceShells();
  try {
    return await analyticsInvoke<WorkspaceShellDiscovery>(
      "discover_workspace_shells",
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const startWorkspaceTerminal = async (
  workspaceRoot: string,
  shellId: string,
  columns: number,
  rows: number,
  onEvent: (event: WorkspaceTerminalEvent) => void,
  cwd?: string,
): Promise<WorkspaceTerminalStarted> => {
  const root = requireTerminalWorkspaceRoot(workspaceRoot);
  if (!shellId) throw new Error("Choose a shell.");
  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.startTerminal(root, shellId, columns, rows, onEvent, cwd);
  if (!canInvokeTauriCommands()) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 200));
    return startPreviewWorkspaceTerminal(root, shellId, onEvent);
  }
  const channel = new tauriCore.Channel<WorkspaceTerminalEvent>();
  channel.onmessage = onEvent;
  try {
    return await analyticsInvoke<WorkspaceTerminalStarted>(
      "start_workspace_terminal",
      {
        request: {
          workspaceRoot: root,
          shellId,
          columns: Math.round(columns),
          rows: Math.round(rows),
          ...(cwd ? { cwd } : {}),
        },
        onEvent: channel,
      },
    );
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const writeWorkspaceTerminal = async (
  sessionId: string,
  data: string,
): Promise<void> => {
  if (!sessionId) throw new Error("This terminal is no longer running.");
  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.terminalCommand("write_workspace_terminal", sessionId, {
      data,
    });
  if (!canInvokeTauriCommands()) {
    writePreviewWorkspaceTerminal(sessionId, data);
    return;
  }
  try {
    await analyticsInvoke("write_workspace_terminal", { sessionId, data });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const writeWorkspaceTerminalBinary = async (
  sessionId: string,
  data: string,
): Promise<void> => {
  if (!sessionId) throw new Error("This terminal is no longer running.");
  const encoded = encodeBinaryStringAsBase64(data);
  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.terminalCommand(
      "write_workspace_terminal_binary",
      sessionId,
      { data: encoded },
    );
  if (!canInvokeTauriCommands()) {
    writePreviewWorkspaceTerminal(sessionId, data);
    return;
  }
  try {
    await analyticsInvoke("write_workspace_terminal_binary", {
      sessionId,
      data: encoded,
    });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const acknowledgeWorkspaceTerminalOutput = async (
  sessionId: string,
  bytes: number,
): Promise<void> => {
  const remote = getRemoteWorkspacePlatform();
  if (sessionId && remote)
    return remote.terminalCommand(
      "acknowledge_workspace_terminal_output",
      sessionId,
      { bytes: Math.max(0, Math.round(bytes)) },
    );
  if (!sessionId || !canInvokeTauriCommands()) return;
  try {
    await analyticsInvoke("acknowledge_workspace_terminal_output", {
      sessionId,
      bytes: Math.max(0, Math.round(bytes)),
    });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const resizeWorkspaceTerminal = async (
  sessionId: string,
  columns: number,
  rows: number,
): Promise<void> => {
  const remote = getRemoteWorkspacePlatform();
  if (sessionId && remote)
    return remote.terminalCommand("resize_workspace_terminal", sessionId, {
      columns: Math.round(columns),
      rows: Math.round(rows),
    });
  if (!sessionId || !canInvokeTauriCommands()) return;
  try {
    await analyticsInvoke("resize_workspace_terminal", {
      sessionId,
      columns: Math.round(columns),
      rows: Math.round(rows),
    });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const stopWorkspaceTerminal = async (
  sessionId: string,
): Promise<void> => {
  if (!sessionId) return;
  const remote = getRemoteWorkspacePlatform();
  if (remote) return remote.stopTerminal(sessionId);
  if (!canInvokeTauriCommands()) {
    stopPreviewWorkspaceTerminal(sessionId);
    return;
  }
  try {
    await analyticsInvoke("stop_workspace_terminal", { sessionId });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const stopWorkspaceTerminals = async (
  workspaceRoot: string,
): Promise<number> => {
  const root = requireTerminalWorkspaceRoot(workspaceRoot);
  const remote = getRemoteWorkspacePlatform();
  if (remote) return remote.stopTerminals(root);
  if (!canInvokeTauriCommands()) {
    return stopPreviewWorkspaceTerminals(root);
  }
  try {
    return await analyticsInvoke<number>("stop_workspace_terminals", {
      workspaceRoot: root,
    });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const openWorkspaceTerminalHost = async (
  workspaceRoot: string,
  terminalId: string,
): Promise<void> => {
  const root = requireTerminalWorkspaceRoot(workspaceRoot);
  if (!terminalId) return;
  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.transport.invoke("open_workspace_terminal_host", {
      workspaceRoot: root,
      terminalId,
    });
  if (!canInvokeTauriCommands()) return;
  try {
    await analyticsInvoke("open_workspace_terminal_host", {
      workspaceRoot: root,
      terminalId,
    });
  } catch (error) {
    throw normalizeWorkspaceToolsError(error);
  }
};

export const runMcpCommand = async <Result>(
  workspaceRoot: string | null | undefined,
  argumentsList: string[],
  fallback: () => Result,
): Promise<Result> => {
  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.transport.invoke<Result>("run_mcp_command", {
      request: {
        workspaceRoot: requireWorkspaceRoot(
          normalizeMcpCommandWorkspace(workspaceRoot),
        ),
        arguments: argumentsList,
      },
    });
  if (!canInvokeTauriCommands()) {
    return fallback();
  }

  try {
    return await analyticsInvoke<Result>("run_mcp_command", {
      request: {
        workspaceRoot: normalizeMcpCommandWorkspace(workspaceRoot),
        arguments: argumentsList,
      },
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const listMcpServers = async (
  workspaceRoot: string | null | undefined,
  includeDisabled = false,
): Promise<McpCommandServersResult> => {
  const argumentsList = includeDisabled
    ? ["servers", "--include-disabled"]
    : ["servers"];

  return runMcpCommand(workspaceRoot, argumentsList, () => ({
    workspaceRoot: normalizeMcpCommandWorkspace(workspaceRoot),
    servers: [],
  }));
};

export const searchMachdochCloudIssues = (
  workspaceRoot: string,
  query: string,
): Promise<unknown> =>
  runMcpCommand(
    workspaceRoot,
    [
      "call-tool",
      "machdoch-cloud",
      "list_issues",
      "--arguments-json",
      JSON.stringify({ query }),
    ],
    () => searchPreviewCloudIssues(workspaceRoot, query),
  );

export const listMcpCachedCapabilities = async (
  workspaceRoot: string | null | undefined,
): Promise<McpCommandCacheResult> => {
  return runMcpCommand(workspaceRoot, ["cache"], () => ({
    workspaceRoot: normalizeMcpCommandWorkspace(workspaceRoot),
    servers: {},
  }));
};

export const discoverMcpServer = async (
  workspaceRoot: string | null | undefined,
  serverId: string,
): Promise<McpCommandDiscoveryResult> => {
  const normalizedServerId = serverId.trim();

  if (!normalizedServerId) {
    throw new Error("Expected an MCP server id.");
  }

  return runMcpCommand(
    workspaceRoot,
    ["discover", normalizedServerId],
    assertMcpDesktopAvailable,
  );
};

export const refreshMcpDiscoveryCache = async (
  workspaceRoot: string | null | undefined,
  serverId: string,
): Promise<McpCommandDiscoveryResult> => {
  const normalizedServerId = serverId.trim();

  if (!normalizedServerId) {
    throw new Error("Expected an MCP server id.");
  }

  return runMcpCommand(
    workspaceRoot,
    ["refresh", normalizedServerId],
    assertMcpDesktopAvailable,
  );
};

export const beginMcpOAuth = async (
  workspaceRoot: string | null | undefined,
  serverId: string,
): Promise<McpCommandOAuthResult> => {
  const normalizedServerId = serverId.trim();

  if (!normalizedServerId) {
    throw new Error("Expected an MCP server id.");
  }

  return runMcpCommand(
    workspaceRoot,
    ["oauth-start", normalizedServerId],
    assertMcpDesktopAvailable,
  );
};

export const authorizeMcpOAuth = async (
  workspaceRoot: string | null | undefined,
  serverId: string,
): Promise<McpCommandOAuthResult> => {
  const normalizedServerId = serverId.trim();

  if (!normalizedServerId) {
    throw new Error("Expected an MCP server id.");
  }

  return runMcpCommand(
    workspaceRoot,
    ["oauth-authorize", normalizedServerId],
    assertMcpDesktopAvailable,
  );
};

export const finishMcpOAuth = async (
  workspaceRoot: string | null | undefined,
  serverId: string,
  authorizationResponse: string,
): Promise<McpCommandOAuthResult> => {
  const normalizedServerId = serverId.trim();
  const normalizedAuthorizationResponse = authorizationResponse.trim();

  if (!normalizedServerId) {
    throw new Error("Expected an MCP server id.");
  }

  if (!normalizedAuthorizationResponse) {
    throw new Error("Expected an OAuth callback URL or authorization code.");
  }

  return runMcpCommand(
    workspaceRoot,
    ["oauth-finish", normalizedServerId, normalizedAuthorizationResponse],
    assertMcpDesktopAvailable,
  );
};

export const openMcpOAuthAuthorizationUrl = async (
  authorizationUrl: string,
): Promise<void> => {
  const parsedUrl = new URL(authorizationUrl);

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("OAuth authorization URL must use HTTP or HTTPS.");
  }

  if (tauriCore.isTauri()) {
    try {
      await openUrl(parsedUrl.href);
      return;
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(parsedUrl.href, "_blank", "noopener,noreferrer");
    return;
  }

  throw new Error("The OAuth authorization URL could not be opened.");
};

const runRalphCommand = async <Result>(
  workspaceRoot: string | null | undefined,
  argumentsList: string[],
  fallback: () => Result,
  options?: { taskId?: string },
): Promise<Result> => {
  const remote = getRemoteRalphPlatform() ?? getRemoteSchedulerPlatform();
  if (remote)
    return remote.invoke<Result>("run_ralph_command", {
      request: {
        workspaceRoot: normalizeRalphCommandWorkspace(workspaceRoot),
        arguments: argumentsList,
        ...(options?.taskId ? { taskId: options.taskId } : {}),
      },
    });

  if (!canInvokeTauriCommands()) {
    return fallback();
  }

  try {
    return await analyticsInvoke<Result>("run_ralph_command", {
      request: {
        workspaceRoot: normalizeRalphCommandWorkspace(workspaceRoot),
        arguments: argumentsList,
        ...(options?.taskId ? { taskId: options.taskId } : {}),
      },
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

const runTaskInterviewCommand = async <Result>(
  workspaceRoot: string | null | undefined,
  argumentsList: string[],
  fallback: () => Result,
  options: { taskId: string; sessionId: string },
): Promise<Result> => {
  const taskId = options.taskId.trim();
  const sessionId = options.sessionId.trim();

  if (!taskId || !sessionId) {
    throw new Error("Task Interview requires a task ID and session owner.");
  }

  if (!canInvokeTauriCommands()) {
    return fallback();
  }

  try {
    return await analyticsInvoke<Result>("run_task_interview_command", {
      request: {
        workspaceRoot: normalizeTaskInterviewCommandWorkspace(workspaceRoot),
        arguments: argumentsList,
        taskId,
        sessionId,
      },
    });
  } catch (error) {
    throw normalizeDesktopTaskRunError(error);
  }
};

const createRalphRunArguments = (input: RalphRunFlowInput): string[] => {
  const normalizedName = input.name.trim();

  if (!normalizedName) {
    throw new Error("Expected a Ralph flow id or alias.");
  }

  const argumentsList = ["run", normalizedName];
  if (input.isolated) argumentsList.push("--isolated");

  appendSchedulerOption(argumentsList, "--scope", input.scope);
  appendSchedulerOption(argumentsList, "--mode", input.mode);
  appendSchedulerOption(argumentsList, "--runtime-provider", input.provider);
  appendSchedulerOption(
    argumentsList,
    "--model",
    normalizeSchedulerCliString(input.model),
  );
  appendSchedulerOption(argumentsList, "--reasoning", input.reasoning);
  appendSchedulerOption(
    argumentsList,
    "--max-transitions",
    input.maxTransitions,
  );

  for (const [name, value] of Object.entries(input.params ?? {})) {
    const normalizedParamName = name.trim();

    if (!normalizedParamName) {
      continue;
    }

    argumentsList.push("--param");
    argumentsList.push(`${normalizedParamName}=${value}`);
  }

  return argumentsList;
};

const createRalphResumeArguments = (input: RalphResumeRunInput): string[] => {
  const normalizedRunId = input.runId.trim();

  if (!normalizedRunId) {
    throw new Error("Expected a Ralph run id.");
  }

  const argumentsList = ["resume", normalizedRunId];

  if (input.retryCurrent) {
    argumentsList.push("--retry-current");
  } else if (input.inputResponse) {
    argumentsList.push("--input-json");
    argumentsList.push(JSON.stringify(input.inputResponse));
  } else {
    throw new Error(
      "Expected a Ralph input response or retry-current request.",
    );
  }

  appendSchedulerOption(argumentsList, "--scope", input.scope);
  appendSchedulerOption(argumentsList, "--mode", input.mode);
  appendSchedulerOption(argumentsList, "--runtime-provider", input.provider);
  appendSchedulerOption(
    argumentsList,
    "--model",
    normalizeSchedulerCliString(input.model),
  );
  appendSchedulerOption(argumentsList, "--reasoning", input.reasoning);
  appendSchedulerOption(
    argumentsList,
    "--max-transitions",
    input.maxTransitions,
  );

  return argumentsList;
};

const createRalphCreateArguments = (input: RalphCreateFlowInput): string[] => {
  const prompt = input.prompt.trim();

  if (!prompt) {
    throw new Error("Expected a prompt before creating a Ralph flow.");
  }

  const argumentsList = ["create"];

  appendSchedulerOption(argumentsList, "--scope", input.scope);
  appendSchedulerOption(argumentsList, "--mode", input.mode);
  appendSchedulerOption(argumentsList, "--runtime-provider", input.provider);
  appendSchedulerOption(
    argumentsList,
    "--model",
    normalizeSchedulerCliString(input.model),
  );
  appendSchedulerOption(argumentsList, "--reasoning", input.reasoning);
  appendSchedulerOption(
    argumentsList,
    "--name",
    normalizeSchedulerCliString(input.name),
  );
  appendSchedulerOption(argumentsList, "--prompt", prompt);
  appendSchedulerOption(
    argumentsList,
    "--existing-flow-json",
    input.existingFlow ? JSON.stringify(input.existingFlow) : undefined,
  );
  appendSchedulerOption(
    argumentsList,
    "--expected-fingerprint",
    input.expectedFingerprint,
  );
  appendSchedulerOption(argumentsList, "--flow-target", input.target);
  appendSchedulerOption(
    argumentsList,
    "--generation-mode",
    input.generationMode,
  );
  appendSchedulerOption(argumentsList, "--max-rounds", input.maxRounds);

  return argumentsList;
};

const createRalphGenerationInterviewArguments = (
  input: RalphGenerationInterviewInput,
): string[] => {
  const prompt = input.prompt.trim();

  if (!prompt) {
    throw new Error(
      "Expected a prompt before starting a Ralph generation interview.",
    );
  }

  const argumentsList = ["interview"];

  appendSchedulerOption(argumentsList, "--scope", input.scope);
  appendSchedulerOption(argumentsList, "--mode", input.mode);
  appendSchedulerOption(argumentsList, "--runtime-provider", input.provider);
  appendSchedulerOption(
    argumentsList,
    "--model",
    normalizeSchedulerCliString(input.model),
  );
  appendSchedulerOption(argumentsList, "--reasoning", input.reasoning);
  appendSchedulerOption(
    argumentsList,
    "--name",
    normalizeSchedulerCliString(input.name),
  );
  appendSchedulerOption(argumentsList, "--prompt", prompt);
  appendSchedulerOption(
    argumentsList,
    "--existing-flow-json",
    input.existingFlow ? JSON.stringify(input.existingFlow) : undefined,
  );
  appendSchedulerOption(argumentsList, "--flow-target", input.target);
  appendSchedulerOption(argumentsList, "--max-rounds", input.maxTurns);
  const answerComments =
    input.answerComments && Object.keys(input.answerComments).length > 0
      ? input.answerComments
      : undefined;

  if (input.session || input.answers || answerComments) {
    appendSchedulerOption(
      argumentsList,
      "--input-json",
      JSON.stringify({
        ...(input.session ? { session: input.session } : {}),
        ...(input.answers ? { answers: input.answers } : {}),
        ...(answerComments ? { answerComments } : {}),
      }),
    );
  }

  return argumentsList;
};

const createTaskInterviewArguments = (input: TaskInterviewInput): string[] => {
  const prompt = input.prompt.trim();

  if (!prompt) {
    throw new Error("Expected a prompt before starting a task interview.");
  }

  const argumentsList = ["--prompt", prompt];

  appendSchedulerOption(argumentsList, "--mode", input.mode);
  appendSchedulerOption(argumentsList, "--runtime-provider", input.provider);
  appendSchedulerOption(
    argumentsList,
    "--model",
    normalizeSchedulerCliString(input.model),
  );
  appendSchedulerOption(argumentsList, "--reasoning", input.reasoning);
  appendSchedulerOption(argumentsList, "--max-rounds", input.maxTurns);
  const answerComments =
    input.answerComments && Object.keys(input.answerComments).length > 0
      ? input.answerComments
      : undefined;

  const contextNotes = (input.contextNotes ?? []).filter(
    (note) => note.trim().length > 0,
  );

  if (
    input.session ||
    contextNotes.length > 0 ||
    input.answers ||
    answerComments
  ) {
    appendSchedulerOption(
      argumentsList,
      "--input-json",
      JSON.stringify({
        ...(input.session ? { session: input.session } : {}),
        ...(contextNotes.length > 0 ? { contextNotes } : {}),
        ...(input.answers ? { answers: input.answers } : {}),
        ...(answerComments ? { answerComments } : {}),
      }),
    );
  }

  return argumentsList;
};

const createRalphSaveArguments = (input: RalphSaveFlowInput): string[] => {
  const flowId = input.flow.id.trim();

  if (!flowId) {
    throw new Error("Expected a Ralph flow id.");
  }

  return [
    "save",
    flowId,
    ...(input.scope ? ["--scope", input.scope] : []),
    ...(input.expectedFingerprint
      ? ["--expected-fingerprint", input.expectedFingerprint]
      : []),
    "--flow-json",
    JSON.stringify(input.flow),
  ];
};

const createRalphDeleteArguments = (
  name: string,
  scope?: RalphFlowScope,
): string[] => {
  const normalizedName = name.trim();

  if (!normalizedName) {
    throw new Error("Expected a Ralph flow id or alias.");
  }

  return ["delete", normalizedName, ...(scope ? ["--scope", scope] : [])];
};

const createRalphRestoreArguments = (
  input: RalphRestoreFlowRevisionInput,
): string[] => {
  const flowId = input.name.trim();
  const revisionId = input.revision.trim();

  if (!flowId) {
    throw new Error("Expected a Ralph flow id or alias.");
  }

  if (!revisionId) {
    throw new Error("Expected a Ralph revision id.");
  }

  return [
    "restore",
    flowId,
    ...(input.scope ? ["--scope", input.scope] : []),
    ...(input.expectedFingerprint
      ? ["--expected-fingerprint", input.expectedFingerprint]
      : []),
    "--revision",
    revisionId,
  ];
};

export const loadRalphSnapshot = async (
  workspaceRoot: string,
  scope?: RalphFlowScope,
): Promise<RalphSnapshot> => {
  return runRalphCommand(
    workspaceRoot,
    ["snapshot", ...(scope ? ["--scope", scope] : [])],
    () => ({
      workspaceRoot: normalizeRalphCommandWorkspace(workspaceRoot),
      scopes: [],
    }),
  );
};

export const listRalphFlows = async (
  workspaceRoot: string | null | undefined,
  scope?: RalphFlowScope,
): Promise<RalphListFlowsResult> => {
  return runRalphCommand(
    workspaceRoot,
    ["list", ...(scope ? ["--scope", scope] : [])],
    () => ({
      workspaceRoot: normalizeRalphCommandWorkspace(workspaceRoot),
      ...(scope ? { scope } : {}),
      flows: [],
    }),
  );
};

export const showRalphFlow = async (
  workspaceRoot: string | null | undefined,
  name: string,
  scope?: RalphFlowScope,
): Promise<RalphFlowResult> => {
  const normalizedName = name.trim();

  if (!normalizedName) {
    throw new Error("Expected a Ralph flow id or alias.");
  }

  return runRalphCommand(
    workspaceRoot,
    ["show", normalizedName, ...(scope ? ["--scope", scope] : [])],
    assertRalphDesktopAvailable,
  );
};

export const validateRalphFlow = async (
  workspaceRoot: string | null | undefined,
  name: string,
  scope?: RalphFlowScope,
): Promise<RalphValidateFlowResult> => {
  const normalizedName = name.trim();

  if (!normalizedName) {
    throw new Error("Expected a Ralph flow id or alias.");
  }

  return runRalphCommand(
    workspaceRoot,
    ["validate", normalizedName, ...(scope ? ["--scope", scope] : [])],
    assertRalphDesktopAvailable,
  );
};

export const listRalphFlowRevisions = async (
  workspaceRoot: string | null | undefined,
  name: string,
  scope?: RalphFlowScope,
): Promise<RalphListFlowRevisionsResult> => {
  const normalizedName = name.trim();

  if (!normalizedName) {
    throw new Error("Expected a Ralph flow id or alias.");
  }

  return runRalphCommand(
    workspaceRoot,
    ["revisions", normalizedName, ...(scope ? ["--scope", scope] : [])],
    () => ({
      flow: normalizedName,
      ...(scope ? { scope } : {}),
      revisions: [],
    }),
  );
};

export const listRalphRuns = async (
  workspaceRoot: string | null | undefined,
  flowId?: string,
  scope?: RalphFlowScope,
): Promise<RalphListRunsResult> => {
  const normalizedFlowId = flowId?.trim();

  return runRalphCommand(
    workspaceRoot,
    [
      "runs",
      ...(normalizedFlowId ? [normalizedFlowId] : []),
      ...(scope ? ["--scope", scope] : []),
    ],
    () => ({ runs: [] }),
  );
};

export const showRalphRunLog = async (
  workspaceRoot: string | null | undefined,
  runId: string,
  kind: "simple" | "trace" = "simple",
  scope?: RalphFlowScope,
): Promise<RalphRunLogResult> => {
  const normalizedRunId = runId.trim();

  if (!normalizedRunId) {
    throw new Error("Expected a Ralph run id.");
  }

  return runRalphCommand(
    workspaceRoot,
    [
      "log",
      normalizedRunId,
      ...(kind === "trace" ? ["--trace"] : []),
      ...(scope ? ["--scope", scope] : []),
    ],
    assertRalphDesktopAvailable,
  );
};

export const showRalphRunDetail = async (
  workspaceRoot: string | null | undefined,
  runId: string,
  scope?: RalphFlowScope,
): Promise<RalphRunDetailResult> => {
  const normalizedRunId = runId.trim();

  if (!normalizedRunId) {
    throw new Error("Expected a Ralph run id.");
  }

  return runRalphCommand(
    workspaceRoot,
    ["run-detail", normalizedRunId, ...(scope ? ["--scope", scope] : [])],
    assertRalphDesktopAvailable,
  );
};

export const createRalphFlow = async (
  workspaceRoot: string | null | undefined,
  input: RalphCreateFlowInput,
): Promise<RalphCreateFlowResult> => {
  return runRalphCommand(
    workspaceRoot,
    createRalphCreateArguments(input),
    assertRalphDesktopAvailable,
    input.taskId ? { taskId: input.taskId } : undefined,
  );
};

export const runRalphGenerationInterview = async (
  workspaceRoot: string | null | undefined,
  input: RalphGenerationInterviewInput,
): Promise<RalphGenerationInterviewResult> => {
  return runRalphCommand(
    workspaceRoot,
    createRalphGenerationInterviewArguments(input),
    assertRalphDesktopAvailable,
    input.taskId ? { taskId: input.taskId } : undefined,
  );
};

export const runTaskInterview = async (
  workspaceRoot: string | null | undefined,
  input: TaskInterviewInput,
): Promise<TaskInterviewResult> => {
  return runTaskInterviewCommand(
    workspaceRoot,
    createTaskInterviewArguments(input),
    assertTaskInterviewDesktopAvailable,
    { taskId: input.taskId, sessionId: input.sessionId },
  );
};

export const saveRalphFlow = async (
  workspaceRoot: string | null | undefined,
  input: RalphSaveFlowInput,
): Promise<RalphSaveFlowResult> => {
  return runRalphCommand(
    workspaceRoot,
    createRalphSaveArguments(input),
    assertRalphDesktopAvailable,
  );
};

export const deleteRalphFlow = async (
  workspaceRoot: string | null | undefined,
  name: string,
  scope?: RalphFlowScope,
  expectedFingerprint?: string,
): Promise<RalphDeleteFlowResult> => {
  return runRalphCommand(
    workspaceRoot,
    [
      ...createRalphDeleteArguments(name, scope),
      ...(expectedFingerprint
        ? ["--expected-fingerprint", expectedFingerprint]
        : []),
    ],
    assertRalphDesktopAvailable,
  );
};

export const openRalphFlowInExplorer = async (
  workspaceRoot: string | null | undefined,
  name: string,
  scope?: RalphFlowScope,
): Promise<void> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedName = name.trim();

  if (!normalizedName) {
    throw new Error("Expected a Ralph flow id or alias.");
  }

  if (!canInvokeTauriCommands()) {
    return;
  }

  try {
    await analyticsInvoke("open_ralph_flow_in_explorer", {
      request: {
        workspaceRoot: normalizedWorkspaceRoot ?? "",
        flow: normalizedName,
        ...(scope ? { scope } : {}),
      },
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const restoreRalphFlowRevision = async (
  workspaceRoot: string | null | undefined,
  input: RalphRestoreFlowRevisionInput,
): Promise<RalphRestoreFlowRevisionResult> => {
  return runRalphCommand(
    workspaceRoot,
    createRalphRestoreArguments(input),
    assertRalphDesktopAvailable,
  );
};

export const runRalphFlow = async (
  workspaceRoot: string | null | undefined,
  input: RalphRunFlowInput,
): Promise<RalphRunFlowResult> => {
  return runRalphCommand(
    workspaceRoot,
    createRalphRunArguments(input),
    assertRalphDesktopAvailable,
    input.taskId ? { taskId: input.taskId } : undefined,
  );
};

export const resumeRalphRun = async (
  workspaceRoot: string | null | undefined,
  input: RalphResumeRunInput,
): Promise<RalphRunFlowResult> => {
  return runRalphCommand(
    workspaceRoot,
    createRalphResumeArguments(input),
    assertRalphDesktopAvailable,
    input.taskId ? { taskId: input.taskId } : undefined,
  );
};

const runSchedulerCommand = async <Result>(
  workspaceRoot: string | null | undefined,
  argumentsList: string[],
  normalize: (value: unknown) => Result | null,
  invalidPayloadMessage: string,
  fallback: () => Result,
): Promise<Result> => {
  const remote = getRemoteSchedulerPlatform();
  if (!remote && !canInvokeTauriCommands()) return fallback();

  try {
    const args = {
      request: {
        workspaceRoot: normalizeSchedulerCommandWorkspace(workspaceRoot),
        arguments: argumentsList,
      },
    };
    const response = remote
      ? await remote.invoke<unknown>("run_scheduler_command", args)
      : await analyticsInvoke<unknown>("run_scheduler_command", args);
    const normalizedResponse = normalize(response);

    if (!normalizedResponse) {
      throw new Error(invalidPayloadMessage);
    }

    return normalizedResponse;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

const normalizeSchedulerCliString = (
  value: string | null | undefined,
): string | undefined => {
  const normalizedValue = value?.trim();

  return normalizedValue ? normalizedValue : undefined;
};

const normalizeSchedulerCliStringList = (
  values: string[] | undefined,
): string[] => {
  return Array.from(
    new Set(
      (values ?? [])
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    ),
  );
};

const appendSchedulerOption = (
  argumentsList: string[],
  flag: string,
  value: string | number | boolean | undefined,
): void => {
  if (value === undefined || value === "") {
    return;
  }

  argumentsList.push(flag);
  argumentsList.push(
    typeof value === "boolean" ? (value ? "on" : "off") : String(value),
  );
};

const appendSchedulerRepeatedOption = (
  argumentsList: string[],
  flag: string,
  values: string[] | undefined,
): void => {
  for (const value of normalizeSchedulerCliStringList(values)) {
    argumentsList.push(flag);
    argumentsList.push(value);
  }
};

const serializeSchedulerContextPack = (
  pack: SchedulerContextPackInput,
): string => {
  const name = normalizeSchedulerCliString(pack.name);

  if (!name) {
    throw new Error("Expected each scheduled context pack to include a name.");
  }

  const instructions = normalizeSchedulerCliString(pack.instructions);
  const prompt = normalizeSchedulerCliString(pack.prompt);
  const contextPaths = normalizeSchedulerCliStringList(pack.contextPaths);
  const variableValues = pack.variableValues
    ? Object.fromEntries(
        Object.entries(pack.variableValues).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === "string" && entry[1].trim().length > 0,
        ),
      )
    : undefined;

  return JSON.stringify({
    name,
    ...(instructions ? { instructions } : {}),
    ...(prompt ? { prompt } : {}),
    ...(contextPaths.length > 0 ? { contextPaths } : {}),
    ...(variableValues && Object.keys(variableValues).length > 0
      ? { variableValues }
      : {}),
  });
};

const appendSchedulerCreateSchedule = (
  argumentsList: string[],
  schedule: SchedulerCreateScheduleInput,
): void => {
  switch (schedule.type) {
    case "cron":
      appendSchedulerOption(argumentsList, "--cron", schedule.expression);
      appendSchedulerOption(
        argumentsList,
        "--timezone",
        normalizeSchedulerCliString(schedule.timezone),
      );
      return;
    case "interval":
      appendSchedulerOption(
        argumentsList,
        "--interval-ms",
        schedule.intervalMs,
      );
      return;
    case "delay":
      appendSchedulerOption(argumentsList, "--delay-ms", schedule.delayMs);
      appendSchedulerOption(argumentsList, "--run-at", schedule.runAt);
      return;
  }
};

const serializeSchedulerTriggerFilterValue = (value: unknown): string => {
  if (typeof value === "object" && value !== null) {
    return JSON.stringify(value);
  }

  return String(value);
};

const appendSchedulerCreateTriggers = (
  argumentsList: string[],
  triggers: SchedulerCreateTriggerInput[] | undefined,
): void => {
  for (const trigger of triggers ?? []) {
    if (trigger.kind === "time" || trigger.schedule) {
      continue;
    }

    const eventType = normalizeSchedulerCliString(trigger.eventType);

    if (!eventType) {
      continue;
    }

    appendSchedulerOption(
      argumentsList,
      "--trigger",
      `${trigger.kind}:${eventType}`,
    );

    for (const [key, value] of Object.entries(trigger.filters ?? {})) {
      appendSchedulerOption(
        argumentsList,
        "--trigger-filter",
        `${key}=${serializeSchedulerTriggerFilterValue(value)}`,
      );
    }

    for (const [key, value] of Object.entries(trigger.recoveryFilters ?? {})) {
      appendSchedulerOption(
        argumentsList,
        "--trigger-recovery-filter",
        `${key}=${serializeSchedulerTriggerFilterValue(value)}`,
      );
    }

    appendSchedulerOption(
      argumentsList,
      "--trigger-firing-mode",
      trigger.firingMode,
    );
    appendSchedulerOption(
      argumentsList,
      "--trigger-cooldown-ms",
      trigger.cooldownMs,
    );
    appendSchedulerOption(
      argumentsList,
      "--trigger-repeat-ms",
      trigger.repeatIntervalMs,
    );
    appendSchedulerOption(
      argumentsList,
      "--trigger-debounce-ms",
      trigger.debounceMs,
    );
    appendSchedulerOption(
      argumentsList,
      "--trigger-dedupe-key-template",
      normalizeSchedulerCliString(trigger.dedupeKeyTemplate),
    );
    appendSchedulerOption(
      argumentsList,
      "--trigger-max-events",
      trigger.maxEventsPerWindow?.maxEvents,
    );
    appendSchedulerOption(
      argumentsList,
      "--trigger-window-ms",
      trigger.maxEventsPerWindow?.windowMs,
    );
  }
};

const appendSchedulerRalphFlowTarget = (
  argumentsList: string[],
  ralphFlow: SchedulerRalphFlowInput,
): void => {
  appendSchedulerOption(argumentsList, "--scheduler-target", "ralph-flow");
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-flow",
    normalizeSchedulerCliString(ralphFlow.id),
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-flow-scope",
    ralphFlow.scope,
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-run-log-scope",
    ralphFlow.runLogScope,
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-max-transitions",
    ralphFlow.maxTransitions,
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-profile",
    ralphFlow.executionProfile,
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-resume-policy",
    ralphFlow.resumePolicy,
  );

  for (const [name, value] of Object.entries(ralphFlow.params ?? {})) {
    appendSchedulerOption(
      argumentsList,
      "--scheduled-ralph-param",
      `${name}=${value}`,
    );
  }

  appendSchedulerRepeatedOption(
    argumentsList,
    "--scheduled-ralph-allowed-root",
    ralphFlow.permissions.allowedRoots,
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-allow-commands",
    ralphFlow.permissions.allowCommands,
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-allow-writes",
    ralphFlow.permissions.allowWrites,
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-allow-network",
    ralphFlow.permissions.allowNetwork,
  );
  appendSchedulerOption(
    argumentsList,
    "--scheduled-ralph-allow-mcp-tools",
    ralphFlow.permissions.allowMcpTools,
  );
};

const createSchedulerCreateArguments = (
  input: SchedulerCreateJobInput,
): string[] => {
  const argumentsList = ["create"];
  const targetType = input.targetType ?? "prompt";
  const prompt = normalizeSchedulerCliString(input.prompt);
  const promptFile = normalizeSchedulerCliString(input.promptFile);

  if (targetType === "prompt" && !prompt && !promptFile) {
    throw new Error(
      "Expected a prompt or prompt file before creating a scheduled job.",
    );
  }

  if (targetType === "ralph-flow" && !input.ralphFlow) {
    throw new Error(
      "Expected a Ralph flow target before creating a scheduled job.",
    );
  }

  appendSchedulerOption(
    argumentsList,
    "--request-id",
    normalizeSchedulerCliString(input.requestId),
  );
  appendSchedulerOption(
    argumentsList,
    "--name",
    normalizeSchedulerCliString(input.name),
  );
  if (input.schedule) {
    appendSchedulerCreateSchedule(argumentsList, input.schedule);
  }
  appendSchedulerCreateTriggers(argumentsList, input.triggers);
  if (targetType === "ralph-flow" && input.ralphFlow) {
    appendSchedulerRalphFlowTarget(argumentsList, input.ralphFlow);
  } else {
    appendSchedulerOption(argumentsList, "--prompt", prompt);
    appendSchedulerOption(argumentsList, "--prompt-file", promptFile);
    appendSchedulerRepeatedOption(
      argumentsList,
      "--context",
      input.contextPaths,
    );
    appendSchedulerRepeatedOption(argumentsList, "--image", input.imagePaths);
    appendSchedulerRepeatedOption(
      argumentsList,
      "--context-pack",
      input.contextPacks?.map(serializeSchedulerContextPack),
    );
    appendSchedulerRepeatedOption(argumentsList, "--macro", input.macros);
  }
  appendSchedulerOption(
    argumentsList,
    "--missed-run-policy",
    input.missedRunPolicy,
  );
  appendSchedulerOption(
    argumentsList,
    "--missed-run-grace-ms",
    input.missedRunGraceMs,
  );
  appendSchedulerOption(argumentsList, "--retry-attempts", input.retryAttempts);
  appendSchedulerOption(argumentsList, "--retry-min-ms", input.retryMinMs);
  appendSchedulerOption(argumentsList, "--retry-max-ms", input.retryMaxMs);
  appendSchedulerOption(argumentsList, "--retry-factor", input.retryFactor);
  appendSchedulerOption(
    argumentsList,
    "--retry-randomize",
    input.retryRandomize,
  );
  appendSchedulerOption(
    argumentsList,
    "--dedupe-key",
    normalizeSchedulerCliString(input.dedupeKey),
  );
  appendSchedulerOption(argumentsList, "--ttl-ms", input.ttlMs);
  appendSchedulerOption(
    argumentsList,
    "--max-duration-ms",
    input.maxDurationMs,
  );
  appendSchedulerOption(
    argumentsList,
    "--concurrency-key",
    normalizeSchedulerCliString(input.concurrencyKey),
  );
  appendSchedulerOption(
    argumentsList,
    "--concurrency-limit",
    input.concurrencyLimit,
  );
  appendSchedulerOption(argumentsList, "--history-limit", input.historyLimit);
  appendSchedulerOption(
    argumentsList,
    "--max-catch-up-runs",
    input.maxCatchUpRuns,
  );
  appendSchedulerOption(argumentsList, "--mode", input.mode);
  appendSchedulerOption(argumentsList, "--runtime-provider", input.provider);
  appendSchedulerOption(
    argumentsList,
    "--model",
    normalizeSchedulerCliString(input.model),
  );
  appendSchedulerOption(argumentsList, "--reasoning", input.reasoning);

  return argumentsList;
};

export const listSchedulerJobs = async (
  workspaceRoot: string | null | undefined,
): Promise<SchedulerListJobsResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    ["list"],
    normalizeSchedulerListJobsResult,
    "The scheduler jobs payload was invalid.",
    () => ({
      workspaceRoot: normalizeSchedulerCommandWorkspace(workspaceRoot),
      jobs: [],
    }),
  );
};

export const createSchedulerJob = async (
  workspaceRoot: string | null | undefined,
  input: SchedulerCreateJobInput,
): Promise<SchedulerJobActionResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    createSchedulerCreateArguments(input),
    normalizeSchedulerJobActionResult,
    "The scheduler create payload was invalid.",
    assertSchedulerDesktopAvailable,
  );
};

export const pauseSchedulerJob = async (
  workspaceRoot: string | null | undefined,
  jobId: string,
  requestId?: string,
): Promise<SchedulerJobActionResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    ["pause", jobId, ...(requestId ? ["--request-id", requestId] : [])],
    normalizeSchedulerJobActionResult,
    "The scheduler pause payload was invalid.",
    assertSchedulerDesktopAvailable,
  );
};

export const resumeSchedulerJob = async (
  workspaceRoot: string | null | undefined,
  jobId: string,
  requestId?: string,
): Promise<SchedulerJobActionResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    ["resume", jobId, ...(requestId ? ["--request-id", requestId] : [])],
    normalizeSchedulerJobActionResult,
    "The scheduler resume payload was invalid.",
    assertSchedulerDesktopAvailable,
  );
};

export const deleteSchedulerJob = async (
  workspaceRoot: string | null | undefined,
  jobId: string,
  requestId?: string,
): Promise<SchedulerJobActionResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    ["delete", jobId, ...(requestId ? ["--request-id", requestId] : [])],
    normalizeSchedulerJobActionResult,
    "The scheduler delete payload was invalid.",
    assertSchedulerDesktopAvailable,
  );
};

const pendingSchedulerRunLists = new Map<
  string,
  Promise<SchedulerListRunsResult>
>();

export const listSchedulerRuns = async (
  workspaceRoot: string | null | undefined,
  jobId?: string | null,
): Promise<SchedulerListRunsResult> => {
  const normalizedJobId = normalizeSchedulerCliString(jobId);
  const key = JSON.stringify([
    normalizeSchedulerCommandWorkspace(workspaceRoot),
    normalizedJobId,
  ]);
  const pending = pendingSchedulerRunLists.get(key);
  if (pending) return pending;

  const request = runSchedulerCommand(
    workspaceRoot,
    normalizedJobId ? ["runs", normalizedJobId] : ["runs"],
    normalizeSchedulerListRunsResult,
    "The scheduler runs payload was invalid.",
    () => ({
      workspaceRoot: normalizeSchedulerCommandWorkspace(workspaceRoot),
      runs: [],
    }),
  );
  pendingSchedulerRunLists.set(key, request);
  try {
    return await request;
  } finally {
    if (pendingSchedulerRunLists.get(key) === request)
      pendingSchedulerRunLists.delete(key);
  }
};

export const runDueSchedulerJobs = async (
  workspaceRoot: string | null | undefined,
): Promise<SchedulerRunDueResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    ["run-due"],
    normalizeSchedulerRunDueResult,
    "The scheduler run-due payload was invalid.",
    () => ({ queued: [], runs: [] }),
  );
};

export const subscribeToUserSettingsChanged = async (
  onChange: (kind: UserSettingsChangeKind) => void,
): Promise<() => void> => {
  const remote = getRemoteDeviceSettingsPlatform();
  if (remote)
    return remote.listen<{ kind: UserSettingsChangeKind }>(
      USER_SETTINGS_CHANGED_EVENT,
      (event) => onChange(event.payload.kind),
    );
  if (!canEmitTauriWindowEvents()) {
    return () => {};
  }

  try {
    return await listen<{ kind: UserSettingsChangeKind }>(
      USER_SETTINGS_CHANGED_EVENT,
      (event) => {
        onChange(event.payload.kind);
      },
    );
  } catch (error) {
    console.error("Failed to subscribe to user settings updates", error);
    return () => {};
  }
};

export type UserSettingsChangeKind =
  | "answer-language"
  | "provider-keys"
  | "web-search"
  | "voice"
  | "speech-to-text"
  | "memory"
  | "agent-limits"
  | "workspace-run"
  | "review-model"
  | "internal-task-model"
  | "provider-enrollment"
  | "instructions"
  | "mcp";

const emitUserSettingsChanged = async (
  kind: UserSettingsChangeKind,
): Promise<void> => {
  if (!canEmitTauriWindowEvents()) {
    return;
  }

  try {
    await getCurrentWindow().emit(USER_SETTINGS_CHANGED_EVENT, {
      kind,
      updatedAt: Date.now(),
    });
  } catch (error) {
    console.error("Failed to broadcast user settings update", error);
  }
};

export const inspectSchedulerRalphFlow = async (
  workspaceRoot: string | null | undefined,
  ralphFlow: SchedulerRalphFlowInput,
): Promise<SchedulerRalphReadinessResult> => {
  const argumentsList = ["inspect-ralph", ralphFlow.id];
  appendSchedulerRalphFlowTarget(argumentsList, ralphFlow);

  return runSchedulerCommand(
    workspaceRoot,
    argumentsList,
    normalizeSchedulerRalphReadinessResult,
    "The scheduled Ralph readiness payload was invalid.",
    () => ({
      ready: false,
      flowId: ralphFlow.id,
      variables: [],
      autoResolvedHumanBlockIds: [],
      blockingHumanBlockIds: [],
      errors: [
        "Scheduled Ralph readiness is only available in the desktop app.",
      ],
      warnings: [],
    }),
  );
};

let schedulerServiceStartPromise: Promise<number | null> | null = null;

export const ensurePersistentSchedulerService = async (
  workspaceRoot: string | null | undefined,
): Promise<number | null> => {
  if (!canInvokeTauriCommands()) {
    return null;
  }

  if (schedulerServiceStartPromise) {
    return schedulerServiceStartPromise;
  }

  const startPromise = analyticsInvoke<number>("start_scheduler_service", {
    request: {
      workspaceRoot: normalizeSchedulerCommandWorkspace(workspaceRoot),
      arguments: [
        "service-all",
        "--service-poll-ms",
        "30000",
        "--service-idle-shutdown-ms",
        "300000",
      ],
    },
  }).catch((error) => {
    throw error instanceof Error ? error : new Error(String(error));
  });
  schedulerServiceStartPromise = startPromise;

  try {
    return await startPromise;
  } finally {
    if (schedulerServiceStartPromise === startPromise) {
      schedulerServiceStartPromise = null;
    }
  }
};

export const runAllDueSchedulerJobs = async (
  workspaceRoot: string | null | undefined,
): Promise<SchedulerFleetRunResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    ["run-all-due"],
    normalizeSchedulerFleetRunResult,
    "The scheduler fleet payload was invalid.",
    () => ({ recovered: 0, queued: 0, runs: 0, workspaces: [] }),
  );
};

export const pollAllSchedulerWorkspaces = async (
  workspaceRoot: string | null | undefined,
): Promise<SchedulerFleetRunResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    ["poll-all"],
    normalizeSchedulerFleetRunResult,
    "The scheduler fleet poll payload was invalid.",
    () => ({ recovered: 0, queued: 0, runs: 0, workspaces: [] }),
  );
};

export const triggerSchedulerJob = async (
  workspaceRoot: string | null | undefined,
  jobId: string,
  idempotencyKey?: string,
): Promise<SchedulerTriggerResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    [
      "trigger",
      jobId,
      ...(idempotencyKey ? ["--request-id", idempotencyKey] : []),
    ],
    normalizeSchedulerTriggerResult,
    "The scheduler trigger payload was invalid.",
    assertSchedulerDesktopAvailable,
  );
};

export const retrySchedulerRun = async (
  workspaceRoot: string | null | undefined,
  runId: string,
  idempotencyKey?: string,
): Promise<SchedulerRetryResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    [
      "retry",
      runId,
      ...(idempotencyKey ? ["--request-id", idempotencyKey] : []),
    ],
    normalizeSchedulerRetryResult,
    "The scheduler retry payload was invalid.",
    assertSchedulerDesktopAvailable,
  );
};

export const cancelSchedulerRun = async (
  workspaceRoot: string | null | undefined,
  runId: string,
  idempotencyKey?: string,
): Promise<SchedulerRunActionResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    [
      "cancel",
      runId,
      ...(idempotencyKey ? ["--request-id", idempotencyKey] : []),
    ],
    normalizeSchedulerRunActionResult,
    "The scheduler cancel payload was invalid.",
    assertSchedulerDesktopAvailable,
  );
};

export const syncScheduledPrompts = async (
  workspaceRoot: string | null | undefined,
): Promise<SchedulerPromptSyncResult> => {
  return runSchedulerCommand(
    workspaceRoot,
    ["sync-prompts"],
    normalizeSchedulerPromptSyncResult,
    "The scheduled prompt sync payload was invalid.",
    () => ({
      workspaceRoot: normalizeSchedulerCommandWorkspace(workspaceRoot),
      discovered: [],
      syncedJobs: [],
      pausedJobs: [],
    }),
  );
};

export const subscribeToFleetControlCommands = async (
  onCommand: (event: FleetControlCommandEvent) => void,
): Promise<() => void> => {
  if (!canListenToDesktopTaskProgress()) {
    return () => {};
  }

  try {
    return await listen<unknown>(FLEET_CONTROL_COMMAND_EVENT, (event) => {
      if (isFleetControlCommandEvent(event.payload)) {
        onCommand(event.payload);
      }
    });
  } catch (error) {
    console.error("Failed to subscribe to machdoch.cloud commands", error);
    return () => {};
  }
};

export const getTaskFileChangeFiles = async (
  changeSetId: string,
  afterId?: number,
  limit = 100,
): Promise<TaskFileChangePage> => {
  const normalizedChangeSetId = changeSetId.trim();

  if (!normalizedChangeSetId || !canInvokeTauriCommands()) {
    return { files: [] };
  }

  return await analyticsInvoke<TaskFileChangePage>(
    "get_task_file_change_files",
    {
      request: {
        changeSetId: normalizedChangeSetId,
        ...(afterId !== undefined ? { afterId } : {}),
        limit,
      },
    },
  );
};

const runProviderSyncCommand = async <Result>(
  workspaceRoot: string | null | undefined,
  argumentsList: string[],
): Promise<Result> => {
  const request = {
    workspaceRoot: normalizeMcpCommandWorkspace(workspaceRoot),
    arguments: argumentsList,
  };
  const remote = getRemoteWorkspacePlatform();
  if (remote)
    return remote.transport.invoke<Result>("run_provider_sync_command", {
      request,
    });
  if (!canInvokeTauriCommands())
    throw new Error("Connect to a client to manage provider sync.");
  try {
    return await analyticsInvoke<Result>("run_provider_sync_command", {
      request,
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const getProviderSyncStatus = async (
  workspaceRoot: string | null | undefined,
): Promise<ProviderSyncStatus> =>
  runProviderSyncCommand(workspaceRoot, ["status"]);

export const refreshProviderSync = async (
  workspaceRoot: string | null | undefined,
): Promise<ProviderSyncStatus> =>
  runProviderSyncCommand(workspaceRoot, ["refresh"]);

export const setProviderSyncEnabled = async (
  workspaceRoot: string | null | undefined,
  enabled: boolean,
): Promise<ProviderSyncStatus> =>
  runProviderSyncCommand(workspaceRoot, [enabled ? "enable" : "disable"]);

export const doctorProviderSync = async (
  workspaceRoot: string | null | undefined,
): Promise<Record<string, unknown>> =>
  runProviderSyncCommand(workspaceRoot, ["doctor"]);

export const planProviderSync = async (
  workspaceRoot: string | null | undefined,
): Promise<Record<string, unknown>> =>
  runProviderSyncCommand(workspaceRoot, ["plan"]);

export const getTaskFileChangeHunks = async (
  changeSetId: string,
  fileId: number,
  afterOrdinal?: number,
  limit = 100,
): Promise<TaskFileChangeHunkPage> => {
  const normalizedChangeSetId = changeSetId.trim();

  if (!normalizedChangeSetId || !canInvokeTauriCommands()) {
    return { ranges: [] };
  }

  return await analyticsInvoke<TaskFileChangeHunkPage>(
    "get_task_file_change_hunks",
    {
      request: {
        changeSetId: normalizedChangeSetId,
        fileId,
        ...(afterOrdinal !== undefined ? { afterOrdinal } : {}),
        limit,
      },
    },
  );
};

export const runDesktopTask = async (
  workspaceRoot: string | null | undefined,
  task: string,
  context: {
    conversationContext?: TaskConversationContext;
    imagePaths?: string[];
    mediaAssetReferences?: MediaAssetReference[];
    mode?: RuntimeSnapshot["mode"];
    model?: string;
    provider?: RuntimeProvider;
    reasoning?: RuntimeSnapshot["reasoning"];
    sessionId?: string;
    taskId?: string;
    operationKind?: "chat-run" | "prompt-enhancement";
    deterministicAction?: TaskDeterministicAction;
  } = {},
): Promise<DesktopTaskRunResponse> => {
  const taskBytes = new TextEncoder().encode(task).byteLength;
  if (taskBytes > MAX_TASK_INPUT_BYTES) {
    throw new Error(
      `Task input exceeds the ${MAX_TASK_INPUT_BYTES}-byte desktop limit.`,
    );
  }
  const normalizedTask = task.trim();
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);

  if (!normalizedTask) {
    throw new Error("Expected a non-empty task.");
  }

  const normalizedModel = context.model?.trim();
  const normalizedImagePaths = (context.imagePaths ?? [])
    .map((imagePath) => imagePath.trim())
    .filter((imagePath) => imagePath.length > 0);
  const mediaAssetReferences = context.mediaAssetReferences ?? [];
  const normalizedMode = context.mode;
  const normalizedProvider = context.provider;
  const normalizedReasoning = context.reasoning;
  const normalizedTaskId = context.taskId?.trim();
  const normalizedSessionId = context.sessionId?.trim();
  const operationKind = context.operationKind;
  const deterministicActionValidation = context.deterministicAction
    ? validateTaskDeterministicAction(context.deterministicAction)
    : undefined;
  if (deterministicActionValidation?.state === "invalid") {
    throw new Error(deterministicActionValidation.reason);
  }
  const deterministicAction =
    deterministicActionValidation?.state === "valid"
      ? deterministicActionValidation.action
      : undefined;
  // The runtime process has no model catalog of its own; hand it what the
  // provider CLI reported for this model (context tiers, effort, native features).
  const modelCapabilities =
    normalizedProvider && normalizedModel
      ? getDiscoveredModelCapabilities(normalizedProvider, normalizedModel)
      : undefined;
  const conversationContext =
    context.conversationContext && modelCapabilities
      ? { ...context.conversationContext, modelCapabilities }
      : context.conversationContext;

  const devBridge = getDevTaskBridge();
  if (devBridge) {
    return devBridge.run({
      workspaceRoot: normalizedWorkspaceRoot ?? "",
      task: normalizedTask,
      ...(normalizedMode ? { mode: normalizedMode } : {}),
      ...(normalizedTaskId ? { taskId: normalizedTaskId } : {}),
      ...(normalizedProvider ? { provider: normalizedProvider } : {}),
      ...(normalizedModel ? { model: normalizedModel } : {}),
      ...(normalizedReasoning ? { reasoning: normalizedReasoning } : {}),
      ...(conversationContext ? { conversationContext } : {}),
    });
  }

  if (!canInvokeTauriCommands()) {
    return {
      preview: createPreviewFixture(normalizedTask, context),
      execution: createMockExecutionFixture(
        normalizedTask,
        normalizedWorkspaceRoot ?? DEFAULT_MOCK_WORKSPACE_ROOT,
        context,
      ),
    };
  }

  try {
    return await analyticsInvoke<DesktopTaskRunResponse>("run_desktop_task", {
      request: {
        workspaceRoot: normalizedWorkspaceRoot ?? "",
        task: normalizedTask,
        ...(normalizedMode ? { mode: normalizedMode } : {}),
        ...(normalizedTaskId ? { taskId: normalizedTaskId } : {}),
        ...(normalizedSessionId ? { sessionId: normalizedSessionId } : {}),
        ...(operationKind ? { operationKind } : {}),
        ...(deterministicAction ? { deterministicAction } : {}),
        ...(normalizedProvider ? { provider: normalizedProvider } : {}),
        ...(normalizedModel ? { model: normalizedModel } : {}),
        ...(normalizedReasoning ? { reasoning: normalizedReasoning } : {}),
        ...(normalizedImagePaths.length > 0
          ? { imagePaths: normalizedImagePaths }
          : {}),
        ...(mediaAssetReferences.length > 0 ? { mediaAssetReferences } : {}),
        ...(conversationContext ? { conversationContext } : {}),
      },
    });
  } catch (error) {
    throw normalizeDesktopTaskRunError(error);
  }
};

export const subscribeToDesktopTaskProgress = async (
  onProgress: (event: DesktopTaskProgressEvent) => void,
): Promise<() => void> => {
  const devBridge = getDevTaskBridge();
  if (devBridge) return devBridge.listen(onProgress);
  const remote = getRemoteRalphPlatform();
  if (remote)
    return remote.listen<unknown>(DESKTOP_TASK_PROGRESS_EVENT, (event) => {
      if (isDesktopTaskProgressEvent(event.payload)) onProgress(event.payload);
    });

  if (!canListenToDesktopTaskProgress()) {
    return () => {};
  }

  try {
    return await listen<unknown>(DESKTOP_TASK_PROGRESS_EVENT, (event) => {
      if (isDesktopTaskProgressEvent(event.payload)) {
        onProgress(event.payload);
      }
    });
  } catch (error) {
    console.error("Failed to subscribe to desktop task progress", error);
    return () => {};
  }
};

export const openWorkspacePath = async (
  workspaceRoot: string | null | undefined,
  relativePath: string,
): Promise<void> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRelativePath = relativePath.trim();

  if (!normalizedRelativePath) {
    throw new Error("Expected a workspace-relative path.");
  }

  if (!canInvokeTauriCommands() && !getRemoteWorkspacePlatform()) {
    return;
  }

  try {
    await invokeWorkspaceTools("open_workspace_path", {
      workspaceRoot: normalizedWorkspaceRoot ?? "",
      relativePath: normalizedRelativePath,
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const openWorkspaceFile = async (
  workspaceRoot: string,
  relativePath: string,
): Promise<void> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRelativePath = relativePath.trim();
  if (!normalizedWorkspaceRoot || !normalizedRelativePath) {
    throw new Error("Expected a workspace file to open.");
  }
  if (getRemoteWorkspacePlatform()) {
    throw new Error("Files can only be opened on the device that hosts them.");
  }
  if (!canInvokeTauriCommands()) return;
  try {
    await analyticsInvoke("open_workspace_file", {
      workspaceRoot: normalizedWorkspaceRoot,
      relativePath: normalizedRelativePath,
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const readWorkspaceFilePreview = async (
  workspaceRoot: string | null | undefined,
  relativePath: string,
): Promise<FilePreviewReadResult> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRelativePath = relativePath.trim();

  if (!normalizedRelativePath) {
    throw new Error("Expected a workspace-relative path to preview.");
  }

  if (!canInvokeTauriCommands()) {
    throw new Error("File previews are only available in the desktop app.");
  }

  try {
    return await analyticsInvoke<FilePreviewReadResult>(
      "read_workspace_file_preview",
      {
        workspaceRoot: normalizedWorkspaceRoot ?? "",
        relativePath: normalizedRelativePath,
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

const ATTACHMENT_LINK_PROTOCOLS = new Set([
  "http:",
  "https:",
  "mailto:",
  "ftp:",
]);

export const openWorkspaceRunUrl = async (
  workspaceRoot: string,
  configurationId: string,
  url: string,
): Promise<void> => {
  const platform = getRemoteWorkspacePlatform();
  if (platform) {
    await platform.openRunUrl(workspaceRoot, configurationId, url);
    return;
  }
  await openExternalUrl(url);
};

export const openExternalUrl = async (url: string): Promise<void> => {
  const normalizedUrl = url.trim();

  if (!normalizedUrl) {
    throw new Error("Expected a URL to open.");
  }

  let parsedUrl: URL;

  try {
    parsedUrl = new URL(normalizedUrl);
  } catch {
    throw new Error("Expected a valid URL to open.");
  }

  if (!ATTACHMENT_LINK_PROTOCOLS.has(parsedUrl.protocol)) {
    throw new Error("Unsupported attachment link protocol.");
  }

  if (tauriCore.isTauri()) {
    try {
      await openUrl(parsedUrl.href);
      return;
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(parsedUrl.href, "_blank", "noopener,noreferrer");
    return;
  }

  throw new Error("The attachment link could not be opened.");
};

const convertLocalFileSource = (path: string): string => {
  const sourcePath = normalizeLocalFileSourcePath(path);

  if (!canConvertTauriFileSources()) {
    return sourcePath;
  }

  try {
    return tauriCore.convertFileSrc(sourcePath);
  } catch (error) {
    console.error("Failed to create attachment preview source", error);
    return sourcePath;
  }
};

export const resolveAttachedImagePreviewSource = async (
  path: string,
): Promise<string> => {
  const normalizedPath = path.trim();

  if (!normalizedPath) {
    throw new Error("Expected an attached image path.");
  }

  let resolvedPath = normalizedPath;

  if (canInvokeTauriCommands()) {
    try {
      resolvedPath = await analyticsInvoke<string>(
        "resolve_local_file_preview_path",
        { path: normalizedPath },
      );
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  return convertLocalFileSource(resolvedPath);
};

export const resolveWorkspaceFilePreviewSource = async (
  workspaceRoot: string | null | undefined,
  relativePath: string,
): Promise<string> => {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot);
  const normalizedRelativePath = relativePath.trim();

  if (!normalizedRelativePath) {
    throw new Error("Expected a workspace-relative path to preview.");
  }

  const remote = getRemoteWorkspacePlatform();
  if (remote) {
    if (!normalizedWorkspaceRoot) throw new Error("Select a workspace.");
    return remote.previewSource(
      normalizedWorkspaceRoot,
      normalizedRelativePath,
    );
  }

  if (!canInvokeTauriCommands()) {
    return resolvePreviewWorkspaceFileSource(normalizedRelativePath);
  }

  let resolvedPath = normalizedRelativePath;

  if (canInvokeTauriCommands()) {
    try {
      resolvedPath = await analyticsInvoke<string>(
        "resolve_workspace_file_preview_path",
        {
          workspaceRoot: normalizedWorkspaceRoot ?? "",
          relativePath: normalizedRelativePath,
        },
      );
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  return convertLocalFileSource(resolvedPath);
};

export const saveClipboardImageAttachment = async (
  input: ClipboardImageAttachmentInput,
): Promise<string> => {
  const mediaType =
    input.mediaType ?? normalizeClipboardImageMediaType(input.blob.type);

  if (!mediaType) {
    throw new Error("Unsupported clipboard image format.");
  }

  const fileName = input.fileName?.trim() || undefined;

  if (!canInvokeTauriCommands()) {
    return getFallbackClipboardImagePath(mediaType, fileName);
  }

  try {
    return await analyticsInvoke<string>("save_clipboard_image_attachment", {
      request: {
        dataBase64: await blobToBase64(input.blob),
        mediaType,
        ...(fileName ? { fileName } : {}),
      },
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const resolveDroppedPaths = async (
  paths: string[],
): Promise<DroppedPathsResolution> => {
  const normalizedPaths = paths.filter((path) => path.trim().length > 0);

  if (normalizedPaths.length === 0) {
    return {
      entries: [],
      workspaceRoot: null,
    };
  }

  if (!canInvokeTauriCommands()) {
    return createFallbackDroppedPathsResolution(normalizedPaths);
  }

  try {
    return await analyticsInvoke<DroppedPathsResolution>(
      "resolve_dropped_paths",
      {
        paths: normalizedPaths,
      },
    );
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
};

export const takeFileManagerInvocations = async (): Promise<
  FileManagerInvocation[]
> => {
  if (!canInvokeTauriCommands()) {
    return [];
  }

  return analyticsInvoke<FileManagerInvocation[]>(
    "take_file_manager_invocations",
  );
};

export const resolveFileManagerInvocation = async (
  invocation: FileManagerInvocation,
  knownWorkspaceRoots: string[],
): Promise<FileManagerInvocationRoute> => {
  if (!canInvokeTauriCommands()) {
    throw new Error(
      "File-manager actions are only available in the desktop app.",
    );
  }

  return analyticsInvoke<FileManagerInvocationRoute>(
    "resolve_file_manager_invocation",
    {
      invocation,
      knownWorkspaceRoots,
    },
  );
};

export const subscribeToFileManagerInvocations = async (
  onInvocation: () => void,
): Promise<() => void> => {
  if (!canInvokeTauriCommands()) {
    return () => {};
  }

  return listen<void>(FILE_MANAGER_INVOCATION_EVENT, onInvocation);
};
