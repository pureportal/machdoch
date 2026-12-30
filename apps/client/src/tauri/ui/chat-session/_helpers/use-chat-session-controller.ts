import { resetTemporaryContextPackSettings } from "./temporary-context-pack";
import {
  createDeviceVoicePreferences,
  createRuntimeVoiceSettingsControls,
} from "./voice-settings-controls";
import { createRuntimeSettingsControls } from "./runtime-settings-controls";
import { useFleetDeviceUiSettings } from "./use-fleet-device-ui-settings";
import { useProviderModelCatalog } from "../../use-provider-model-catalog";
import { expandReviewChangesCommand } from "./review-changes";
import { stopDesktopTask } from "./graceful-stop";
import {
  answerQuestionWithMessage,
  findPendingAgentQuestion,
} from "./session-needs-input";
import { useAgentSessionControl } from "../../app-shell/use-agent-session-control";
import {
  getAgentControlEndpoint,
  sendAgentControl,
  useAgentControlEndpoint,
} from "../../agent-control-client";
import {
  createWorkspaceInstructionLifecycle,
  useInstructionManagement,
} from "@machdoch/client-ui/instructions";
import {
  isGoalCommand,
  resolveGoalMode,
  type GoalMode,
} from "../../../../shared/goals.js";
import { isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { reconcileRecoveredTaskResults } from "./recovered-task-result";
import { useAutomaticChatWork } from "./use-automatic-chat-work";
import { useShutdownWhenIdle } from "../../app-shell/use-shutdown-when-idle";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MediaAssetReference } from "@machdoch/media-studio/core/media/contracts.js";
import {
  createImageInputUnsupportedModelMessage,
  getImageInputMediaTypeForPath,
  getSupportedImageInputExtensions,
  modelSupportsImageInput,
  providerSupportsImageInputMediaType,
} from "@machdoch/model-runtime/model-capabilities";
import { resolveAdaptiveControllerEnabled } from "../../../../shared/adaptive-controller-settings.js";
import type { RalphInputValue } from "../../../../core/ralph.js";
import type {
  ReasoningMode,
  RunMode,
} from "../../../../core/runtime-contract.generated.js";
import type {
  AgentModelImageMediaType,
  ParallelAgentMode,
} from "@machdoch/model-runtime/types";
import type { TaskExecutionProgress } from "../../../../core/types.js";
import { resolveParallelAgentMode } from "../../../../core/parallel-agent-capabilities.js";
import { scheduleAppNotificationDismiss } from "@machdoch/media-studio/tauri/ui/components/ui/notification-lifecycle.js";
import {
  applySessionRetentionPolicy,
  canChangeSessionWorkspace,
  canDeleteSession,
  canDuplicateSession,
  canPinSession,
  canRenameSession,
  createSession,
  createTaskOutcomeFromExecution,
  createVisibleConversationMessages,
  getActiveChatOperationIds,
  getActivePromptEnhancementEditMessageId,
  getLatestRunningTaskId,
  getSessionOverviewStatus,
  getSavedPoseScenes,
  getSessionTitle,
  isQuickVoiceSession,
  isSessionWorkspaceLocked,
  isTransientChatOperationMessage,
  MAX_SMART_CONTEXT_PACKS,
  normalizeSessionTags,
  QUICK_VOICE_SESSION_KIND,
  recoverInactiveRunningTasks,
  rememberRecentWorkspace,
  removeRecentWorkspace,
  trimSessionTaskGroupsToVisibleMessageLimit,
  withSelectedSessionGitBranch,
  withSessionPromptVariables,
  type ChatSessionMessage,
  type ChatSessionMessagePromptEnhancement,
  type ChatSessionMessageReference,
  type ChatSessionMessageSettings,
  type ChatSessionQueuedMessage,
  type ChatSessionQueuedPromptEnhancementRequest,
  type ChatSessionRecord,
  type ShellPersistedState,
} from "../../chat-session.model";
import { type SmartContextPack } from "@machdoch/client-ui/context-packs/model";
import {
  DEFAULT_REQUEST_ITERATION_MODE,
  isLinkContextAttachment,
  isMediaAssetContextAttachment,
  isPathContextAttachment,
  type AttachmentSelectionKind,
  type ChatSessionContextAttachment,
  type RequestIterationMode,
} from "@machdoch/client-ui/composer/model";
import {
  getQueuedMessageStepTargetIndex,
  moveQueuedMessageBlock,
} from "@machdoch/client-ui/composer/queued-message-blocks";
import {
  beginCrossWindowOperation,
  completeCrossWindowOperation,
  releaseCrossWindowOperation,
} from "../../lib/cross-window-operation";
import {
  DEFAULT_RUNNING_TASK_MESSAGE_ACTION,
  loadRunningTaskMessageAction,
  saveRunningTaskMessageAction,
  type RunningTaskMessageAction,
} from "../../lib/shell-store";
import { readMediaAssetReferencePreview } from "@machdoch/media-studio/tauri/ui/media/media-runtime.js";
import { type RuntimeProvider } from "../../model-catalog";
import {
  runInternalDesktopTask,
  runInternalTaskInterview,
} from "../../internal-task-model";
import { getDesktopTaskRunFailure } from "../../desktop-task-error";
import {
  createDefaultRalphInputValues,
  validateRalphInputFieldValues,
} from "../../ralph/_helpers/validate-ralph-input-field-values.helper";
import { normalizeReasoningModeForProvider } from "../../reasoning-options";
import {
  acknowledgeRecentDesktopTaskResults,
  cancelDesktopTask,
  forgetWorkspaceMemoryEntry,
  listInstructions,
  loadActiveDesktopTaskIds,
  loadActiveDesktopTasks,
  loadRecentDesktopTaskResults,
  loadWorkspaceMemoryEntries,
  openExternalUrl,
  resolveAttachedImagePreviewSource,
  resolveDroppedPaths,
  saveClipboardImageAttachment,
  mutateInstructions,
  subscribeToUserSettingsChanged,
  syncDesktopActivityIndicator,
  type FileManagerInvocationRoute,
  type RecentDesktopTaskResult,
  type TaskInterviewResult,
} from "../../runtime";
import { revealLocalFile } from "../../local-file-runtime";
import { subscribeToSettingsImport } from "../../settings-transfer";
import {
  appendThinkingProgress,
  createInitialThinkingTrace,
} from "../../task-thinking.model";
import { createWorkspaceRootKey } from "../../workspace-management/workspace-management-model";
import { clampAiContextMessageLimit } from "./ai-context-window";
import { resolveDesktopActivityState } from "./desktop-activity-indicator";
import {
  extractChatInputNeededPlaceholders,
  replaceChatInputNeededPlaceholders,
  type ChatInputNeededPlaceholder,
} from "@machdoch/client-ui/composer/chat-input-needed-placeholders";
import {
  getChatOperationRecoveryAction,
  getOrphanedChatOperationIds,
} from "./chat-operation-ownership";
import {
  createLocalTaskInterviewPrompt,
  createTaskInterviewContextNotes,
  getTrimmedTaskInterviewAnswerComments,
  type ChatInterviewDialogState,
  type ChatInterviewStartContext,
} from "./chat-interview";
import {
  createComposerClearGuard,
  createComposerSubmissionSessionSnapshot,
  getSessionMessageRunningAction,
  isComposerClearGuardCurrent,
  type ComposerClearGuard,
} from "./composer-submission";
import type { FilePreviewTarget } from "./file-preview-runtime";
import { useFilePreview } from "./use-file-preview";
import { getRenderedMessageContent } from "./execution-message.tsx";
import {
  createMessagePromptEnhancement,
  createPromptEnhancementTask,
  createQueuedPromptEnhancementRequest,
  isPromptEnhancementCancellation,
  PromptEnhancementCancellationError,
  resolveImmediatePromptEnhancementPlacement,
  shouldDeferPromptEnhancementUntilQueuedDispatch,
  type ActivePromptEnhancementMode,
  type PromptEnhancementPendingPlacement,
} from "./prompt-enhancement";
import {
  PROMPT_ENHANCEMENT_LABELS,
  type PromptEnhancementMode,
} from "@machdoch/client-ui/composer/prompt-enhancement-options";
import { getExecutionAttemptTaskId } from "./execution-retry-policy";
import { runPromptEnhancement } from "./run-prompt-enhancement";
import {
  isPromptEnhancementCurrent,
  updatePromptEnhancementAttempt,
} from "./prompt-enhancement-state";
import {
  canDispatchQueuedMessage,
  canStartQueuedMessageDispatch,
  createConflictedQueuedMessageRecovery,
  createQueuedMessageDispatchAttempt,
  createQueuedMessageRetry,
  findQueuedHead,
  isQueuedPromptEnhancementInputCurrent,
  setSessionQueuePaused,
} from "./queued-message-lifecycle";
import {
  applyEnhancedPromptToQueuedRequestIterations,
  createQueuedRequestIterations,
  getBlockingRequestIteration,
  normalizeRequestIterationCount,
} from "./request-iterations";
import {
  appendDraftBlock,
  appendTranscriptToDraft,
  clampQuickVoiceMessageLimit,
  createContextAttachment,
  createContextAttachmentFromMediaAsset,
  getImageAttachmentPaths,
  mergeContextAttachments,
  normalizeDialogSelection,
  type DialogSelection,
  type FileDropTarget,
} from "./session-context-attachments";
import { createContextAttachmentFromReference } from "@machdoch/client-ui/composer/attachment-reference";
import { normalizeSessionReasoningOverride } from "./session-reasoning";
import {
  applySessionMessageSettings,
  createSessionMessageSettings,
  getSessionMessageSettingsForReplay,
} from "./session-message-settings";
import {
  createConversationContextFromSession,
  getEffectiveSessionMode,
  removeSessionModeOverride,
  RUN_MODE_META,
} from "./session-shell";
import {
  createMemorySummaryState,
  createProviderChooserState,
} from "./session-shell-view-model";
import {
  createExecutionFromTerminalProgress,
  createExecutionMessageContent,
  isRecoveredTaskCrashMessage,
} from "./session-task-continuation";
import {
  applySmartContextPackToComposer,
  applySmartContextPackSettingsToComposer,
  applySmartContextPackSettingsToSession,
  applySmartContextPackSettingsToShellDefaults,
  doesSmartContextPackMatchComposer,
  getSmartContextPackModelSelection,
  importSmartContextPacksIntoShellState,
} from "./smart-context-packs";
import { resolvePromptHistoryRestore } from "@machdoch/client-ui/composer/restore-prompt-history";
import {
  cloneContextAttachmentsForPack,
  createSmartContextPackExportPayload,
  createSmartContextPackVariables,
  extractSmartContextPackVariables,
  filterSmartContextPacksByScope,
  getSmartContextPackMissingVariableNames,
  getSmartContextPacksForWorkspace,
} from "@machdoch/client-ui/context-packs/helpers";
import {
  collectContextPackFlowPlaceholders,
  getContextPackFlowIssue,
  getContextPackFlowsForWorkspace,
  MAX_CONTEXT_PACK_FLOWS,
  resolveContextPackFlowSteps,
} from "@machdoch/client-ui/context-packs/flows";
import {
  type ContextPackFlow,
  type SaveContextPackFlowInput,
  type SaveSmartContextPackInput,
  type SmartContextPackScope,
  type SmartContextPackScopeFilter,
} from "@machdoch/client-ui/context-packs/model";
import {
  createQueuedContextPackFlowSteps,
  type ContextPackFlowRunStep,
} from "./context-pack-flows";
import { useChatSessionRuntime } from "./use-chat-session-runtime";
import { useChatSessionShellState } from "./use-chat-session-shell-state";
import { useChatSessionSpeechInput } from "./use-chat-session-speech-input";
import { useChatSessionVoice } from "./use-chat-session-voice";
import {
  useDesktopTaskProgress,
  type DesktopTaskProgressRoute,
} from "./use-desktop-task-progress";
import { useFleetManagedSettings } from "./use-fleet-managed-settings";
import { useFleetControl } from "./use-fleet-control";
import { useSessionComposerState } from "./use-session-composer-state";
import { useSessionFileDrops } from "./use-session-file-drops";
import {
  useSessionLifecycle,
  type CreateNewSessionOptions,
} from "./use-session-lifecycle";
import { useSessionSettingsActions } from "./use-session-settings";
import {
  useSessionTaskSubmission,
  type SessionOperationConflictSubmission,
} from "./use-session-task-submission";
import { useSessionWindowControls } from "./use-session-window-controls";
import { useMessageSharing } from "./use-message-sharing";
import { useSpeechInputDevices } from "./use-speech-input-devices";
import { appControl } from "@machdoch/media-studio/tauri/ui/app-control/app-control-registry.js";

type ChatInputNeededSubmission =
  | {
      kind: "active-session";
      sessionSnapshot: ChatSessionRecord;
      task: string;
      contextAttachments: ChatSessionContextAttachment[];
      runningAction: RunningTaskMessageAction | null;
      composerClearGuard: ComposerClearGuard;
      messageSettings: ChatSessionMessageSettings;
      promptEnhancementMode: PromptEnhancementMode;
      iterationCount?: number;
      iterationMode: RequestIterationMode;
      promptEnhancementOriginalContent?: string;
      interviewEnabled: boolean;
      conversationCutoffMessageId?: string;
      reference?: ChatSessionMessageReference;
    }
  | {
      kind: "quick-task";
      task: string;
      contextAttachments: ChatSessionContextAttachment[];
    };

interface ContextPackFlowSubmission {
  kind: "context-pack-flow";
  flowId: string;
  sessionId: string;
  flowName: string;
  steps: ContextPackFlowRunStep[];
  promptEnhancementMode: PromptEnhancementMode;
}

interface ChatInputNeededState {
  submission: ChatInputNeededSubmission | ContextPackFlowSubmission;
  placeholders: ChatInputNeededPlaceholder[];
  rememberedValues: Record<string, string>;
}

const revalidateContextPackAttachments = async (
  attachments: ChatSessionContextAttachment[],
): Promise<ChatSessionContextAttachment[]> => {
  if (attachments.length === 0) {
    return attachments;
  }

  try {
    const resolution = await resolveDroppedPaths(
      attachments
        .filter(isPathContextAttachment)
        .map((attachment) => attachment.path),
    );

    return [
      ...attachments.filter(isMediaAssetContextAttachment),
      ...resolution.entries.map(createContextAttachment),
    ];
  } catch (error) {
    console.error("Failed to revalidate context pack paths", error);
    return attachments;
  }
};

interface ComposerStatusMessage {
  sessionId: string;
  text: string;
  tone: "success" | "error" | "info" | null;
}

interface MessageEditState {
  messageId: string;
  sourceSessionId: string;
  startedAt: number;
  session: ChatSessionRecord;
  promptEnhancementMode: PromptEnhancementMode;
  interviewEnabled: boolean;
}

const COMPOSER_STATUS_TIMEOUT_MS = 6_000;
const PROMPT_ENHANCEMENT_TASK_ID_PREFIX = "prompt-enhancement-";

interface PromptEnhancementPendingState {
  taskId: string;
  sessionId: string;
  mode: ActivePromptEnhancementMode;
  prompt: string;
  contextAttachments: ChatSessionContextAttachment[];
  placement: PromptEnhancementPendingPlacement;
  startedAt: number;
  ownerLaunchId: string;
  ownerWindowId: string;
  ownerInstanceId: string;
  targetMessageId?: string;
  composerClearGuard?: ComposerClearGuard;
  abortController: AbortController;
}

interface PromptEnhancementResult {
  task: string;
  taskId: string | null;
}

interface PromptEnhancementPreviewState {
  id: string;
  sessionId: string;
  content: string;
  originalContent?: string;
  contextAttachments: ChatSessionContextAttachment[];
}

const getMessageTaskId = (message: ChatSessionMessage): string => {
  return message.taskId ?? message.id;
};

const createPromptEnhancementThinkingTrace = (
  pending: PromptEnhancementPendingState,
): ReturnType<typeof createInitialThinkingTrace> => {
  const modeLabel = PROMPT_ENHANCEMENT_LABELS[pending.mode];

  return appendThinkingProgress(
    createInitialThinkingTrace("ask", pending.startedAt),
    {
      task: pending.prompt,
      mode: "ask",
      state: "executing",
      message: `${modeLabel} is refining the request before task execution.`,
      executedTools: [],
      outputSections: [],
      cancellable: true,
      timelineEvent: {
        kind: "state",
        phase: "started",
        label: "Enhancing prompt",
        detail: `${modeLabel} is refining the request before task execution.`,
        tone: "info",
      },
    },
    pending.startedAt,
  );
};

const createPromptEnhancementSessionMessages = (
  pending: PromptEnhancementPendingState,
): ChatSessionMessage[] => {
  const contextAttachments = pending.contextAttachments.map((attachment) => ({
    ...attachment,
  }));
  const thinkingMessage: ChatSessionMessage = {
    id: `${pending.taskId}-thinking`,
    taskId: pending.taskId,
    role: "agent",
    content: "",
    createdAt: pending.startedAt,
    lifecycle: {
      kind: "transient",
      owner: "prompt-enhancement",
      operationId: pending.taskId,
      slot: pending.placement === "edit-composer" ? "marker" : "thinking",
      ownerLaunchId: pending.ownerLaunchId,
      ownerWindowId: pending.ownerWindowId,
      ownerInstanceId: pending.ownerInstanceId,
      placement: pending.placement,
      ...(pending.targetMessageId
        ? { targetMessageId: pending.targetMessageId }
        : {}),
    },
    source: {
      kind: "thinking",
      thinking: createPromptEnhancementThinkingTrace(pending),
    },
  };

  if (pending.placement === "edit-composer") {
    return [thinkingMessage];
  }

  return [
    {
      id: `${pending.taskId}-user`,
      taskId: pending.taskId,
      role: "user",
      content: pending.prompt,
      createdAt: pending.startedAt,
      lifecycle: {
        kind: "transient",
        owner: "prompt-enhancement",
        operationId: pending.taskId,
        slot: "user",
        ownerLaunchId: pending.ownerLaunchId,
        ownerWindowId: pending.ownerWindowId,
        ownerInstanceId: pending.ownerInstanceId,
        placement: pending.placement,
      },
      ...(contextAttachments.length > 0 ? { contextAttachments } : {}),
    },
    thinkingMessage,
  ];
};

const PROMPT_ENHANCEMENT_WEB_SEARCH_UNAVAILABLE_REASON =
  "Configure an active web search provider in settings before using web-search enhancement.";

const getPromptEnhancementErrorMessage = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error);
};

const waitForPromptEnhancementPreviewFrame = (): Promise<void> => {
  if (typeof window === "undefined") {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
};

const isPromptEnhancementWebSearchAvailable = (
  snapshot: ReturnType<typeof useChatSessionRuntime>["runtimeSnapshot"],
): boolean => {
  const webSearch = snapshot?.webSearch;

  return Boolean(
    webSearch &&
    webSearch.activeProvider !== "none" &&
    webSearch.providerAvailability.some(
      (entry) =>
        entry.provider === webSearch.activeProvider && entry.configured,
    ),
  );
};

const hasUserMessageForTask = (
  session: ChatSessionRecord,
  taskId: string,
): boolean => {
  return session.messages.some(
    (message) =>
      message.role === "user" && getMessageTaskId(message) === taskId,
  );
};

const compareQueuedMessages = (
  left: ChatSessionQueuedMessage,
  right: ChatSessionQueuedMessage,
): number =>
  left.sessionId.localeCompare(right.sessionId) ||
  left.orderRank - right.orderRank ||
  left.createdAt - right.createdAt ||
  left.id.localeCompare(right.id);

const sortQueuedMessages = (
  messages: ChatSessionQueuedMessage[],
): ChatSessionQueuedMessage[] => [...messages].sort(compareQueuedMessages);

const areQueuedMessageListsIdentical = (
  left: readonly ChatSessionQueuedMessage[],
  right: readonly ChatSessionQueuedMessage[],
): boolean =>
  left.length === right.length &&
  left.every((message, index) => message === right[index]);

const isQueuedMessageInProgress = (
  message: ChatSessionQueuedMessage,
): boolean =>
  message.status === "enhancing" || message.status === "dispatching";

const setQueuedMessageStatus = (
  message: ChatSessionQueuedMessage,
  status: ChatSessionQueuedMessage["status"],
  updatedAt: number,
  failureMessage?: string,
): ChatSessionQueuedMessage => {
  const nextMessage = {
    ...message,
    status,
    statusUpdatedAt: updatedAt,
    updatedAt,
  };

  delete nextMessage.failureMessage;
  if (status === "queued") {
    delete nextMessage.promptEnhancementAttempt;
  }

  return status === "failed" && failureMessage?.trim()
    ? { ...nextMessage, failureMessage: failureMessage.trim() }
    : nextMessage;
};

const reorderQueuedMessagesWithinSession = (
  messages: ChatSessionQueuedMessage[],
  messageId: string,
  targetIndex: number,
): ChatSessionQueuedMessage[] => {
  const movingMessage = messages.find((message) => message.id === messageId);

  if (!movingMessage) {
    return messages;
  }

  const sessionMessages = sortQueuedMessages(
    messages.filter((message) => message.sessionId === movingMessage.sessionId),
  );
  const reorderedSessionMessages = moveQueuedMessageBlock(
    sessionMessages,
    messageId,
    targetIndex,
  );

  if (reorderedSessionMessages === sessionMessages) {
    return messages;
  }

  let nextSessionMessageIndex = 0;

  const reorderedAt = Date.now();

  return messages.map((message) => {
    if (message.sessionId !== movingMessage.sessionId) {
      return message;
    }

    const replacement = reorderedSessionMessages[nextSessionMessageIndex];
    nextSessionMessageIndex += 1;

    return replacement
      ? {
          ...replacement,
          orderRank: nextSessionMessageIndex - 1,
          orderUpdatedAt: reorderedAt,
        }
      : message;
  });
};

interface AttachmentImagePreviewState {
  attachment: ChatSessionContextAttachment;
  source: string | null;
  loading: boolean;
  error: string | null;
}

export interface UseChatSessionControllerOptions {
  enableBackgroundMaintenance?: boolean;
  enableTaskProgress?: boolean;
  includeHistoryContent?: boolean;
  isolateActiveSession?: boolean;
  persistActiveSession?: boolean;
  settingsSurfaceOpen?: boolean;
  trackSessionReads?: boolean;
  fileDropTarget?: FileDropTarget;
}

const CLIPBOARD_IMAGE_MEDIA_TYPES: readonly AgentModelImageMediaType[] = [
  "image/gif",
  "image/heic",
  "image/heif",
  "image/jpeg",
  "image/png",
  "image/webp",
];
const ACTIVE_DESKTOP_TASK_RECONCILE_INTERVAL_MS = 15_000;
const ACTIVE_DESKTOP_TASK_MISSING_GRACE_MS = 45_000;
const ACTIVE_DESKTOP_TASK_MISSING_CONFIRMATION_COUNT = 3;
const CHAT_OPERATION_WINDOW_ID_KEY = "machdoch.chat-operation-window-id";

const getOrCreateChatOperationWindowId = (): string => {
  try {
    const existingWindowId = window.sessionStorage
      .getItem(CHAT_OPERATION_WINDOW_ID_KEY)
      ?.trim();

    if (existingWindowId) {
      return existingWindowId;
    }

    const windowId = crypto.randomUUID();
    window.sessionStorage.setItem(CHAT_OPERATION_WINDOW_ID_KEY, windowId);
    return windowId;
  } catch {
    return crypto.randomUUID();
  }
};
const INACTIVE_DESKTOP_TASK_RECOVERY_ROUTE_TTL_MS = 2 * 60_000;
const dispatchingQueuedMessageIds = new Set<string>();

type InactiveDesktopTaskObservation = {
  firstMissingAt: number;
  missCount: number;
};

type InactiveDesktopTaskRecoveryRoute = {
  sessionId: string;
  expiresAt: number;
};

const getClipboardImageMediaType = (
  file: File,
): AgentModelImageMediaType | null => {
  const normalizedMediaType = file.type.trim().toLowerCase();
  const mediaType = CLIPBOARD_IMAGE_MEDIA_TYPES.find(
    (candidate) => candidate === normalizedMediaType,
  );

  return mediaType ?? getImageInputMediaTypeForPath(file.name) ?? null;
};

const saveSupportedClipboardImageFiles = async (
  files: File[],
  provider: RuntimeProvider,
  model: string,
): Promise<string[]> => {
  if (!modelSupportsImageInput(provider, model)) {
    console.error(createImageInputUnsupportedModelMessage(provider, model));
    return [];
  }

  const supportedFiles = files.flatMap((file) => {
    const mediaType = getClipboardImageMediaType(file);

    if (
      !mediaType ||
      !providerSupportsImageInputMediaType(provider, mediaType, model)
    ) {
      console.error(
        `Unsupported pasted image format \`${file.type || file.name || "unknown"}\`. Supported extensions for provider \`${provider}\`: ${getSupportedImageInputExtensions(
          provider,
          model,
        ).join(", ")}.`,
      );
      return [];
    }

    return [{ file, mediaType }];
  });

  return Promise.all(
    supportedFiles.map(({ file, mediaType }) =>
      saveClipboardImageAttachment({
        blob: file,
        mediaType,
        fileName: file.name,
      }),
    ),
  );
};

export const useChatSessionController = (
  options: UseChatSessionControllerOptions = {},
) => {
  const backgroundMaintenanceEnabled =
    options.enableBackgroundMaintenance !== false;
  useProviderModelCatalog(backgroundMaintenanceEnabled);
  const state = useChatSessionShellState({
    includeHistoryContent: options.includeHistoryContent,
    isolateActiveSession: options.isolateActiveSession,
    persistActiveSession: options.persistActiveSession,
    trackSessionReads: options.trackSessionReads,
  });
  const settingsSurfaceOpen =
    state.catalogOpen || options.settingsSurfaceOpen === true;
  const shellStateRef = useRef(state.shellState);
  shellStateRef.current = state.shellState;
  const activeSessionIdRef = useRef(state.activeSessionId);
  activeSessionIdRef.current = state.activeSessionId;
  const [chatOperationWindowId] = useState(getOrCreateChatOperationWindowId);
  const [chatOperationInstanceId] = useState(() => crypto.randomUUID());
  const activeDesktopTasksRef = useRef<Map<string, string>>(new Map());
  const unsettledDesktopTasksRef = useRef<Map<string, string>>(new Map());
  const activePromptEnhancementInputsRef = useRef<Map<string, string>>(
    new Map(),
  );
  const interviewComposerClearGuardsRef = useRef(
    new WeakMap<ChatInterviewStartContext, ComposerClearGuard>(),
  );
  const chatInterviewRequestRevisionRef = useRef(0);
  const attachmentMutationVersionsRef = useRef<Map<string, number>>(new Map());
  const invalidateAttachmentMutation = useCallback((key: string): void => {
    attachmentMutationVersionsRef.current.set(
      key,
      (attachmentMutationVersionsRef.current.get(key) ?? 0) + 1,
    );
  }, []);
  const ignoredDesktopTaskIdsRef = useRef<Set<string>>(new Set());
  const promptEnhancementAbortControllersRef = useRef(
    new Set<AbortController>(),
  );
  useEffect(
    () => () => {
      for (const controller of promptEnhancementAbortControllersRef.current) {
        controller.abort();
      }
    },
    [],
  );
  const sessionOperationConflictHandlerRef = useRef<
    (submission: SessionOperationConflictSubmission) => boolean
  >(() => false);
  const remoteSessionMessageSubmitRef = useRef<
    (input: {
      sessionId: string;
      prompt: string;
      promptEnhancementMode: PromptEnhancementMode;
      interviewEnabled: boolean;
      goalObjective?: string;
      iterationCount?: number;
      iterationMode?: RequestIterationMode;
      runningAction?: RunningTaskMessageAction;
      contextAttachments?: ChatSessionContextAttachment[];
      preserveDraft?: boolean;
      reference?: ChatSessionMessageReference;
    }) => boolean
  >(() => false);
  const inactiveDesktopTaskObservationsRef = useRef<
    Map<string, InactiveDesktopTaskObservation>
  >(new Map());
  const inactiveDesktopTaskRecoveryRoutesRef = useRef<
    Map<string, InactiveDesktopTaskRecoveryRoute>
  >(new Map());
  const desktopTaskProgressRoutesRef = useRef<
    Map<string, DesktopTaskProgressRoute>
  >(new Map());
  const recoveredTaskAssistantTextRef = useRef<Map<string, string>>(new Map());
  const recoveredTransientTaskIdsRef = useRef<Set<string>>(new Set());
  const orphanedChatOperationCancellationIdsRef = useRef<Set<string>>(
    new Set(),
  );
  const transientTaskMissingObservationsRef = useRef<
    Map<string, InactiveDesktopTaskObservation>
  >(new Map());
  const activeTaskRouteHydrationSignatureRef = useRef<string | null>(null);
  const [attachmentImagePreview, setAttachmentImagePreview] =
    useState<AttachmentImagePreviewState | null>(null);
  const attachmentImagePreviewObjectUrlRef = useRef<string | null>(null);
  const attachmentImagePreviewRequestRef = useRef(0);
  const {
    preview: filePreview,
    showPreview,
    closePreview: handleCloseFilePreview,
    openExternally: handleOpenFilePreviewExternally,
    markdownContext: filePreviewMarkdownContext,
  } = useFilePreview();
  const [runningTaskMessageAction, setRunningTaskMessageAction] =
    useState<RunningTaskMessageAction>(DEFAULT_RUNNING_TASK_MESSAGE_ACTION);
  const [runningTaskMessageActionLoaded, setRunningTaskMessageActionLoaded] =
    useState(false);
  const [chatInterviewEnabled, setChatInterviewEnabled] = useState(false);
  const [promptEnhancementMode, setPromptEnhancementMode] =
    useState<PromptEnhancementMode>("off");
  const [messageEdit, setMessageEdit] = useState<MessageEditState | null>(null);
  const messageEditRef = useRef<MessageEditState | null>(null);
  messageEditRef.current = messageEdit;
  const closeMessageEdit = useCallback(
    (messageId?: string): void => {
      const current = messageEditRef.current;

      if (!current || (messageId && current.messageId !== messageId)) {
        return;
      }

      invalidateAttachmentMutation(`message-edit:${current.messageId}`);
      setMessageEdit(null);
    },
    [invalidateAttachmentMutation],
  );
  const [promptEnhancementStatus, setPromptEnhancementStatus] =
    useState<ComposerStatusMessage | null>(null);
  const dismissPromptEnhancementStatus = useCallback((): void => {
    setPromptEnhancementStatus(null);
  }, []);
  const [promptEnhancementPendingTasks, setPromptEnhancementPendingTasks] =
    useState<PromptEnhancementPendingState[]>([]);
  const [promptEnhancementPreview, setPromptEnhancementPreview] =
    useState<PromptEnhancementPreviewState | null>(null);
  const [chatInterview, setChatInterview] =
    useState<ChatInterviewDialogState | null>(null);
  const isMessageEditPromptEnhancementPending = Boolean(
    messageEdit &&
    promptEnhancementPendingTasks.some(
      (pending) =>
        pending.sessionId === messageEdit.sourceSessionId &&
        pending.placement === "edit-composer",
    ),
  );
  const activeMessageEdit = isMessageEditPromptEnhancementPending
    ? null
    : messageEdit;
  const activeMessageEditRef = useRef<MessageEditState | null>(null);
  activeMessageEditRef.current = activeMessageEdit;

  useEffect(() => {
    if (!promptEnhancementStatus) {
      return;
    }

    const status = promptEnhancementStatus;
    return scheduleAppNotificationDismiss(() => {
      setPromptEnhancementStatus((current) =>
        current === status ? null : current,
      );
    }, COMPOSER_STATUS_TIMEOUT_MS);
  }, [promptEnhancementStatus]);

  useEffect(
    () => () => {
      attachmentImagePreviewRequestRef.current += 1;
      if (attachmentImagePreviewObjectUrlRef.current) {
        URL.revokeObjectURL(attachmentImagePreviewObjectUrlRef.current);
        attachmentImagePreviewObjectUrlRef.current = null;
      }
    },
    [],
  );
  const [chatInputNeeded, setChatInputNeeded] =
    useState<ChatInputNeededState | null>(null);
  const queuedSessionMessages = state.shellState.queuedSessionMessages;
  const blockedQueuedTaskIdsSignature = useMemo(
    () =>
      queuedSessionMessages
        .flatMap((message) =>
          message.blockedByTaskId
            ? [`${message.id}:${message.blockedByTaskId}`]
            : [],
        )
        .sort()
        .join("\0"),
    [queuedSessionMessages],
  );
  const updateQueuedSessionMessages = useCallback(
    (
      updater: (
        messages: ChatSessionQueuedMessage[],
      ) => ChatSessionQueuedMessage[],
    ): void => {
      state.applyShellState((prev) => {
        const nextQueuedMessages = sortQueuedMessages(
          updater(prev.queuedSessionMessages),
        );

        if (
          areQueuedMessageListsIdentical(
            nextQueuedMessages,
            prev.queuedSessionMessages,
          )
        ) {
          return prev;
        }

        const nextMessageIds = new Set(
          nextQueuedMessages.map((message) => message.id),
        );
        const removedMessageIds = prev.queuedSessionMessages
          .filter((message) => !nextMessageIds.has(message.id))
          .map((message) => message.id);
        const queuedMessageTombstones = {
          ...prev.queuedMessageTombstones,
        };
        const deletedAt = Date.now();

        for (const messageId of removedMessageIds) {
          queuedMessageTombstones[messageId] = deletedAt;
        }

        return {
          ...prev,
          queuedSessionMessages: nextQueuedMessages,
          queuedMessageTombstones: Object.fromEntries(
            Object.entries(queuedMessageTombstones)
              .sort((left, right) => right[1] - left[1])
              .slice(0, 2_048),
          ),
        };
      });
    },
    [state.applyShellState],
  );
  const composerState = useSessionComposerState(state);
  const updateMessageEditSession = useCallback(
    (updater: (session: ChatSessionRecord) => ChatSessionRecord): void => {
      setMessageEdit((current) =>
        current
          ? {
              ...current,
              session: updater(current.session),
            }
          : current,
      );
    },
    [],
  );
  const activeComposerSession = useMemo<ChatSessionRecord>(
    () =>
      activeMessageEdit?.session ?? {
        ...state.activeSession,
        draft: composerState.activeDraft,
        draftContextAttachments: composerState.activeContextAttachments,
      },
    [
      activeMessageEdit,
      composerState.activeContextAttachments,
      composerState.activeDraft,
      state.activeSession,
    ],
  );
  const runtime = useChatSessionRuntime({
    catalogOpen: settingsSurfaceOpen,
    activeSessionProvider: activeComposerSession.provider,
    activeSessionWorkspace: activeComposerSession.workspace,
  });
  const retrySettingsRef = useRef(runtime.userAgentLimitsSettings);
  retrySettingsRef.current = runtime.userAgentLimitsSettings;
  const voice = useChatSessionVoice({
    refreshKey: settingsSurfaceOpen,
    activeSessionId: state.activeSession.id,
    settings: state.shellState.voice,
    conversationAutoSpeakOverride: state.activeSession.voiceAutoSpeakOverride,
    conversationProfileId: state.activeSession.voiceProfileOverride,
    onConversationProfileChange: (value) =>
      state.applyShellState((previous) => ({
        ...previous,
        sessions: previous.sessions.map((session) => {
          if (session.id !== state.activeSession.id) return session;
          const updated = { ...session, updatedAt: Date.now() };
          if (value === undefined) delete updated.voiceProfileOverride;
          else updated.voiceProfileOverride = value;
          return updated;
        }),
      })),
    onConversationAutoSpeakChange: (value) =>
      state.applyShellState((previous) => ({
        ...previous,
        sessions: previous.sessions.map((session) => {
          if (session.id !== state.activeSession.id) return session;
          const updated = { ...session, updatedAt: Date.now() };
          if (value === undefined) delete updated.voiceAutoSpeakOverride;
          else updated.voiceAutoSpeakOverride = value;
          return updated;
        }),
      })),
    aiVoiceSettings: runtime.userVoiceSettings,
    visibleMessages: state.visibleMessages,
    onSettingsChange: (updater) => {
      state.applyShellState((prev) => ({
        ...prev,
        voice: updater(prev.voice),
      }));
    },
  });
  const handleSpeechTranscript = useCallback(
    (sessionId: string, transcript: string): void => {
      const normalizedTranscript = transcript.trim();

      if (!normalizedTranscript) {
        return;
      }

      const currentEdit = activeMessageEditRef.current;

      if (currentEdit?.sourceSessionId === sessionId) {
        updateMessageEditSession((session) => ({
          ...session,
          draft: appendTranscriptToDraft(session.draft, normalizedTranscript),
          updatedAt: Date.now(),
        }));
        return;
      }

      if (sessionId === state.activeSession.id) {
        composerState.commitHistoryPreview();
        state.setDraftValue((currentDraft) =>
          appendTranscriptToDraft(currentDraft, normalizedTranscript),
        );
        return;
      }

      state.updateSessionById(sessionId, (session) => {
        const updatedAt = Date.now();

        return {
          ...session,
          draft: appendTranscriptToDraft(session.draft, normalizedTranscript),
          draftUpdatedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [
      composerState.commitHistoryPreview,
      state.activeSession.id,
      state.setDraftValue,
      state.updateSessionById,
      updateMessageEditSession,
    ],
  );
  const speechInput = useChatSessionSpeechInput({
    activeSessionId: state.activeSession.id,
    settings: runtime.userSpeechToTextSettings,
    onTranscript: handleSpeechTranscript,
  });
  const speechInputDevices = useSpeechInputDevices(
    settingsSurfaceOpen && state.settingsSection === "voice",
  );
  useFleetDeviceUiSettings({
    voice,
    speechInput,
    speechInputDevices,
    flushPersistence: state.flushPersistence,
  });
  const {
    registry: instructionRegistry,
    loading: instructionRegistryLoading,
    saving: instructionRegistrySaving,
    message: instructionRegistryMessage,
    onRefresh: refreshInstructionRegistry,
    onSave: handleInstructionSave,
  } = useInstructionManagement(state.activeSession.workspace, {
    loadRegistry: listInstructions,
    mutate: mutateInstructions,
    ...createWorkspaceInstructionLifecycle({
      stopTerminals: async (previousRoot) => {
        const { disposeWorkspaceTerminals } =
          await import("../../workspace-management/workspace-terminal-store");
        await disposeWorkspaceTerminals(previousRoot);
      },
      relinkWorkspace: (previousRoot, nextRoot) => {
        state.applyShellState((previous) => ({
          ...previous,
          recentWorkspaces: rememberRecentWorkspace(
            removeRecentWorkspace(previous.recentWorkspaces, previousRoot),
            nextRoot,
          ),
        }));
      },
    }),
  });
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void subscribeToUserSettingsChanged((kind) => {
      if (kind === "instructions") void refreshInstructionRegistry();
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unsubscribe = unlisten;
    });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [refreshInstructionRegistry]);
  const isDesktop = isTauri();
  const providerChooserState = createProviderChooserState({
    isDesktop,
    runtimeSnapshot: runtime.runtimeSnapshot,
    globalProviders: runtime.globalProviders,
  });
  const lifecycleActions = useSessionLifecycle({
    state,
    providerChooserState,
  });
  const handleCreateSession = useCallback(
    (newSessionOptions: CreateNewSessionOptions = {}): void => {
      const sessionId = activeSessionIdRef.current;
      composerState.resetDraftHistoryState();
      invalidateAttachmentMutation(`session:${sessionId}`);
      lifecycleActions.createNewSession(newSessionOptions);
    },
    [
      composerState.resetDraftHistoryState,
      invalidateAttachmentMutation,
      lifecycleActions,
    ],
  );
  const createPoseChat = useCallback(
    (
      poseScene:
        | import("@machdoch/media-studio/core/media/contracts.js").MediaPoseMap
        | null,
      createdSessionId?: string,
    ): string => {
      const previousSessionId = activeSessionIdRef.current;
      composerState.resetDraftHistoryState();
      invalidateAttachmentMutation(`session:${previousSessionId}`);
      const sessionId = lifecycleActions.createNewSession({
        workspace: null,
        ...(createdSessionId ? { id: createdSessionId } : {}),
      });
      state.updateSessionById(sessionId, (session) => ({
        ...session,
        draft: poseScene ? "Refine this pose scene" : "Create a pose scene",
        draftUpdatedAt: Date.now(),
        specialSession: "pose",
        ...(poseScene ? { poseScene } : {}),
        mode: "machdoch",
        uiControlEnabled:
          runtime.runtimeSnapshot?.uiControl?.available === true,
        updatedAt: Date.now(),
      }));
      return sessionId;
    },
    [
      composerState.resetDraftHistoryState,
      invalidateAttachmentMutation,
      lifecycleActions,
      runtime.runtimeSnapshot?.uiControl?.available,
      state.updateSessionById,
    ],
  );
  const updatePoseScene = useCallback(
    (
      sessionId: string,
      poseScene: import("@machdoch/media-studio/core/media/contracts.js").MediaPoseMap,
    ): void => {
      state.updateSessionById(sessionId, (session) =>
        session.specialSession === "pose"
          ? { ...session, poseScene, updatedAt: Date.now() }
          : session,
      );
    },
    [state.updateSessionById],
  );
  const settingsActions = useSessionSettingsActions(state);
  const windowControls = useSessionWindowControls();
  const workspaceSnapshotMatchesSession =
    activeComposerSession.workspace === null ||
    (runtime.runtimeSnapshot !== null &&
      createWorkspaceRootKey(
        runtime.runtimeSnapshot.workspaceRoot.replace(/^[\\/]{2}\?[\\/]/u, ""),
      ) ===
        createWorkspaceRootKey(
          activeComposerSession.workspace.replace(/^[\\/]{2}\?[\\/]/u, ""),
        ));
  const workspaceMemoryEnabled =
    activeComposerSession.workspace !== null &&
    ((workspaceSnapshotMatchesSession
      ? runtime.runtimeSnapshot?.workspaceMemoryEnabled
      : undefined) ??
      runtime.userMemorySettings.workspaceDefaultEnabled !== false);
  const memorySummaryState = createMemorySummaryState({
    session: activeComposerSession,
    userMemorySettings: runtime.userMemorySettings,
    workspaceMemoryEntries: runtime.workspaceMemoryEntries,
    workspaceMemoryEnabled,
  });
  const currentSessionTitle = getSessionTitle(state.activeSession);
  const memorySourceSessions = useMemo(
    () =>
      state.shellState.sessions.map((session) => ({
        id: session.id,
        title: getSessionTitle(session),
      })),
    [state.shellState.sessions],
  );
  const activeChatOperationIds = useMemo(() => {
    return state.shellState.sessions.flatMap((session) =>
      getActiveChatOperationIds(session),
    );
  }, [state.shellState.sessions]);
  const chatViewOperationIds = useMemo(
    () =>
      state.shellState.sessions.flatMap((session) =>
        isQuickVoiceSession(session) ? [] : getActiveChatOperationIds(session),
      ),
    [state.shellState.sessions],
  );
  const hasRunningSession = activeChatOperationIds.length > 0;
  const activeChatOperationIdsSignature = activeChatOperationIds.join("\0");
  const sessionOwnershipSignature = useMemo(
    () =>
      state.shellState.sessions
        .map((session) => session.id)
        .sort()
        .join("\0"),
    [state.shellState.sessions],
  );
  const transientChatOperationIdsSignature = useMemo(() => {
    return state.shellState.sessions
      .flatMap((session) =>
        session.messages.flatMap((message) =>
          isTransientChatOperationMessage(message)
            ? [getMessageTaskId(message)]
            : [],
        ),
      )
      .sort()
      .join("\0");
  }, [state.shellState.sessions]);
  const runningTaskIdsSignature = useMemo(() => {
    return state.shellState.sessions
      .map((session) => getLatestRunningTaskId(session))
      .filter((taskId): taskId is string => Boolean(taskId))
      .sort()
      .join("\0");
  }, [state.shellState.sessions]);
  const activeSessionQueuedMessages = useMemo(() => {
    return queuedSessionMessages.filter(
      (message) => message.sessionId === state.activeSession.id,
    );
  }, [queuedSessionMessages, state.activeSession.id]);
  const quickTaskSession = useMemo(() => {
    return state.shellState.sessions.find(isQuickVoiceSession) ?? null;
  }, [state.shellState.sessions]);
  const quickTaskDraft = quickTaskSession?.draft ?? "";
  const quickTaskContextAttachments =
    quickTaskSession?.draftContextAttachments ?? [];
  const quickTaskVisibleMessages = useMemo(() => {
    return quickTaskSession
      ? createVisibleConversationMessages(quickTaskSession.messages)
      : [];
  }, [quickTaskSession]);
  const activeRunMode = getEffectiveSessionMode(
    activeComposerSession.mode,
    runtime.runtimeSnapshot,
  );
  const activeRunModeMeta = RUN_MODE_META[activeRunMode];
  const defaultRunMode = runtime.runtimeSnapshot?.mode ?? "machdoch";
  const effectiveReasoning = runtime.runtimeSnapshot?.reasoning ?? "default";
  const workspaceReasoningProvider =
    runtime.runtimeSnapshot?.provider === "unconfigured"
      ? undefined
      : runtime.runtimeSnapshot?.provider;
  const workspaceReasoningModel = runtime.runtimeSnapshot?.model;
  const normalizedEffectiveReasoning = normalizeReasoningModeForProvider(
    effectiveReasoning,
    activeComposerSession.provider,
    activeComposerSession.model,
  );
  const workspaceDefaultReasoning = normalizeReasoningModeForProvider(
    runtime.runtimeSnapshot?.defaultReasoning ?? effectiveReasoning,
    workspaceReasoningProvider ?? null,
    workspaceReasoningModel,
  );
  const activeSessionReasoningOverride = normalizeSessionReasoningOverride(
    activeComposerSession.reasoning,
    activeComposerSession.provider,
    activeComposerSession.model,
  );
  const activeReasoning =
    activeSessionReasoningOverride ?? normalizedEffectiveReasoning;
  const quickTaskDefaultsRef = useRef({
    session: state.activeSession,
    reasoning: activeSessionReasoningOverride,
  });
  quickTaskDefaultsRef.current = {
    session: state.activeSession,
    reasoning: activeSessionReasoningOverride,
  };
  const runtimeSnapshotRef = useRef(runtime.runtimeSnapshot);
  runtimeSnapshotRef.current = runtime.runtimeSnapshot;
  const isUsingWorkspaceDefaultMode = !activeComposerSession.mode;
  const isUsingWorkspaceDefaultReasoning = !activeSessionReasoningOverride;
  const hasActiveWorkspace = activeComposerSession.workspace !== null;
  const defaultAdaptiveControllerEnabled =
    runtime.userDesktopSettingsLoaded && workspaceSnapshotMatchesSession
      ? resolveAdaptiveControllerEnabled(
          runtime.userDesktopSettings.adaptiveControllerEnabled,
          hasActiveWorkspace
            ? runtime.runtimeSnapshot?.adaptiveControllerOverride
            : null,
        )
      : null;
  const workspaceLocked = isSessionWorkspaceLocked(activeComposerSession);
  const workspaceContextPacks = useMemo(
    () =>
      getSmartContextPacksForWorkspace(
        state.shellState.contextPacks,
        activeComposerSession.workspace,
      ),
    [activeComposerSession.workspace, state.shellState.contextPacks],
  );
  const workspaceContextPackFlows = useMemo(
    () =>
      getContextPackFlowsForWorkspace(
        state.shellState.contextPackFlows,
        activeComposerSession.workspace,
      ),
    [activeComposerSession.workspace, state.shellState.contextPackFlows],
  );
  const matchedContextPackIds = useMemo(() => {
    if (
      !activeComposerSession.draft.trim() &&
      activeComposerSession.draftContextAttachments.length === 0
    ) {
      return [];
    }

    const matchedIds: string[] = [];

    for (const pack of workspaceContextPacks) {
      if (
        doesSmartContextPackMatchComposer(pack, {
          draft: activeComposerSession.draft,
          contextAttachments: activeComposerSession.draftContextAttachments,
        })
      ) {
        matchedIds.push(pack.id);
      }
    }

    return matchedIds;
  }, [
    activeComposerSession.draft,
    activeComposerSession.draftContextAttachments,
    workspaceContextPacks,
  ]);
  const activeSessionImageInputSupported = modelSupportsImageInput(
    activeComposerSession.provider,
    activeComposerSession.model,
  );
  const activeSessionImageAttachmentPaths = getImageAttachmentPaths(
    activeComposerSession.draftContextAttachments,
  );
  const activeSessionImageInputError =
    activeSessionImageAttachmentPaths.length > 0 &&
    !activeSessionImageInputSupported
      ? createImageInputUnsupportedModelMessage(
          activeComposerSession.provider,
          activeComposerSession.model,
        )
      : null;
  const activePromptEnhancementMode =
    activeComposerSession.temporaryPackSettings?.promptEnhancementMode ??
    activeMessageEdit?.promptEnhancementMode ??
    promptEnhancementMode;
  const activeChatInterviewEnabled =
    activeComposerSession.temporaryPackSettings?.interviewEnabled ??
    activeMessageEdit?.interviewEnabled ??
    chatInterviewEnabled;
  const chatInterviewBusy =
    chatInterview?.status === "loading" || chatInterview?.status === "starting";
  const promptEnhancementBusy = promptEnhancementPendingTasks.length > 0;
  const desktopActivityState = useMemo(
    () =>
      resolveDesktopActivityState({
        shellState: state.shellState,
        hasHydrated: state.hasHydrated,
        promptEnhancementBusy,
        chatInterviewBusy,
      }),
    [
      chatInterviewBusy,
      promptEnhancementBusy,
      state.hasHydrated,
      state.shellState,
    ],
  );
  useEffect(() => {
    if (!isDesktop || !state.hasHydrated) {
      return;
    }

    void syncDesktopActivityIndicator(desktopActivityState).catch((error) => {
      console.error("Failed to sync desktop activity indicator", error);
    });
  }, [desktopActivityState, isDesktop, state.hasHydrated]);
  const promptEnhancementWebSearchAvailable =
    isPromptEnhancementWebSearchAvailable(runtime.runtimeSnapshot);
  const promptEnhancementUnavailableReason =
    activePromptEnhancementMode === "web-search" &&
    !promptEnhancementWebSearchAvailable
      ? PROMPT_ENHANCEMENT_WEB_SEARCH_UNAVAILABLE_REASON
      : null;
  const activePromptEnhancementPending =
    promptEnhancementPendingTasks.find(
      (pending) => pending.sessionId === state.activeSession.id,
    ) ?? null;
  const activeSessionHasPromptEnhancementPlaceholder =
    state.activeSession.messages.some(
      (message) =>
        isTransientChatOperationMessage(message) &&
        message.lifecycle?.owner === "prompt-enhancement",
    );
  const activeSessionPromptEnhancementBusy =
    activePromptEnhancementPending !== null ||
    activeSessionHasPromptEnhancementPlaceholder;
  const workspaceSwitchBlocked =
    !canChangeSessionWorkspace(
      activeComposerSession,
      true,
      activeSessionQueuedMessages,
    ) ||
    !canChangeSessionWorkspace(
      state.activeSession,
      true,
      activeSessionQueuedMessages,
    ) ||
    activeSessionPromptEnhancementBusy ||
    [...activeDesktopTasksRef.current.values()].includes(
      state.activeSession.id,
    ) ||
    [...unsettledDesktopTasksRef.current.values()].includes(
      state.activeSession.id,
    );
  const activeSessionSendDisabledReason =
    promptEnhancementUnavailableReason ?? activeSessionImageInputError;
  const canComposeMessage =
    !speechInput.recording &&
    !speechInput.transcribing &&
    !chatInterviewBusy &&
    !promptEnhancementUnavailableReason &&
    !activeSessionImageInputError;
  const canSendMessage =
    Boolean(activeComposerSession.draft.trim()) && canComposeMessage;
  const uiControlAvailability = runtime.runtimeSnapshot?.uiControl;
  const isUiControlAvailable = uiControlAvailability?.available === true;
  const uiControlDescription = isUiControlAvailable
    ? uiControlAvailability.supportsWindowHandles
      ? "Let machdoch inspect the desktop, capture windows, drive mouse and keyboard, and on Windows target native window/control handles."
      : "Let machdoch inspect the desktop, capture windows, and drive mouse and keyboard when GUI automation is available."
    : (uiControlAvailability?.reason ??
      "Desktop UI control is unavailable for this workspace or environment right now.");
  const quickTaskMode = quickTaskSession?.mode ?? state.activeSession.mode;
  const quickTaskEffectiveRunMode = getEffectiveSessionMode(
    quickTaskMode,
    runtime.runtimeSnapshot,
  );
  const quickTaskUseGlobalMemory =
    quickTaskSession?.useGlobalMemory ?? state.activeSession.useGlobalMemory;
  const quickTaskUiControlEnabled =
    quickTaskSession?.uiControlEnabled ?? state.activeSession.uiControlEnabled;
  const quickTaskGlobalMemoryAvailable =
    runtime.userMemorySettings.globalEnabled;
  const quickTaskGlobalMemoryEnabled =
    quickTaskGlobalMemoryAvailable && quickTaskUseGlobalMemory;
  const quickTaskProvider =
    quickTaskSession?.provider ?? state.activeSession.provider;
  const quickTaskModel = quickTaskSession?.model ?? state.activeSession.model;
  const quickTaskImageInputSupported = modelSupportsImageInput(
    quickTaskProvider,
    quickTaskModel,
  );
  const quickTaskImageAttachmentPaths = getImageAttachmentPaths(
    quickTaskContextAttachments,
  );
  const quickTaskImageInputError =
    quickTaskImageAttachmentPaths.length > 0 && !quickTaskImageInputSupported
      ? createImageInputUnsupportedModelMessage(
          quickTaskProvider,
          quickTaskModel,
        )
      : null;
  const quickTaskCanSend =
    !quickTaskImageInputError &&
    !(
      quickTaskSession &&
      getSessionOverviewStatus(quickTaskSession) === "running"
    );
  const aiContextMessageLimit = clampAiContextMessageLimit(
    runtime.userDesktopSettings.aiContextMaxMessages,
  );
  const handlePromptEnhancementModeChange = useCallback(
    (mode: PromptEnhancementMode): void => {
      if (activeMessageEditRef.current) {
        setMessageEdit((current) => {
          if (!current) {
            return current;
          }

          return {
            ...current,
            ...(!current.session.temporaryPackSettings
              ? { promptEnhancementMode: mode }
              : {}),
            session: current.session.temporaryPackSettings
              ? {
                  ...current.session,
                  temporaryPackSettings: {
                    ...current.session.temporaryPackSettings,
                    promptEnhancementMode: mode,
                  },
                }
              : current.session,
          };
        });
        setPromptEnhancementStatus(null);
        return;
      }

      if (state.activeSession.temporaryPackSettings) {
        state.updateSessionById(state.activeSession.id, (session) =>
          session.temporaryPackSettings
            ? {
                ...session,
                temporaryPackSettings: {
                  ...session.temporaryPackSettings,
                  promptEnhancementMode: mode,
                },
                updatedAt: Date.now(),
              }
            : session,
        );
      } else {
        setPromptEnhancementMode(mode);
      }
      setPromptEnhancementStatus(null);
    },
    [
      state.activeSession.id,
      state.activeSession.temporaryPackSettings,
      state.updateSessionById,
    ],
  );
  const handleInterviewEnabledChange = useCallback(
    (enabled: boolean): void => {
      if (activeMessageEditRef.current) {
        setMessageEdit((current) =>
          current
            ? {
                ...current,
                ...(!current.session.temporaryPackSettings
                  ? { interviewEnabled: enabled }
                  : {}),
                session: current.session.temporaryPackSettings
                  ? {
                      ...current.session,
                      temporaryPackSettings: {
                        ...current.session.temporaryPackSettings,
                        interviewEnabled: enabled,
                      },
                    }
                  : current.session,
              }
            : current,
        );
        return;
      }

      if (state.activeSession.temporaryPackSettings) {
        state.updateSessionById(state.activeSession.id, (session) =>
          session.temporaryPackSettings
            ? {
                ...session,
                temporaryPackSettings: {
                  ...session.temporaryPackSettings,
                  interviewEnabled: enabled,
                },
                updatedAt: Date.now(),
              }
            : session,
        );
      } else {
        setChatInterviewEnabled(enabled);
      }
    },
    [
      state.activeSession.id,
      state.activeSession.temporaryPackSettings,
      state.updateSessionById,
    ],
  );

  const handleSessionMemoryEnabledChange = useCallback(
    (enabled: boolean): void => {
      if (activeMessageEditRef.current) {
        updateMessageEditSession((session) => ({
          ...session,
          sessionMemoryEnabled: enabled,
          updatedAt: Date.now(),
        }));
        return;
      }

      settingsActions.setSessionMemoryEnabled(enabled);
    },
    [settingsActions, updateMessageEditSession],
  );
  const forgetSessionMemory = useCallback(
    (sessionId: string, memoryId: string): void => {
      const updatedAt = Date.now();
      state.updateSessionById(sessionId, (session) => ({
        ...session,
        sessionMemory: session.sessionMemory.filter(
          (entry) => entry.id !== memoryId,
        ),
        updatedAt,
      }));

      if (activeMessageEditRef.current?.sourceSessionId === sessionId) {
        updateMessageEditSession((session) => ({
          ...session,
          sessionMemory: session.sessionMemory.filter(
            (entry) => entry.id !== memoryId,
          ),
          updatedAt,
        }));
      }
    },
    [state.updateSessionById, updateMessageEditSession],
  );
  const forgetManagedWorkspaceMemory = useCallback(
    async (
      workspaceRoot: string,
      memoryId: string,
    ): Promise<Awaited<ReturnType<typeof forgetWorkspaceMemoryEntry>>> => {
      const entries = await forgetWorkspaceMemoryEntry(workspaceRoot, memoryId);
      if (workspaceRoot === state.activeSession.workspace) {
        await runtime.refreshWorkspaceMemoryEntries();
      }
      return entries;
    },
    [runtime.refreshWorkspaceMemoryEntries, state.activeSession.workspace],
  );
  const handleUseGlobalMemoryChange = useCallback(
    (enabled: boolean): void => {
      if (activeMessageEditRef.current) {
        updateMessageEditSession((session) => ({
          ...session,
          useGlobalMemory: enabled,
          updatedAt: Date.now(),
        }));
        return;
      }

      settingsActions.setUseGlobalMemory(enabled);
    },
    [settingsActions, updateMessageEditSession],
  );
  const handleUseWorkspaceMemoryChange = useCallback(
    (enabled: boolean): void => {
      if (activeMessageEditRef.current) {
        updateMessageEditSession((session) => ({
          ...session,
          useWorkspaceMemory: enabled,
          updatedAt: Date.now(),
        }));
        return;
      }

      settingsActions.setUseWorkspaceMemory(enabled);
    },
    [settingsActions, updateMessageEditSession],
  );
  const handleUiControlEnabledChange = useCallback(
    (enabled: boolean): void => {
      if (activeMessageEditRef.current) {
        updateMessageEditSession((session) => ({
          ...session,
          uiControlEnabled: enabled,
          updatedAt: Date.now(),
        }));
        return;
      }

      settingsActions.setUiControlEnabled(enabled);
    },
    [settingsActions, updateMessageEditSession],
  );

  const handleFastModeChange = useCallback(
    (enabled: boolean): void => {
      const apply = (session: ChatSessionRecord): ChatSessionRecord => {
        const next: ChatSessionRecord = { ...session, updatedAt: Date.now() };
        if (enabled) next.fastMode = true;
        else delete next.fastMode;
        return next;
      };
      if (activeMessageEditRef.current) updateMessageEditSession(apply);
      else state.updateActiveSession(apply);
    },
    [state, updateMessageEditSession],
  );

  useEffect(() => {
    shellStateRef.current = state.shellState;
    activeSessionIdRef.current = state.activeSessionId;
  }, [state.activeSessionId, state.shellState]);

  const shouldActivateSubmittedSession = useCallback(
    (sessionId: string): boolean => {
      return activeSessionIdRef.current === sessionId;
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;

    void loadRunningTaskMessageAction()
      .then((action) => {
        if (!cancelled) {
          setRunningTaskMessageAction(action);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setRunningTaskMessageActionLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!runningTaskMessageActionLoaded) {
      return;
    }

    void saveRunningTaskMessageAction(runningTaskMessageAction);
  }, [runningTaskMessageAction, runningTaskMessageActionLoaded]);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;

    void subscribeToSettingsImport((event) => {
      if (!event.categories.includes("preferences.chat-voice")) {
        return;
      }
      void loadRunningTaskMessageAction()
        .then((action) => {
          if (!disposed) {
            setRunningTaskMessageAction(action);
          }
        })
        .catch((error: unknown) => {
          if (!disposed) {
            console.error("Failed to reload imported chat preferences", error);
          }
        });
    })
      .then((dispose) => {
        if (disposed) {
          dispose();
          return;
        }
        unsubscribe = dispose;
      })
      .catch((error: unknown) => {
        if (!disposed) {
          console.error(
            "Failed to subscribe to imported chat preferences",
            error,
          );
        }
      });

    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);

  const handleSpeechInputAction = (): void => {
    if (!speechInput.browserSupported) {
      return;
    }

    if (
      !speechInput.enabled &&
      !speechInput.recording &&
      !speechInput.transcribing
    ) {
      settingsActions.openSettings("voice");
      return;
    }

    speechInput.toggleRecording();
  };

  const applySessionMessageLimit = useCallback(
    (session: ChatSessionRecord): ChatSessionRecord => {
      if (!isQuickVoiceSession(session)) {
        return session;
      }

      return {
        ...session,
        messages: trimSessionTaskGroupsToVisibleMessageLimit(
          session.messages,
          clampQuickVoiceMessageLimit(
            runtime.userDesktopSettings.quickVoiceMaxMessages,
          ),
        ),
      };
    },
    [runtime.userDesktopSettings.quickVoiceMaxMessages],
  );

  const updateThinkingTrace = useCallback(
    (
      sessionId: string,
      taskId: string,
      updater: (
        trace: ReturnType<typeof createInitialThinkingTrace>,
      ) => ReturnType<typeof createInitialThinkingTrace>,
      persistence: "durable" | "transient" = "durable",
    ): void => {
      const updateSession =
        persistence === "transient"
          ? state.updateSessionByIdTransient
          : state.updateSessionById;

      updateSession(sessionId, (session) => {
        if (
          session.messages.some(
            (message) =>
              message.taskId === taskId &&
              message.role === "agent" &&
              message.source?.kind === "execution",
          )
        ) {
          return session;
        }
        let thinkingMessageIndex = -1;

        for (let index = session.messages.length - 1; index >= 0; index -= 1) {
          const message = session.messages[index];

          if (
            message.taskId === taskId &&
            message.role === "agent" &&
            message.source?.kind === "thinking"
          ) {
            thinkingMessageIndex = index;
            break;
          }
        }

        if (
          thinkingMessageIndex < 0 &&
          !hasUserMessageForTask(session, taskId)
        ) {
          return session;
        }

        const existingThinkingMessage =
          thinkingMessageIndex >= 0
            ? session.messages[thinkingMessageIndex]
            : undefined;
        const baseTrace =
          existingThinkingMessage?.source?.kind === "thinking"
            ? existingThinkingMessage.source.thinking
            : createInitialThinkingTrace(
                getEffectiveSessionMode(
                  session.mode,
                  runtimeSnapshotRef.current,
                ),
              );
        const nextTrace = updater(baseTrace);

        if (thinkingMessageIndex >= 0) {
          if (nextTrace === baseTrace) {
            return session;
          }

          const nextMessages = [...session.messages];
          const thinkingMessage = nextMessages[thinkingMessageIndex];

          if (!thinkingMessage || thinkingMessage.source?.kind !== "thinking") {
            return session;
          }

          nextMessages[thinkingMessageIndex] = {
            ...thinkingMessage,
            source: {
              kind: "thinking",
              thinking: nextTrace,
            },
          };

          return applySessionMessageLimit({
            ...session,
            updatedAt: Date.now(),
            messages: nextMessages,
          });
        }

        return applySessionMessageLimit({
          ...session,
          updatedAt: Date.now(),
          messages: [
            ...session.messages,
            {
              id: `${taskId}-thinking`,
              taskId,
              role: "agent",
              content: "",
              createdAt: Date.now(),
              source: {
                kind: "thinking",
                thinking: nextTrace,
              },
            },
          ],
        });
      });
    },
    [
      applySessionMessageLimit,
      state.updateSessionById,
      state.updateSessionByIdTransient,
    ],
  );

  const updateTransientThinkingTrace = useCallback(
    (
      sessionId: string,
      taskId: string,
      updater: (
        trace: ReturnType<typeof createInitialThinkingTrace>,
      ) => ReturnType<typeof createInitialThinkingTrace>,
    ): void => {
      updateThinkingTrace(sessionId, taskId, updater, "transient");
    },
    [updateThinkingTrace],
  );

  const applyCompletedDesktopTaskResult = useCallback(
    (result: RecentDesktopTaskResult): boolean => {
      const taskId = result.id.trim();

      if (!taskId || result.kind !== "chat-run") {
        return false;
      }

      let didApplyResult = false;

      state.applyShellState((prev) => {
        const next = reconcileRecoveredTaskResults(prev, [result]);
        didApplyResult = next !== prev;
        return didApplyResult
          ? { ...next, sessions: next.sessions.map(applySessionMessageLimit) }
          : prev;
      });

      if (didApplyResult) {
        activeDesktopTasksRef.current.delete(taskId);
        unsettledDesktopTasksRef.current.delete(taskId);
        ignoredDesktopTaskIdsRef.current.delete(taskId);
        inactiveDesktopTaskObservationsRef.current.delete(taskId);
        inactiveDesktopTaskRecoveryRoutesRef.current.delete(taskId);
      }

      return didApplyResult;
    },
    [applySessionMessageLimit, state.applyShellState],
  );

  useEffect(() => {
    if (!backgroundMaintenanceEnabled || !state.hasHydrated) {
      return;
    }

    let disposed = false;
    let reconcileInFlight = false;

    const cancelOrphanedChatOperations = async (): Promise<void> => {
      if (disposed || reconcileInFlight) {
        return;
      }

      reconcileInFlight = true;

      try {
        const activeTasks = await loadActiveDesktopTasks();

        if (disposed || activeTasks === null) {
          return;
        }

        const activeTaskIds = new Set(activeTasks.map((task) => task.id));
        for (const taskId of orphanedChatOperationCancellationIdsRef.current) {
          if (!activeTaskIds.has(taskId)) {
            orphanedChatOperationCancellationIdsRef.current.delete(taskId);
          }
        }

        const sessionIds = new Set(
          shellStateRef.current.sessions.map((session) => session.id),
        );
        const orphanedTaskIds = getOrphanedChatOperationIds(
          activeTasks,
          sessionIds,
        ).filter(
          (taskId) =>
            !orphanedChatOperationCancellationIdsRef.current.has(taskId),
        );

        await Promise.all(
          orphanedTaskIds.map(async (taskId) => {
            orphanedChatOperationCancellationIdsRef.current.add(taskId);
            try {
              await cancelDesktopTask(taskId);
            } catch (error) {
              orphanedChatOperationCancellationIdsRef.current.delete(taskId);
              console.error(
                "Failed to cancel chat work owned by a deleted session",
                error,
              );
            }
          }),
        );
      } finally {
        reconcileInFlight = false;
      }
    };

    void cancelOrphanedChatOperations();
    const intervalId = window.setInterval(() => {
      void cancelOrphanedChatOperations();
    }, ACTIVE_DESKTOP_TASK_RECONCILE_INTERVAL_MS);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
    };
  }, [
    backgroundMaintenanceEnabled,
    sessionOwnershipSignature,
    state.hasHydrated,
  ]);

  useEffect(() => {
    if (!state.hasHydrated) {
      return;
    }

    const hydrationSignature = activeChatOperationIdsSignature;

    if (
      !hydrationSignature ||
      activeTaskRouteHydrationSignatureRef.current === hydrationSignature
    ) {
      return;
    }

    let cancelled = false;

    void loadActiveDesktopTasks().then((activeTasks) => {
      if (cancelled || !activeTasks) {
        return;
      }

      activeTaskRouteHydrationSignatureRef.current = hydrationSignature;
      const sessionIds = new Set(
        state.shellState.sessions.map((session) => session.id),
      );
      const persistedOperationIds = new Set(activeChatOperationIds);

      for (const task of activeTasks) {
        const taskId = task.id.trim();
        const sessionId = task.sessionId?.trim();

        if (
          !taskId ||
          !sessionId ||
          !sessionIds.has(sessionId) ||
          !persistedOperationIds.has(taskId)
        ) {
          continue;
        }

        activeDesktopTasksRef.current.set(taskId, sessionId);
        if (
          (task.kind === "prompt-enhancement" ||
            task.kind === "task-interview") &&
          !desktopTaskProgressRoutesRef.current.has(taskId)
        ) {
          desktopTaskProgressRoutesRef.current.set(taskId, {});
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    activeChatOperationIds,
    activeChatOperationIdsSignature,
    state.hasHydrated,
    state.shellState.sessions,
  ]);

  useEffect(() => {
    if (!state.hasHydrated || !transientChatOperationIdsSignature) {
      return;
    }

    let disposed = false;
    let reconcileInFlight = false;

    const reconcileTransientChatOperations = async (): Promise<void> => {
      if (disposed || reconcileInFlight) {
        return;
      }

      reconcileInFlight = true;

      try {
        const activeTasks = await loadActiveDesktopTasks();

        if (disposed || activeTasks === null) {
          return;
        }

        const activeTaskById = new Map(
          activeTasks.map((task) => [task.id.trim(), task] as const),
        );
        const transientOperationById = new Map<
          string,
          {
            taskId: string;
            sessionId: string;
            owner: "prompt-enhancement" | "task-interview";
            ownerLaunchId: string;
            ownerWindowId: string;
            ownerInstanceId: string;
            placement?: NonNullable<
              ChatSessionMessage["lifecycle"]
            >["placement"];
            prompt?: string;
            contextAttachments: ChatSessionContextAttachment[];
            retryReadyAt?: number;
          }
        >();
        for (const session of shellStateRef.current.sessions) {
          for (const message of session.messages) {
            if (!isTransientChatOperationMessage(message)) {
              continue;
            }

            const lifecycle = message.lifecycle;
            if (!lifecycle) {
              continue;
            }

            const taskId = getMessageTaskId(message);
            const existing = transientOperationById.get(taskId);
            transientOperationById.set(taskId, {
              taskId,
              sessionId: session.id,
              owner: lifecycle.owner,
              ownerLaunchId: lifecycle.ownerLaunchId,
              ownerWindowId: lifecycle.ownerWindowId,
              ownerInstanceId: lifecycle.ownerInstanceId,
              ...(message.promptEnhancementAttempt?.status === "waiting"
                ? { retryReadyAt: message.promptEnhancementAttempt.readyAt }
                : {}),
              ...(lifecycle.placement
                ? { placement: lifecycle.placement }
                : {}),
              ...(message.role === "user" && message.content.trim()
                ? { prompt: message.content.trim() }
                : existing?.prompt
                  ? { prompt: existing.prompt }
                  : {}),
              contextAttachments:
                message.role === "user"
                  ? (message.contextAttachments ?? []).map((attachment) => ({
                      ...attachment,
                    }))
                  : (existing?.contextAttachments ?? []),
            });
          }
        }
        const transientOperations = [...transientOperationById.values()];
        const inactiveTaskIds: string[] = [];
        const missingTaskIds: string[] = [];
        const now = Date.now();
        const currentLaunchId =
          shellStateRef.current.lastRecoveredLaunchId ?? "pending-launch";
        const currentOperationOwner = {
          launchId: currentLaunchId,
          windowId: chatOperationWindowId,
          instanceId: chatOperationInstanceId,
        };

        for (const operation of transientOperations) {
          const activeTask = activeTaskById.get(operation.taskId);
          const recoveryAction = getChatOperationRecoveryAction(
            {
              launchId: operation.ownerLaunchId,
              windowId: operation.ownerWindowId,
              instanceId: operation.ownerInstanceId,
            },
            currentOperationOwner,
            Boolean(activeTask),
          );

          if (activeTask) {
            const expectedKind = operation.owner;
            if (
              activeTask.sessionId !== operation.sessionId ||
              activeTask.kind !== expectedKind
            ) {
              void cancelDesktopTask(operation.taskId).catch((error) => {
                console.error(
                  "Failed to cancel incorrectly owned chat operation",
                  error,
                );
              });
              continue;
            }

            if (recoveryAction === "cancel") {
              if (!recoveredTransientTaskIdsRef.current.has(operation.taskId)) {
                void cancelDesktopTask(operation.taskId).catch((error) => {
                  console.error(
                    "Failed to cancel an orphaned chat operation",
                    error,
                  );
                });
              }
              recoveredTransientTaskIdsRef.current.add(operation.taskId);
            }

            activeDesktopTasksRef.current.set(
              operation.taskId,
              operation.sessionId,
            );
            if (!desktopTaskProgressRoutesRef.current.has(operation.taskId)) {
              desktopTaskProgressRoutesRef.current.set(operation.taskId, {});
            }
            transientTaskMissingObservationsRef.current.delete(
              operation.taskId,
            );
            continue;
          }

          if (recoveredTransientTaskIdsRef.current.has(operation.taskId)) {
            inactiveTaskIds.push(operation.taskId);
            continue;
          }

          if (
            recoveryAction === "retain" &&
            activeDesktopTasksRef.current.has(operation.taskId)
          ) {
            continue;
          }

          if (recoveryAction === "reconcile") {
            missingTaskIds.push(operation.taskId);
            inactiveTaskIds.push(operation.taskId);
            continue;
          }

          if (
            operation.retryReadyAt !== undefined &&
            now < operation.retryReadyAt + ACTIVE_DESKTOP_TASK_MISSING_GRACE_MS
          ) {
            transientTaskMissingObservationsRef.current.delete(
              operation.taskId,
            );
            continue;
          }

          const previousObservation =
            transientTaskMissingObservationsRef.current.get(operation.taskId);
          missingTaskIds.push(operation.taskId);
          const observation = previousObservation
            ? {
                firstMissingAt: previousObservation.firstMissingAt,
                missCount: previousObservation.missCount + 1,
              }
            : { firstMissingAt: now, missCount: 1 };
          transientTaskMissingObservationsRef.current.set(
            operation.taskId,
            observation,
          );

          if (
            observation.missCount >=
              ACTIVE_DESKTOP_TASK_MISSING_CONFIRMATION_COUNT &&
            now - observation.firstMissingAt >=
              ACTIVE_DESKTOP_TASK_MISSING_GRACE_MS
          ) {
            inactiveTaskIds.push(operation.taskId);
          }
        }

        const completedResults = await loadRecentDesktopTaskResults([
          ...new Set([...inactiveTaskIds, ...missingTaskIds]),
        ]);

        if (disposed) {
          return;
        }

        for (const result of completedResults ?? []) {
          if (!inactiveTaskIds.includes(result.id)) {
            inactiveTaskIds.push(result.id);
          }
        }

        if (inactiveTaskIds.length === 0) {
          return;
        }

        const inactiveTaskIdSet = new Set(inactiveTaskIds);
        for (const taskId of inactiveTaskIds) {
          activeDesktopTasksRef.current.delete(taskId);
          desktopTaskProgressRoutesRef.current.delete(taskId);
          recoveredTransientTaskIdsRef.current.delete(taskId);
          transientTaskMissingObservationsRef.current.delete(taskId);
        }
        state.applyShellState((prev) => {
          let changed = false;
          const sessions = prev.sessions.map((session) => {
            const recoveredPrompt = transientOperations.find(
              (operation) =>
                operation.sessionId === session.id &&
                inactiveTaskIdSet.has(operation.taskId) &&
                operation.placement === "message" &&
                operation.prompt,
            );
            const messages = session.messages.filter((message) => {
              const remove =
                isTransientChatOperationMessage(message) &&
                inactiveTaskIdSet.has(getMessageTaskId(message));
              changed ||= remove;
              return !remove;
            });
            const shouldRestorePrompt = Boolean(
              recoveredPrompt?.prompt && !session.draft.trim(),
            );

            return messages.length === session.messages.length &&
              !shouldRestorePrompt
              ? session
              : applySessionMessageLimit({
                  ...session,
                  messages,
                  ...(shouldRestorePrompt && recoveredPrompt?.prompt
                    ? {
                        draft: recoveredPrompt.prompt,
                        draftContextAttachments: mergeContextAttachments(
                          session.draftContextAttachments,
                          recoveredPrompt.contextAttachments,
                        ),
                        draftUpdatedAt: Date.now(),
                        draftAttachmentsUpdatedAt: Date.now(),
                      }
                    : {}),
                  updatedAt: Date.now(),
                });
          });

          return changed ? { ...prev, sessions } : prev;
        });

        try {
          await state.flushPersistence();
          if (completedResults) {
            await acknowledgeRecentDesktopTaskResults(
              completedResults.map((result) => result.id),
            );
          }
        } catch (error) {
          console.error(
            "Failed to persist reconciled chat helper operations",
            error,
          );
        }
      } finally {
        reconcileInFlight = false;
      }
    };

    void reconcileTransientChatOperations();
    const intervalId = window.setInterval(() => {
      void reconcileTransientChatOperations();
    }, ACTIVE_DESKTOP_TASK_RECONCILE_INTERVAL_MS);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
    };
  }, [
    applySessionMessageLimit,
    chatOperationInstanceId,
    chatOperationWindowId,
    state.applyShellState,
    state.flushPersistence,
    state.hasHydrated,
    transientChatOperationIdsSignature,
  ]);

  useEffect(() => {
    if (!state.hasHydrated || !runningTaskIdsSignature) {
      return;
    }

    let disposed = false;
    let reconcileInFlight = false;

    const reconcileInactiveRunningTasks = async (): Promise<void> => {
      if (reconcileInFlight) {
        return;
      }

      reconcileInFlight = true;

      try {
        const activeTaskIds = await loadActiveDesktopTaskIds();

        if (disposed || activeTaskIds === null) {
          return;
        }

        const activeTaskIdSet = new Set(
          activeTaskIds
            .map((taskId) => taskId.trim())
            .filter((taskId) => taskId.length > 0),
        );
        const runningTaskIds = shellStateRef.current.sessions
          .map((session) => getLatestRunningTaskId(session))
          .filter((taskId): taskId is string => taskId !== null);
        const currentInactiveRunningTaskIds = runningTaskIds.filter(
          (taskId) => !activeTaskIdSet.has(taskId),
        );

        for (const taskId of runningTaskIds) {
          if (activeTaskIdSet.has(taskId)) {
            inactiveDesktopTaskObservationsRef.current.delete(taskId);
            inactiveDesktopTaskRecoveryRoutesRef.current.delete(taskId);
          }
        }

        if (currentInactiveRunningTaskIds.length === 0) {
          return;
        }

        const completedResults = await loadRecentDesktopTaskResults(
          currentInactiveRunningTaskIds,
        );

        if (disposed || completedResults === null) {
          return;
        }

        const completedResultTaskIds = new Set<string>();

        if (completedResults) {
          for (const result of completedResults) {
            if (applyCompletedDesktopTaskResult(result)) {
              completedResultTaskIds.add(result.id.trim());
            }
          }
        }

        if (completedResultTaskIds.size > 0) {
          try {
            await state.flushPersistence();
            await acknowledgeRecentDesktopTaskResults([
              ...completedResultTaskIds,
            ]);
          } catch (error) {
            console.error(
              "Failed to acknowledge recovered desktop task results",
              error,
            );
          }
        }

        const now = Date.now();
        const confirmedInactiveTaskIds: string[] = [];

        for (const taskId of currentInactiveRunningTaskIds) {
          if (
            activeTaskIdSet.has(taskId) ||
            completedResultTaskIds.has(taskId)
          ) {
            continue;
          }

          const currentSession = shellStateRef.current.sessions.find(
            (session) => getLatestRunningTaskId(session) === taskId,
          );

          if (!currentSession) {
            inactiveDesktopTaskObservationsRef.current.delete(taskId);
            continue;
          }

          const previousObservation =
            inactiveDesktopTaskObservationsRef.current.get(taskId);
          const observation: InactiveDesktopTaskObservation =
            previousObservation
              ? {
                  firstMissingAt: previousObservation.firstMissingAt,
                  missCount: previousObservation.missCount + 1,
                }
              : {
                  firstMissingAt: now,
                  missCount: 1,
                };

          inactiveDesktopTaskObservationsRef.current.set(taskId, observation);

          if (
            observation.missCount >=
              ACTIVE_DESKTOP_TASK_MISSING_CONFIRMATION_COUNT &&
            now - observation.firstMissingAt >=
              ACTIVE_DESKTOP_TASK_MISSING_GRACE_MS
          ) {
            confirmedInactiveTaskIds.push(taskId);
          }
        }

        if (confirmedInactiveTaskIds.length === 0) {
          return;
        }

        const confirmedInactiveTaskIdSet = new Set(confirmedInactiveTaskIds);

        state.applyShellState((prev) => {
          const inactiveRunningTaskIds = prev.sessions
            .map((session) => getLatestRunningTaskId(session))
            .filter((taskId): taskId is string => {
              return (
                taskId !== null &&
                !activeTaskIdSet.has(taskId) &&
                confirmedInactiveTaskIdSet.has(taskId)
              );
            });

          if (inactiveRunningTaskIds.length === 0) {
            return prev;
          }

          const nextState = recoverInactiveRunningTasks(
            prev,
            activeTaskIdSet,
            Date.now(),
          );

          if (nextState === prev) {
            return prev;
          }

          for (const taskId of inactiveRunningTaskIds) {
            const session = prev.sessions.find(
              (entry) => getLatestRunningTaskId(entry) === taskId,
            );

            activeDesktopTasksRef.current.delete(taskId);
            inactiveDesktopTaskObservationsRef.current.delete(taskId);
            unsettledDesktopTasksRef.current.delete(taskId);

            if (session) {
              inactiveDesktopTaskRecoveryRoutesRef.current.set(taskId, {
                sessionId: session.id,
                expiresAt:
                  Date.now() + INACTIVE_DESKTOP_TASK_RECOVERY_ROUTE_TTL_MS,
              });
            }
          }

          return nextState;
        });
      } finally {
        reconcileInFlight = false;
      }
    };

    void reconcileInactiveRunningTasks();
    const intervalId = window.setInterval(() => {
      void reconcileInactiveRunningTasks();
    }, ACTIVE_DESKTOP_TASK_RECONCILE_INTERVAL_MS);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
    };
  }, [
    applyCompletedDesktopTaskResult,
    runningTaskIdsSignature,
    state.applyShellState,
    state.hasHydrated,
  ]);

  const handleUnhandledDesktopTaskProgress = useCallback(
    (
      sessionId: string,
      taskId: string,
      progress: TaskExecutionProgress,
    ): void => {
      const assistantText = progress.assistantText?.trim();

      if (assistantText) {
        recoveredTaskAssistantTextRef.current.set(taskId, assistantText);
      }

      const execution = createExecutionFromTerminalProgress(
        progress,
        recoveredTaskAssistantTextRef.current.get(taskId) ?? "",
      );

      if (!execution) {
        return;
      }

      recoveredTaskAssistantTextRef.current.delete(taskId);

      state.updateSessionById(sessionId, (session) => {
        const hasExecutionMessage = session.messages.some(
          (message) =>
            message.taskId === taskId &&
            message.role === "agent" &&
            message.source?.kind === "execution",
        );

        if (hasExecutionMessage) {
          return session;
        }

        if (!hasUserMessageForTask(session, taskId)) {
          return session;
        }

        const timestamp = Date.now();
        const messagesWithoutRecoveredCrash = session.messages.filter(
          (message) =>
            getMessageTaskId(message) !== taskId ||
            !isRecoveredTaskCrashMessage(message),
        );

        return applySessionMessageLimit({
          ...session,
          updatedAt: timestamp,
          messages: [
            ...messagesWithoutRecoveredCrash,
            {
              id: `${taskId}-execution`,
              taskId,
              role: "agent",
              content: createExecutionMessageContent(execution),
              createdAt: timestamp,
              source: {
                kind: "execution",
                execution,
              },
              outcome: createTaskOutcomeFromExecution(execution),
            },
          ],
        });
      });

      activeDesktopTasksRef.current.delete(taskId);
      inactiveDesktopTaskObservationsRef.current.delete(taskId);
      inactiveDesktopTaskRecoveryRoutesRef.current.delete(taskId);
    },
    [applySessionMessageLimit, state.updateSessionById],
  );

  const resolveSessionIdForDesktopTask = useCallback(
    (taskId: string): string | null => {
      const inactiveRoute =
        inactiveDesktopTaskRecoveryRoutesRef.current.get(taskId);

      if (inactiveRoute) {
        if (inactiveRoute.expiresAt > Date.now()) {
          return inactiveRoute.sessionId;
        }

        inactiveDesktopTaskRecoveryRoutesRef.current.delete(taskId);
      }

      for (const session of state.shellState.sessions) {
        if (getLatestRunningTaskId(session) === taskId) {
          return session.id;
        }
      }

      return null;
    },
    [state.shellState.sessions],
  );

  useDesktopTaskProgress({
    enabled: options.enableTaskProgress,
    activeDesktopTasksRef,
    ignoredDesktopTaskIdsRef,
    onUnhandledProgress: handleUnhandledDesktopTaskProgress,
    progressRoutesRef: desktopTaskProgressRoutesRef,
    resolveSessionIdForTask: resolveSessionIdForDesktopTask,
    updateThinkingTrace: updateTransientThinkingTrace,
  });

  useEffect(() => {
    if (
      !backgroundMaintenanceEnabled ||
      !state.hasHydrated ||
      !runtime.userDesktopSettingsLoaded
    ) {
      return;
    }

    const applyRetentionPolicy = (): void => {
      const currentShellState = shellStateRef.current;
      const nextShellState = applySessionRetentionPolicy(currentShellState, {
        inactiveSessionArchiveDays:
          runtime.userDesktopSettings.inactiveSessionArchiveDays,
        archivedSessionRetentionDays:
          runtime.userDesktopSettings.archivedSessionRetentionDays,
      });

      if (nextShellState !== currentShellState) {
        state.applyShellState(nextShellState);
      }
    };

    applyRetentionPolicy();

    const intervalId = window.setInterval(
      applyRetentionPolicy,
      60 * 60 * 1_000,
    );

    return () => {
      window.clearInterval(intervalId);
    };
  }, [
    backgroundMaintenanceEnabled,
    runtime.userDesktopSettings.inactiveSessionArchiveDays,
    runtime.userDesktopSettings.archivedSessionRetentionDays,
    runtime.userDesktopSettingsLoaded,
    state.applyShellState,
    state.hasHydrated,
  ]);

  const handleRenameCommit = (): void => {
    const trimmed = state.renameValue.trim();

    state.updateActiveSession((session) => {
      const sessionWithoutManualTitle = { ...session };

      delete sessionWithoutManualTitle.manualTitle;

      return trimmed.length > 0
        ? {
            ...sessionWithoutManualTitle,
            manualTitle: trimmed,
            updatedAt: Date.now(),
          }
        : {
            ...sessionWithoutManualTitle,
            updatedAt: Date.now(),
          };
    });

    state.setIsRenamingSession(false);
  };

  const handleRenameCancel = (): void => {
    state.setRenameValue(currentSessionTitle);
    state.setIsRenamingSession(false);
  };

  const applyWorkspaceSelection = useCallback(
    (workspace: string | null, overrideLock = false): void => {
      const normalizedWorkspace = workspace?.trim() || null;
      const targetSessionId =
        activeMessageEditRef.current?.sourceSessionId ??
        activeSessionIdRef.current;
      const persistedSession = state.getSessionById(targetSessionId);
      const targetSession =
        activeMessageEditRef.current?.session ?? persistedSession;

      if (!targetSession || !persistedSession) {
        window.alert("Session not found. Select a session and try again.");
        return;
      }

      if (
        targetSession.workspace === normalizedWorkspace ||
        (targetSession.workspace &&
          normalizedWorkspace &&
          createWorkspaceRootKey(targetSession.workspace) ===
            createWorkspaceRootKey(normalizedWorkspace))
      ) {
        return;
      }

      if (
        !canChangeSessionWorkspace(
          targetSession,
          true,
          shellStateRef.current.queuedSessionMessages,
        ) ||
        !canChangeSessionWorkspace(
          persistedSession,
          true,
          shellStateRef.current.queuedSessionMessages,
        ) ||
        promptEnhancementPendingTasks.some(
          (pending) => pending.sessionId === targetSessionId,
        ) ||
        [...activeDesktopTasksRef.current.values()].includes(targetSessionId) ||
        [...unsettledDesktopTasksRef.current.values()].includes(targetSessionId)
      ) {
        window.alert(
          "Wait for pending tasks to finish or remove queued messages before changing workspaces.",
        );
        return;
      }

      if (isSessionWorkspaceLocked(targetSession)) {
        if (!overrideLock) {
          window.alert(
            "Use the workspace picker to change this session's workspace.",
          );
          return;
        }

        if (
          !window.confirm(
            "Change this session's workspace? Earlier messages remain, but future tasks will use the new workspace.",
          )
        ) {
          return;
        }
      }

      if (activeMessageEditRef.current) {
        updateMessageEditSession((session) =>
          session.id === targetSessionId &&
          canChangeSessionWorkspace(
            session,
            overrideLock,
            shellStateRef.current.queuedSessionMessages,
          )
            ? {
                ...session,
                workspace: normalizedWorkspace,
                updatedAt: Date.now(),
              }
            : session,
        );
        return;
      }

      state.applyShellState((prev) => {
        const targetSession = prev.sessions.find(
          (session) => session.id === targetSessionId,
        );

        if (
          activeSessionIdRef.current !== targetSessionId ||
          !targetSession ||
          !canChangeSessionWorkspace(
            targetSession,
            overrideLock,
            prev.queuedSessionMessages,
          )
        ) {
          return prev;
        }

        return {
          ...prev,
          recentWorkspaces: normalizedWorkspace
            ? rememberRecentWorkspace(
                prev.recentWorkspaces,
                normalizedWorkspace,
              )
            : prev.recentWorkspaces,
          sessions: prev.sessions.map((session) =>
            session.id === targetSessionId
              ? {
                  ...session,
                  workspace: normalizedWorkspace,
                  updatedAt: Date.now(),
                }
              : session,
          ),
        };
      });
    },
    [
      promptEnhancementPendingTasks,
      state.applyShellState,
      state.getSessionById,
      updateMessageEditSession,
    ],
  );

  const applyRemoteWorkspaceSelection = useCallback(
    (sessionId: string, workspace: string | null): void => {
      const normalizedWorkspace = workspace?.trim() || null;
      state.applyShellState((previous) => {
        const session = previous.sessions.find(
          (entry) => entry.id === sessionId,
        );
        if (!session || isSessionWorkspaceLocked(session)) {
          return previous;
        }
        return {
          ...previous,
          recentWorkspaces: normalizedWorkspace
            ? rememberRecentWorkspace(
                previous.recentWorkspaces,
                normalizedWorkspace,
              )
            : previous.recentWorkspaces,
          sessions: previous.sessions.map((entry) =>
            entry.id === sessionId
              ? {
                  ...entry,
                  workspace: normalizedWorkspace,
                  updatedAt: Date.now(),
                }
              : entry,
          ),
        };
      });
    },
    [state.applyShellState],
  );

  const removeWorkspaceFromHistory = useCallback(
    async (workspace: string): Promise<void> => {
      try {
        const { disposeWorkspaceTerminals } =
          await import("../../workspace-management/workspace-terminal-store");
        await disposeWorkspaceTerminals(workspace);
      } catch (error) {
        throw new Error(
          "The workspace could not be removed because its terminals could not be stopped. Try again.",
          { cause: error },
        );
      }
      state.applyShellState((prev) => ({
        ...prev,
        recentWorkspaces: removeRecentWorkspace(
          prev.recentWorkspaces,
          workspace,
        ),
      }));
    },
    [state.applyShellState],
  );

  const addWorkspaceToHistory = useCallback(
    (workspace: string): void => {
      state.applyShellState((prev) => ({
        ...prev,
        recentWorkspaces: rememberRecentWorkspace(
          prev.recentWorkspaces,
          workspace,
        ),
      }));
    },
    [state.applyShellState],
  );

  const relinkWorkspaceInHistory = useCallback(
    async (currentWorkspace: string, nextWorkspace: string): Promise<void> => {
      try {
        const { disposeWorkspaceTerminals } =
          await import("../../workspace-management/workspace-terminal-store");
        await disposeWorkspaceTerminals(currentWorkspace);
      } catch (error) {
        throw new Error(
          "The workspace could not be relinked because its terminals could not be stopped. Try again.",
          { cause: error },
        );
      }
      state.applyShellState((prev) => ({
        ...prev,
        recentWorkspaces: rememberRecentWorkspace(
          removeRecentWorkspace(prev.recentWorkspaces, currentWorkspace),
          nextWorkspace,
        ),
      }));
    },
    [state.applyShellState],
  );

  const handleSelectFolder = async (overrideLock = false): Promise<void> => {
    const sessionId = activeSessionIdRef.current;
    const editingMessageId = activeMessageEditRef.current?.messageId;

    if (!isDesktop) {
      applyWorkspaceSelection("/mock/workspace/path", overrideLock);
      return;
    }

    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Workspace Folder",
      });

      if (selected && typeof selected === "string") {
        if (
          activeSessionIdRef.current !== sessionId ||
          activeMessageEditRef.current?.messageId !== editingMessageId
        ) {
          window.alert(
            "The active session changed. Choose the workspace again.",
          );
          return;
        }

        applyWorkspaceSelection(selected, overrideLock);
      }
    } catch (error) {
      console.error("Failed to select folder", error);
      window.alert("Could not open the workspace folder picker. Try again.");
    }
  };

  const handleSessionModelSelection = (
    provider: RuntimeProvider,
    model: string,
  ): void => {
    if (activeMessageEditRef.current) {
      updateMessageEditSession((session) => {
        const nextSession: ChatSessionRecord = {
          ...session,
          provider,
          model,
          goalMode: resolveGoalMode(provider, session.goalMode),
          parallelAgentMode: resolveParallelAgentMode(
            provider,
            model,
            session.parallelAgentMode,
          ),
          updatedAt: Date.now(),
        };
        const nextReasoning = normalizeSessionReasoningOverride(
          session.reasoning,
          provider,
          model,
        );

        if (nextReasoning) {
          nextSession.reasoning = nextReasoning;
        } else {
          delete nextSession.reasoning;
        }

        return nextSession;
      });
      return;
    }

    state.applyShellState((prev) => {
      const nextState: ShellPersistedState = {
        ...prev,
        lastSelectedProvider: provider,
        lastSelectedModelByProvider: {
          ...prev.lastSelectedModelByProvider,
          [provider]: model,
        },
        sessions: prev.sessions.map((session) => {
          if (session.id !== state.activeSessionId) {
            return session;
          }

          const nextSession: ChatSessionRecord = {
            ...session,
            provider,
            model,
            parallelAgentMode: resolveParallelAgentMode(
              provider,
              model,
              session.parallelAgentMode,
            ),
            updatedAt: Date.now(),
          };
          const nextReasoning = normalizeSessionReasoningOverride(
            session.reasoning,
            provider,
            model,
          );

          if (nextReasoning) {
            nextSession.reasoning = nextReasoning;
          } else {
            delete nextSession.reasoning;
          }

          return nextSession;
        }),
      };
      const nextLastSelectedReasoning = normalizeSessionReasoningOverride(
        prev.lastSelectedReasoning,
        provider,
        model,
      );
      nextState.lastSelectedParallelAgentMode = resolveParallelAgentMode(
        provider,
        model,
        prev.lastSelectedParallelAgentMode,
      );

      if (nextLastSelectedReasoning) {
        nextState.lastSelectedReasoning = nextLastSelectedReasoning;
      } else {
        delete nextState.lastSelectedReasoning;
      }

      return nextState;
    });
  };

  const handleSessionModeSelection = (mode: RunMode | null): void => {
    if (activeMessageEditRef.current) {
      updateMessageEditSession((session) => {
        const nextSession: ChatSessionRecord = {
          ...session,
          updatedAt: Date.now(),
        };

        if (mode) {
          nextSession.mode = mode;
        } else {
          delete nextSession.mode;
        }

        return nextSession;
      });
      return;
    }

    state.applyShellState((prev) => {
      const nextUpdatedAt = Date.now();
      const nextSessions = prev.sessions.map((session) => {
        if (session.id !== state.activeSessionId) {
          return session;
        }

        if (mode) {
          return {
            ...session,
            mode,
            updatedAt: nextUpdatedAt,
          };
        }

        return {
          ...removeSessionModeOverride(session),
          updatedAt: nextUpdatedAt,
        };
      });
      const nextState: ShellPersistedState = {
        ...prev,
        sessions: nextSessions,
      };

      if (mode) {
        nextState.lastSelectedMode = mode;
      } else {
        delete nextState.lastSelectedMode;
      }

      return nextState;
    });
  };

  const handleGoalModeSelection = (mode: GoalMode): void => {
    state.applyShellState((previous) => ({
      ...previous,
      lastSelectedGoalMode: mode,
      sessions: previous.sessions.map((session) =>
        session.id === state.activeSessionId
          ? {
              ...session,
              goalMode: resolveGoalMode(session.provider, mode),
              updatedAt: Date.now(),
            }
          : session,
      ),
    }));
  };

  const handleParallelAgentModeSelection = (mode: ParallelAgentMode): void => {
    if (activeMessageEditRef.current) {
      updateMessageEditSession((session) => ({
        ...session,
        parallelAgentMode: resolveParallelAgentMode(
          session.provider,
          session.model,
          mode,
        ),
        updatedAt: Date.now(),
      }));
      return;
    }
    state.applyShellState((previous) => {
      const selectedSession = previous.sessions.find(
        (session) => session.id === state.activeSessionId,
      );
      if (!selectedSession) return previous;
      const selectedMode = resolveParallelAgentMode(
        selectedSession.provider,
        selectedSession.model,
        mode,
      );
      return {
        ...previous,
        lastSelectedParallelAgentMode: selectedMode,
        sessions: previous.sessions.map((session) =>
          session.id === state.activeSessionId
            ? {
                ...session,
                parallelAgentMode: selectedMode,
                updatedAt: Date.now(),
              }
            : session,
        ),
      };
    });
  };

  const handleSessionReasoningSelection = (
    reasoning: ReasoningMode | null,
  ): void => {
    const currentEdit = activeMessageEditRef.current;

    if (currentEdit) {
      updateMessageEditSession((session) => {
        const normalizedReasoning = normalizeSessionReasoningOverride(
          reasoning,
          session.provider,
          session.model,
        );
        const nextSession: ChatSessionRecord = {
          ...session,
          updatedAt: Date.now(),
        };

        if (normalizedReasoning) {
          nextSession.reasoning = normalizedReasoning;
        } else {
          delete nextSession.reasoning;
        }

        return nextSession;
      });
      return;
    }

    state.applyShellState((prev) => {
      const nextUpdatedAt = Date.now();
      const normalizedReasoning = normalizeSessionReasoningOverride(
        reasoning,
        state.activeSession.provider,
        state.activeSession.model,
      );
      const nextSessions = prev.sessions.map((session) => {
        if (session.id !== state.activeSessionId) {
          return session;
        }

        const nextSession: ChatSessionRecord = {
          ...session,
          updatedAt: nextUpdatedAt,
        };

        if (normalizedReasoning) {
          nextSession.reasoning = normalizedReasoning;
        } else {
          delete nextSession.reasoning;
        }

        return nextSession;
      });
      const nextState: ShellPersistedState = {
        ...prev,
        sessions: nextSessions,
      };

      if (normalizedReasoning) {
        nextState.lastSelectedReasoning = normalizedReasoning;
      } else {
        delete nextState.lastSelectedReasoning;
      }

      return nextState;
    });
  };

  const showFilePreview = (
    target: FilePreviewTarget,
    external?: boolean,
  ): void => {
    setAttachmentImagePreview(null);
    showPreview(target, external);
  };

  const handleOpenLocalFile = (
    path: string,
    line?: number,
    external?: boolean,
  ): void => {
    showFilePreview({ kind: "local", path, line }, external);
  };

  const handleOpenWorkspaceFile = (
    relativePath: string,
    line?: number,
    workspaceRoot = state.activeSession.workspace,
    external?: boolean,
  ): void => {
    showFilePreview(
      { kind: "workspace", workspaceRoot, relativePath, line },
      external,
    );
  };

  const handleOpenQuickTaskWorkspaceFile = (
    relativePath: string,
    line?: number,
    workspaceRoot = quickTaskSession?.workspace ??
      state.activeSession.workspace,
    external?: boolean,
  ): void => {
    showFilePreview(
      { kind: "workspace", workspaceRoot, relativePath, line },
      external,
    );
  };

  const handleOpenAttachment = (
    attachment: ChatSessionContextAttachment,
    workspaceRoot = state.activeSession.workspace,
  ): void => {
    if (isMediaAssetContextAttachment(attachment)) {
      handleCloseFilePreview();
      if (attachment.kind !== "image") {
        return;
      }
      const previewRequest = ++attachmentImagePreviewRequestRef.current;
      setAttachmentImagePreview({
        attachment,
        source: null,
        loading: true,
        error: null,
      });
      void readMediaAssetReferencePreview(attachment.assetId, 1_024)
        .then((blob) => {
          const source = URL.createObjectURL(blob);
          if (attachmentImagePreviewRequestRef.current !== previewRequest) {
            URL.revokeObjectURL(source);
            return;
          }
          if (attachmentImagePreviewObjectUrlRef.current) {
            URL.revokeObjectURL(attachmentImagePreviewObjectUrlRef.current);
          }
          attachmentImagePreviewObjectUrlRef.current = source;
          setAttachmentImagePreview((current) =>
            current &&
            current.attachment.id === attachment.id &&
            isMediaAssetContextAttachment(current.attachment) &&
            current.attachment.assetId === attachment.assetId
              ? { ...current, source, loading: false, error: null }
              : current,
          );
        })
        .catch((error) => {
          if (attachmentImagePreviewRequestRef.current !== previewRequest) {
            return;
          }
          const message =
            error instanceof Error
              ? error.message
              : "Failed to resolve Media Studio image preview.";
          setAttachmentImagePreview((current) =>
            current?.attachment.id === attachment.id
              ? { ...current, source: null, loading: false, error: message }
              : current,
          );
        });
      return;
    }
    if (attachment.kind === "image") {
      handleCloseFilePreview();
      setAttachmentImagePreview({
        attachment,
        source: null,
        loading: true,
        error: null,
      });

      void resolveAttachedImagePreviewSource(attachment.path)
        .then((source) => {
          setAttachmentImagePreview((current) => {
            if (
              !current ||
              current.attachment.id !== attachment.id ||
              !isPathContextAttachment(current.attachment) ||
              current.attachment.path !== attachment.path
            ) {
              return current;
            }

            return {
              ...current,
              source,
              loading: false,
              error: null,
            };
          });
        })
        .catch((error) => {
          const message =
            error instanceof Error
              ? error.message
              : "Failed to resolve attached image preview.";

          console.error("Failed to preview attached image", error);
          setAttachmentImagePreview((current) => {
            if (
              !current ||
              current.attachment.id !== attachment.id ||
              !isPathContextAttachment(current.attachment) ||
              current.attachment.path !== attachment.path
            ) {
              return current;
            }

            return {
              ...current,
              source: null,
              loading: false,
              error: message,
            };
          });
        });
      return;
    }

    if (isLinkContextAttachment(attachment)) {
      handleCloseFilePreview();
      void openExternalUrl(attachment.path).catch((error) => {
        console.error("Failed to open attached link", error);
      });
      return;
    }

    if (attachment.kind === "file") {
      showFilePreview({
        kind: "attachment",
        attachment,
        workspaceRoot,
      });
      return;
    }

    handleCloseFilePreview();
    void revealLocalFile(attachment.path).catch((error) => {
      console.error("Failed to open attached path", error);
    });
  };

  const handleCloseAttachmentImagePreview = (): void => {
    attachmentImagePreviewRequestRef.current += 1;
    if (attachmentImagePreviewObjectUrlRef.current) {
      URL.revokeObjectURL(attachmentImagePreviewObjectUrlRef.current);
      attachmentImagePreviewObjectUrlRef.current = null;
    }
    setAttachmentImagePreview(null);
  };

  const getActiveDesktopTaskIdForSession = useCallback(
    (sessionId: string): string | null => {
      let targetTaskId: string | null = null;

      for (const [
        taskId,
        activeSessionId,
      ] of activeDesktopTasksRef.current.entries()) {
        if (activeSessionId === sessionId) {
          targetTaskId = taskId;
        }
      }

      return targetTaskId;
    },
    [],
  );
  // Re-renders when the running turn starts or stops accepting steering.
  const activeSessionCanSteer =
    useAgentControlEndpoint(
      getActiveDesktopTaskIdForSession(state.activeSession.id) ?? undefined,
    )?.capabilities.includes("steer") === true;

  const getUnsettledDesktopTaskIdForSession = useCallback(
    (sessionId: string): string | null => {
      for (const [
        taskId,
        activeSessionId,
      ] of unsettledDesktopTasksRef.current.entries()) {
        if (activeSessionId === sessionId) {
          return taskId;
        }
      }

      return null;
    },
    [],
  );

  const requestTaskCancellation = useCallback(
    (session: ChatSessionRecord): void => {
      const pendingPromptEnhancement =
        promptEnhancementPendingTasks.find(
          (pending) => pending.sessionId === session.id,
        ) ?? null;
      const targetTaskIds = new Set(
        pendingPromptEnhancement
          ? [pendingPromptEnhancement.taskId]
          : [
              ...[...activeDesktopTasksRef.current.entries()].flatMap(
                ([taskId, activeSessionId]) =>
                  activeSessionId === session.id ? [taskId] : [],
              ),
              ...session.messages.flatMap((message) =>
                isTransientChatOperationMessage(message) &&
                message.lifecycle?.owner === "prompt-enhancement"
                  ? [getMessageTaskId(message)]
                  : [],
              ),
            ],
      );
      const latestRunningTaskId = getLatestRunningTaskId(session);
      if (latestRunningTaskId) {
        targetTaskIds.add(latestRunningTaskId);
      }

      if (targetTaskIds.size === 0) {
        return;
      }

      if (pendingPromptEnhancement) {
        const targetTaskId = pendingPromptEnhancement.taskId;
        pendingPromptEnhancement.abortController.abort();
        ignoredDesktopTaskIdsRef.current.add(targetTaskId);
        setPromptEnhancementStatus(null);
      } else {
        for (const targetTaskId of targetTaskIds) {
          updateThinkingTrace(session.id, targetTaskId, (trace) => {
            return appendThinkingProgress(trace, {
              task: targetTaskId,
              mode: trace.mode,
              state: "cancelled",
              message: "Cancellation requested.",
              executedTools: [],
              outputSections: [],
              cancellable: true,
            });
          });
        }
      }

      for (const targetTaskId of targetTaskIds) {
        void stopDesktopTask(targetTaskId, {
          isActive: () => activeDesktopTasksRef.current.has(targetTaskId),
          hardCancel: () => cancelDesktopTask(targetTaskId),
        }).catch((error) => {
          console.error("Failed to cancel desktop task:", error);
        });
      }
    },
    [promptEnhancementPendingTasks, updateThinkingTrace],
  );

  const handleCancel = (): void => {
    requestTaskCancellation(state.activeSession);
  };

  const handleCancelMessageEdit = useCallback(
    (messageId: string): void => {
      const currentEdit = messageEditRef.current;

      if (!currentEdit || currentEdit.messageId !== messageId) {
        return;
      }

      if (
        promptEnhancementPendingTasks.some(
          (pending) => pending.sessionId === currentEdit.sourceSessionId,
        )
      ) {
        requestTaskCancellation(currentEdit.session);
      }

      setChatInputNeeded((current) =>
        current?.submission.kind === "active-session" &&
        current.submission.conversationCutoffMessageId === messageId
          ? null
          : current,
      );
      closeMessageEdit(messageId);
    },
    [closeMessageEdit, promptEnhancementPendingTasks, requestTaskCancellation],
  );

  const createQuickTaskSessionSnapshot = useCallback(
    (
      existingQuickTaskSession: ChatSessionRecord | null,
      createdSessionId?: string,
    ): ChatSessionRecord => {
      const { session: activeSession, reasoning: activeSessionReasoning } =
        quickTaskDefaultsRef.current;
      const baseSession =
        existingQuickTaskSession ??
        createSession({
          id: createdSessionId ?? crypto.randomUUID(),
          specialSession: QUICK_VOICE_SESSION_KIND,
          workspace: activeSession.workspace,
          provider: activeSession.provider,
          model: activeSession.model,
          ...(activeSession.mode ? { mode: activeSession.mode } : {}),
          ...(activeSessionReasoning
            ? { reasoning: activeSessionReasoning }
            : {}),
          useGlobalMemory: activeSession.useGlobalMemory,
          uiControlEnabled: activeSession.uiControlEnabled,
        });
      const nextSession: ChatSessionRecord = {
        ...baseSession,
        specialSession: QUICK_VOICE_SESSION_KIND,
        workspace: baseSession.workspace ?? activeSession.workspace,
        provider: baseSession.provider,
        model: baseSession.model,
        sessionMemoryEnabled: false,
        sessionMemory: [],
        updatedAt: Date.now(),
      };

      const mode = baseSession.mode ?? activeSession.mode;
      const reasoning = normalizeSessionReasoningOverride(
        baseSession.reasoning ?? activeSessionReasoning,
        nextSession.provider,
        nextSession.model,
      );

      if (mode) {
        nextSession.mode = mode;
      } else {
        delete nextSession.mode;
      }

      if (reasoning) {
        nextSession.reasoning = reasoning;
      } else {
        delete nextSession.reasoning;
      }

      delete nextSession.archivedAt;
      delete nextSession.manualTitle;

      return nextSession;
    },
    [],
  );

  const updateQuickTaskSession = useCallback(
    (updater: (session: ChatSessionRecord) => ChatSessionRecord): void => {
      state.applyShellState((prev) => {
        const existingQuickTaskSession =
          prev.sessions.find(isQuickVoiceSession) ?? null;
        const baseSession = createQuickTaskSessionSnapshot(
          existingQuickTaskSession,
        );
        const nextSession = updater(baseSession);

        if (!existingQuickTaskSession) {
          return {
            ...prev,
            sessions: [nextSession, ...prev.sessions],
          };
        }

        return {
          ...prev,
          sessions: prev.sessions.map((session) =>
            session.id === existingQuickTaskSession.id ? nextSession : session,
          ),
        };
      });
    },
    [createQuickTaskSessionSnapshot, state.applyShellState],
  );

  const openQuickChat = useCallback(
    (createdSessionId: string): void => {
      let selectedSessionId = createdSessionId;
      state.applyShellState((previous) => {
        const existing = previous.sessions.find(isQuickVoiceSession);
        if (existing) {
          selectedSessionId = existing.id;
          return { ...previous, activeSessionId: existing.id };
        }
        const session = createQuickTaskSessionSnapshot(null, createdSessionId);
        return {
          ...previous,
          activeSessionId: session.id,
          sessions: [session, ...previous.sessions],
        };
      });
      state.setActiveSessionId(selectedSessionId);
    },
    [
      createQuickTaskSessionSnapshot,
      state.applyShellState,
      state.setActiveSessionId,
    ],
  );

  const setQuickTaskDraft = useCallback(
    (update: string | ((currentDraft: string) => string)): void => {
      updateQuickTaskSession((session) => {
        const draft =
          typeof update === "function" ? update(session.draft) : update;

        if (draft === session.draft) {
          return session;
        }

        const updatedAt = Date.now();

        return {
          ...session,
          draft,
          draftUpdatedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [updateQuickTaskSession],
  );

  const setQuickTaskContextAttachments = useCallback(
    (
      update:
        | ChatSessionContextAttachment[]
        | ((
            currentAttachments: ChatSessionContextAttachment[],
          ) => ChatSessionContextAttachment[]),
    ): void => {
      updateQuickTaskSession((session) => {
        const draftContextAttachments =
          typeof update === "function"
            ? update(session.draftContextAttachments)
            : update;

        if (draftContextAttachments === session.draftContextAttachments) {
          return session;
        }

        const updatedAt = Date.now();

        return {
          ...session,
          draftContextAttachments,
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [updateQuickTaskSession],
  );

  const buildQuickVoiceSessionSnapshot = useCallback((): ChatSessionRecord => {
    return createQuickTaskSessionSnapshot(quickTaskSession);
  }, [createQuickTaskSessionSnapshot, quickTaskSession]);

  const handleQuickTaskAutopilotChange = useCallback(
    (enabled: boolean): void => {
      updateQuickTaskSession((session) => ({
        ...session,
        mode: enabled ? "machdoch" : "ask",
        updatedAt: Date.now(),
      }));
    },
    [updateQuickTaskSession],
  );

  const handleQuickTaskModelSelection = useCallback(
    (provider: RuntimeProvider, model: string): void => {
      state.applyShellState((prev) => {
        const existingQuickTaskSession =
          prev.sessions.find(isQuickVoiceSession) ?? null;
        const baseSession = createQuickTaskSessionSnapshot(
          existingQuickTaskSession,
        );
        const nextSession: ChatSessionRecord = {
          ...baseSession,
          provider,
          model,
          updatedAt: Date.now(),
        };

        return {
          ...prev,
          lastSelectedProvider: provider,
          lastSelectedModelByProvider: {
            ...prev.lastSelectedModelByProvider,
            [provider]: model,
          },
          sessions: existingQuickTaskSession
            ? prev.sessions.map((session) =>
                session.id === existingQuickTaskSession.id
                  ? nextSession
                  : session,
              )
            : [nextSession, ...prev.sessions],
        };
      });
    },
    [createQuickTaskSessionSnapshot, state.applyShellState],
  );

  const handleQuickTaskGlobalMemoryChange = useCallback(
    (enabled: boolean): void => {
      updateQuickTaskSession((session) => ({
        ...session,
        useGlobalMemory: enabled,
        updatedAt: Date.now(),
      }));
    },
    [updateQuickTaskSession],
  );

  const handleQuickTaskUiControlChange = useCallback(
    (enabled: boolean): void => {
      updateQuickTaskSession((session) => ({
        ...session,
        uiControlEnabled: enabled,
        updatedAt: Date.now(),
      }));
    },
    [updateQuickTaskSession],
  );

  const handleAttachPaths = useCallback(
    async (
      paths: string[],
      target: FileDropTarget,
      options: {
        updateWorkspaceRoot?: boolean;
        targetSessionId?: string;
        attachmentMutationVersion?: number;
        messageEditId?: string;
      } = {},
    ): Promise<void> => {
      const currentMessageEdit =
        target === "active-session" ? activeMessageEditRef.current : null;
      const targetMessageEdit =
        options.messageEditId === undefined ||
        currentMessageEdit?.messageId === options.messageEditId
          ? currentMessageEdit
          : null;

      if (options.messageEditId && !targetMessageEdit) {
        return;
      }

      if (target === "active-session" && !targetMessageEdit) {
        composerState.commitHistoryPreview();
      }

      const targetSessionId =
        target === "active-session"
          ? (options.targetSessionId ??
            targetMessageEdit?.sourceSessionId ??
            activeSessionIdRef.current)
          : null;
      const attachmentMutationKey =
        target === "quick-task"
          ? "quick-task"
          : targetMessageEdit
            ? `message-edit:${targetMessageEdit.messageId}`
            : `session:${targetSessionId ?? "missing"}`;
      const attachmentMutationVersion =
        options.attachmentMutationVersion ??
        attachmentMutationVersionsRef.current.get(attachmentMutationKey) ??
        0;
      const resolution = await resolveDroppedPaths(paths);
      const attachments = resolution.entries.map(createContextAttachment);
      const shouldUpdateWorkspaceRoot = options.updateWorkspaceRoot !== false;

      if (
        attachments.length === 0 ||
        (attachmentMutationVersionsRef.current.get(attachmentMutationKey) ??
          0) !== attachmentMutationVersion
      ) {
        return;
      }

      if (target === "quick-task") {
        setQuickTaskContextAttachments((currentAttachments) =>
          mergeContextAttachments(currentAttachments, attachments),
        );

        if (shouldUpdateWorkspaceRoot && resolution.workspaceRoot) {
          updateQuickTaskSession((session) => ({
            ...session,
            workspace: resolution.workspaceRoot,
            updatedAt: Date.now(),
          }));
        }

        return;
      }

      if (targetMessageEdit) {
        setMessageEdit((current) => {
          if (current?.messageId !== targetMessageEdit.messageId) {
            return current;
          }

          const updatedAt = Date.now();
          const nextSession: ChatSessionRecord = {
            ...current.session,
            draftContextAttachments: mergeContextAttachments(
              current.session.draftContextAttachments,
              attachments,
            ),
            updatedAt,
          };

          if (
            shouldUpdateWorkspaceRoot &&
            resolution.workspaceRoot &&
            !isSessionWorkspaceLocked(nextSession)
          ) {
            nextSession.workspace = resolution.workspaceRoot;
          }

          return {
            ...current,
            session: nextSession,
          };
        });
        return;
      }

      if (!targetSessionId) {
        return;
      }

      if (activeSessionIdRef.current === targetSessionId) {
        composerState.resetDraftHistoryState();
      }

      state.updateSessionById(targetSessionId, (session) => {
        const updatedAt = Date.now();

        return {
          ...session,
          draftContextAttachments: mergeContextAttachments(
            session.draftContextAttachments,
            attachments,
          ),
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });

      if (shouldUpdateWorkspaceRoot && resolution.workspaceRoot) {
        state.updateSessionById(targetSessionId, (session) =>
          isSessionWorkspaceLocked(session)
            ? session
            : {
                ...session,
                workspace: resolution.workspaceRoot,
                updatedAt: Date.now(),
              },
        );
      }
    },
    [
      composerState.commitHistoryPreview,
      composerState.resetDraftHistoryState,
      state.updateSessionById,
      updateQuickTaskSession,
    ],
  );

  const applyFileManagerInvocationRoute = useCallback(
    async (route: FileManagerInvocationRoute): Promise<void> => {
      const previousSessionId = activeSessionIdRef.current;
      closeMessageEdit();
      composerState.resetDraftHistoryState();
      invalidateAttachmentMutation(`session:${previousSessionId}`);
      const sessionId = lifecycleActions.createNewSession({
        workspace: route.workspaceRoot,
      });

      if (route.attachmentPaths.length > 0) {
        await handleAttachPaths(route.attachmentPaths, "active-session", {
          targetSessionId: sessionId,
          updateWorkspaceRoot: false,
        });
      }
    },
    [
      closeMessageEdit,
      composerState.resetDraftHistoryState,
      handleAttachPaths,
      invalidateAttachmentMutation,
      lifecycleActions,
    ],
  );

  const handleAttachReferences = useCallback(
    (references: string[], target: FileDropTarget): void => {
      const attachments = references.flatMap((reference) => {
        const attachment = createContextAttachmentFromReference(reference);

        return attachment ? [attachment] : [];
      });

      if (attachments.length === 0) {
        return;
      }

      if (target === "quick-task") {
        setQuickTaskContextAttachments((currentAttachments) =>
          mergeContextAttachments(currentAttachments, attachments),
        );
        return;
      }

      if (activeMessageEditRef.current) {
        updateMessageEditSession((session) => ({
          ...session,
          draftContextAttachments: mergeContextAttachments(
            session.draftContextAttachments,
            attachments,
          ),
          updatedAt: Date.now(),
        }));
        return;
      }

      composerState.commitHistoryPreview();
      state.updateActiveSession((session) => {
        const updatedAt = Date.now();

        return {
          ...session,
          draftContextAttachments: mergeContextAttachments(
            session.draftContextAttachments,
            attachments,
          ),
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [
      composerState.commitHistoryPreview,
      state.updateActiveSession,
      updateMessageEditSession,
    ],
  );

  const attachMediaAssetToChat = useCallback(
    (reference: MediaAssetReference): boolean => {
      const currentEdit = activeMessageEditRef.current;
      const activeWorkspace =
        (
          currentEdit?.session.workspace ?? state.activeSession.workspace
        )?.trim() ?? "";
      if (
        !activeWorkspace ||
        reference.workspaceRoot.trim() !== activeWorkspace ||
        reference.kind !== "image"
      ) {
        return false;
      }
      const attachment = createContextAttachmentFromMediaAsset(reference);

      if (currentEdit) {
        updateMessageEditSession((session) => ({
          ...session,
          draftContextAttachments: mergeContextAttachments(
            session.draftContextAttachments,
            [attachment],
          ),
          updatedAt: Date.now(),
        }));
        return true;
      }

      composerState.commitHistoryPreview();
      state.updateActiveSession((session) => {
        const updatedAt = Date.now();
        return {
          ...session,
          draftContextAttachments: mergeContextAttachments(
            session.draftContextAttachments,
            [attachment],
          ),
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });
      return true;
    },
    [
      composerState.commitHistoryPreview,
      state.activeSession.workspace,
      state.updateActiveSession,
      updateMessageEditSession,
    ],
  );

  const handleAppendDroppedText = useCallback(
    (text: string, target: FileDropTarget): void => {
      const normalizedText = text.trim();

      if (!normalizedText) {
        return;
      }

      if (target === "quick-task") {
        setQuickTaskDraft((currentDraft) =>
          appendDraftBlock(currentDraft, normalizedText),
        );
        return;
      }

      if (activeMessageEditRef.current) {
        updateMessageEditSession((session) => ({
          ...session,
          draft: appendDraftBlock(session.draft, normalizedText),
          updatedAt: Date.now(),
        }));
        return;
      }

      composerState.commitHistoryPreview();
      state.setDraftValue((currentDraft) =>
        appendDraftBlock(currentDraft, normalizedText),
      );
    },
    [
      composerState.commitHistoryPreview,
      state.setDraftValue,
      updateMessageEditSession,
    ],
  );

  const handleSelectAttachments = useCallback(
    async (
      target: FileDropTarget,
      selectionKind: AttachmentSelectionKind,
    ): Promise<void> => {
      const targetMessageEdit =
        target === "active-session" ? activeMessageEditRef.current : null;

      if (target === "active-session" && !targetMessageEdit) {
        composerState.commitHistoryPreview();
      }

      const targetSessionId =
        target === "active-session"
          ? (targetMessageEdit?.sourceSessionId ?? activeSessionIdRef.current)
          : undefined;
      const attachmentMutationKey =
        target === "quick-task"
          ? "quick-task"
          : targetMessageEdit
            ? `message-edit:${targetMessageEdit.messageId}`
            : `session:${targetSessionId ?? "missing"}`;
      const attachmentMutationVersion =
        attachmentMutationVersionsRef.current.get(attachmentMutationKey) ?? 0;
      const targetProvider =
        target === "quick-task"
          ? quickTaskProvider
          : (targetMessageEdit?.session.provider ??
            state.activeSession.provider);
      const targetModel =
        target === "quick-task"
          ? quickTaskModel
          : (targetMessageEdit?.session.model ?? state.activeSession.model);

      if (
        selectionKind === "images" &&
        !modelSupportsImageInput(targetProvider, targetModel)
      ) {
        console.error(
          createImageInputUnsupportedModelMessage(targetProvider, targetModel),
        );
        return;
      }

      if (!isDesktop) {
        await handleAttachPaths(
          [
            selectionKind === "folders"
              ? "/mock/context-folder"
              : selectionKind === "images"
                ? "/mock/screenshot.png"
                : "/mock/document.txt",
          ],
          target,
          {
            targetSessionId,
            attachmentMutationVersion,
            ...(targetMessageEdit
              ? { messageEditId: targetMessageEdit.messageId }
              : {}),
          },
        );
        return;
      }

      const selectingFolders = selectionKind === "folders";
      const selectingImages = selectionKind === "images";

      try {
        const selected = (await open({
          directory: selectingFolders,
          multiple: true,
          title: selectingFolders
            ? "Add Folders as Context"
            : selectingImages
              ? "Add Images as Context"
              : "Add Files as Context",
          ...(selectingImages
            ? {
                filters: [
                  {
                    name: "Images",
                    extensions: getSupportedImageInputExtensions(
                      targetProvider,
                      targetModel,
                    ),
                  },
                ],
              }
            : {}),
        })) as DialogSelection;

        await handleAttachPaths(normalizeDialogSelection(selected), target, {
          targetSessionId,
          attachmentMutationVersion,
          ...(targetMessageEdit
            ? { messageEditId: targetMessageEdit.messageId }
            : {}),
        });
      } catch (error) {
        console.error("Failed to select context attachments", error);
      }
    },
    [
      composerState.commitHistoryPreview,
      handleAttachPaths,
      isDesktop,
      quickTaskModel,
      quickTaskProvider,
      state.activeSession.model,
      state.activeSession.provider,
    ],
  );

  const handlePasteContextImages = useCallback(
    async (files: File[], target: FileDropTarget): Promise<void> => {
      const targetMessageEdit =
        target === "active-session" ? activeMessageEditRef.current : null;

      if (target === "active-session" && !targetMessageEdit) {
        composerState.commitHistoryPreview();
      }

      const targetSessionId =
        target === "active-session"
          ? (targetMessageEdit?.sourceSessionId ?? activeSessionIdRef.current)
          : undefined;
      const attachmentMutationKey =
        target === "quick-task"
          ? "quick-task"
          : targetMessageEdit
            ? `message-edit:${targetMessageEdit.messageId}`
            : `session:${targetSessionId ?? "missing"}`;
      const attachmentMutationVersion =
        attachmentMutationVersionsRef.current.get(attachmentMutationKey) ?? 0;
      const targetProvider =
        target === "quick-task"
          ? quickTaskProvider
          : (targetMessageEdit?.session.provider ??
            state.activeSession.provider);
      const targetModel =
        target === "quick-task"
          ? quickTaskModel
          : (targetMessageEdit?.session.model ?? state.activeSession.model);

      const paths = await saveSupportedClipboardImageFiles(
        files,
        targetProvider,
        targetModel,
      );

      if (paths.length === 0) {
        throw new Error(
          createImageInputUnsupportedModelMessage(targetProvider, targetModel),
        );
      }

      await handleAttachPaths(paths, target, {
        updateWorkspaceRoot: false,
        targetSessionId,
        attachmentMutationVersion,
        ...(targetMessageEdit
          ? { messageEditId: targetMessageEdit.messageId }
          : {}),
      });
    },
    [
      composerState.commitHistoryPreview,
      handleAttachPaths,
      quickTaskModel,
      quickTaskProvider,
      state.activeSession.model,
      state.activeSession.provider,
    ],
  );

  const handleSaveContextPack = useCallback(
    (
      input: SaveSmartContextPackInput,
      workspaceRoot = activeComposerSession.workspace,
    ): void => {
      const name = (input.name ?? "").replace(/\s+/gu, " ").trim();

      if (!name) {
        return;
      }

      const instructions = input.instructions?.trim() ?? "";
      const prompt = input.prompt?.trim() ?? "";
      const contextAttachments = cloneContextAttachmentsForPack(
        input.contextAttachments ?? [],
      );
      const provider = input.provider;
      const model = provider ? input.model?.trim() : undefined;
      const mode = input.mode;
      const reasoning = input.reasoning;
      const promptEnhancementMode = input.promptEnhancementMode;
      const interviewEnabled = input.interviewEnabled;
      const sessionMemoryEnabled = input.sessionMemoryEnabled;
      const useGlobalMemory = input.useGlobalMemory;
      const useWorkspaceMemory = input.useWorkspaceMemory;
      const uiControlEnabled = input.uiControlEnabled;
      const hasOptionalSettingOverride =
        promptEnhancementMode !== undefined ||
        interviewEnabled !== undefined ||
        sessionMemoryEnabled !== undefined ||
        useGlobalMemory !== undefined ||
        useWorkspaceMemory !== undefined ||
        uiControlEnabled !== undefined;

      if (
        !instructions &&
        !prompt &&
        contextAttachments.length === 0 &&
        !provider &&
        !mode &&
        !reasoning &&
        !hasOptionalSettingOverride
      ) {
        return;
      }

      state.applyShellState((prev) => {
        const now = Date.now();
        const existingPack = input.id
          ? prev.contextPacks.find((contextPack) => contextPack.id === input.id)
          : undefined;
        const pack: SmartContextPack = {
          id: existingPack?.id ?? crypto.randomUUID(),
          workspace: input.scope === "global" ? null : workspaceRoot,
          name,
          temporary: input.temporary === true,
          instructions,
          prompt,
          contextAttachments,
          variables: createSmartContextPackVariables(input.variables ?? []),
          trigger: {
            phrases: input.triggerPhrases ?? [],
            pathPatterns: input.triggerPathPatterns ?? [],
          },
          ...(provider ? { provider } : {}),
          ...(provider && model ? { model } : {}),
          ...(mode ? { mode } : {}),
          ...(reasoning ? { reasoning } : {}),
          ...(promptEnhancementMode !== undefined
            ? { promptEnhancementMode }
            : {}),
          ...(interviewEnabled !== undefined ? { interviewEnabled } : {}),
          ...(sessionMemoryEnabled !== undefined
            ? { sessionMemoryEnabled }
            : {}),
          ...(useGlobalMemory !== undefined ? { useGlobalMemory } : {}),
          ...(useWorkspaceMemory !== undefined ? { useWorkspaceMemory } : {}),
          ...(uiControlEnabled !== undefined ? { uiControlEnabled } : {}),
          createdAt: existingPack?.createdAt ?? now,
          updatedAt: now,
          ...(existingPack?.lastUsedAt !== undefined
            ? { lastUsedAt: existingPack.lastUsedAt }
            : {}),
          useCount: existingPack?.useCount ?? 0,
        };

        if (existingPack) {
          return {
            ...prev,
            contextPacks: prev.contextPacks.map((contextPack) =>
              contextPack.id === existingPack.id ? pack : contextPack,
            ),
          };
        }

        return {
          ...prev,
          contextPacks: [pack, ...prev.contextPacks].slice(
            0,
            MAX_SMART_CONTEXT_PACKS,
          ),
        };
      });
    },
    [activeComposerSession.workspace, state.applyShellState],
  );

  const handleApplyContextPack = useCallback(
    async (
      packId: string,
      variableValues: Record<string, string> = {},
    ): Promise<void> => {
      const pack = workspaceContextPacks.find(
        (contextPack) => contextPack.id === packId,
      );

      if (!pack) {
        return;
      }

      const targetMessageEdit = activeMessageEditRef.current;

      if (!targetMessageEdit) {
        composerState.commitHistoryPreview();
      }

      const targetSessionId =
        targetMessageEdit?.sourceSessionId ?? state.activeSession.id;
      const targetUserMessageSignature = JSON.stringify(
        (targetMessageEdit?.session.messages ?? state.activeSession.messages)
          .filter((message) => message.role === "user")
          .map((message) => message.id),
      );
      const packRevisionSignature = JSON.stringify(pack);
      const contextAttachments = await revalidateContextPackAttachments(
        pack.contextAttachments,
      );

      const packForApplication: SmartContextPack = {
        ...pack,
        contextAttachments,
      };
      const savedModelSelection = getSmartContextPackModelSelection(
        pack,
        providerChooserState.chooserProviders,
      );

      if (targetMessageEdit) {
        setMessageEdit((current) => {
          if (current?.messageId !== targetMessageEdit.messageId) {
            return current;
          }

          const application = applySmartContextPackToComposer(
            current.session.draft,
            current.session.draftContextAttachments,
            packForApplication,
            variableValues,
          );
          const now = Date.now();
          const nextSession = applySmartContextPackSettingsToSession(
            {
              ...current.session,
              draft: application.draft,
              draftContextAttachments: application.contextAttachments,
              updatedAt: now,
            },
            pack,
            savedModelSelection,
          );
          const nextComposerSettings = applySmartContextPackSettingsToComposer(
            {
              promptEnhancementMode: current.promptEnhancementMode,
              interviewEnabled: current.interviewEnabled,
            },
            pack,
          );

          return {
            ...current,
            ...(!pack.temporary ? nextComposerSettings : {}),
            session: nextSession,
          };
        });
        state.applyShellState((prev) => {
          const currentPack = prev.contextPacks.find(
            (contextPack) => contextPack.id === pack.id,
          );

          if (
            !currentPack ||
            JSON.stringify(currentPack) !== packRevisionSignature
          ) {
            return prev;
          }

          const now = Date.now();

          return {
            ...prev,
            contextPacks: prev.contextPacks.map((contextPack) =>
              contextPack.id === pack.id
                ? {
                    ...contextPack,
                    lastUsedAt: now,
                    useCount: contextPack.useCount + 1,
                  }
                : contextPack,
            ),
          };
        });
        return;
      }

      let didApplyPack = false;

      state.applyShellState((prev) => {
        const currentPack = prev.contextPacks.find(
          (contextPack) => contextPack.id === pack.id,
        );
        const currentSession = prev.sessions.find(
          (session) => session.id === targetSessionId,
        );

        if (
          !currentPack ||
          JSON.stringify(currentPack) !== packRevisionSignature ||
          !currentSession ||
          JSON.stringify(
            currentSession.messages
              .filter((message) => message.role === "user")
              .map((message) => message.id),
          ) !== targetUserMessageSignature
        ) {
          return prev;
        }

        didApplyPack = true;
        const now = Date.now();
        const nextState: ShellPersistedState = {
          ...prev,
          contextPacks: prev.contextPacks.map((contextPack) =>
            contextPack.id === pack.id
              ? {
                  ...contextPack,
                  lastUsedAt: now,
                  useCount: contextPack.useCount + 1,
                }
              : contextPack,
          ),
          sessions: prev.sessions.map((session) => {
            if (session.id !== targetSessionId) {
              return session;
            }

            const application = applySmartContextPackToComposer(
              session.draft,
              session.draftContextAttachments,
              packForApplication,
              variableValues,
            );
            return applySmartContextPackSettingsToSession(
              {
                ...session,
                draft: application.draft,
                draftContextAttachments: application.contextAttachments,
                draftUpdatedAt: now,
                draftAttachmentsUpdatedAt: now,
                updatedAt: now,
              },
              pack,
              savedModelSelection,
            );
          }),
        };

        return applySmartContextPackSettingsToShellDefaults(
          nextState,
          pack,
          savedModelSelection,
        );
      });

      if (didApplyPack && activeSessionIdRef.current === targetSessionId) {
        const nextComposerSettings = applySmartContextPackSettingsToComposer(
          {
            promptEnhancementMode,
            interviewEnabled: chatInterviewEnabled,
          },
          pack,
        );

        if (!pack.temporary) {
          setPromptEnhancementMode(nextComposerSettings.promptEnhancementMode);
          setChatInterviewEnabled(nextComposerSettings.interviewEnabled);
        }
        composerState.resetDraftHistoryState();
      }
    },
    [
      composerState.commitHistoryPreview,
      composerState.resetDraftHistoryState,
      chatInterviewEnabled,
      promptEnhancementMode,
      providerChooserState.chooserProviders,
      state.activeSession.id,
      state.applyShellState,
      workspaceContextPacks,
    ],
  );

  const handleResetTemporaryContextPack = useCallback((): void => {
    if (activeMessageEditRef.current) {
      updateMessageEditSession(resetTemporaryContextPackSettings);
      return;
    }
    state.updateSessionById(state.activeSession.id, (session) => ({
      ...resetTemporaryContextPackSettings(session),
      updatedAt: Date.now(),
    }));
  }, [
    state.activeSession.id,
    state.updateSessionById,
    updateMessageEditSession,
  ]);

  const handleDeleteContextPack = useCallback(
    (packId: string): void => {
      state.applyShellState((prev) => ({
        ...prev,
        contextPacks: prev.contextPacks.filter((pack) => pack.id !== packId),
      }));
    },
    [state.applyShellState],
  );

  const handleSaveContextPackFlow = useCallback(
    (input: SaveContextPackFlowInput): void => {
      const name = input.name.replace(/\s+/gu, " ").trim();
      const workspace =
        input.scope === "global" ? null : activeComposerSession.workspace;

      const issue = name
        ? getContextPackFlowIssue(
            resolveContextPackFlowSteps(
              {
                workspace,
                steps: input.steps.map((step) => ({
                  id: step.id ?? "",
                  packId: step.packId,
                })),
              },
              state.shellState.contextPacks,
            ),
          )
        : "Add a name";

      if (issue) {
        throw new Error(issue);
      }

      state.applyShellState((prev) => {
        const now = Date.now();
        const existingFlow = input.id
          ? prev.contextPackFlows.find((flow) => flow.id === input.id)
          : undefined;
        const flow: ContextPackFlow = {
          id: existingFlow?.id ?? crypto.randomUUID(),
          workspace,
          name,
          steps: input.steps.map((step) => ({
            id: step.id ?? crypto.randomUUID(),
            packId: step.packId,
          })),
          createdAt: existingFlow?.createdAt ?? now,
          updatedAt: now,
          ...(existingFlow?.lastUsedAt !== undefined
            ? { lastUsedAt: existingFlow.lastUsedAt }
            : {}),
        };

        return {
          ...prev,
          contextPackFlows: existingFlow
            ? prev.contextPackFlows.map((entry) =>
                entry.id === existingFlow.id ? flow : entry,
              )
            : [flow, ...prev.contextPackFlows].slice(0, MAX_CONTEXT_PACK_FLOWS),
        };
      });
    },
    [
      activeComposerSession.workspace,
      state.applyShellState,
      state.shellState.contextPacks,
    ],
  );

  const handleDeleteContextPackFlow = useCallback(
    (flowId: string): void => {
      state.applyShellState((prev) => ({
        ...prev,
        contextPackFlows: prev.contextPackFlows.filter(
          (flow) => flow.id !== flowId,
        ),
      }));
    },
    [state.applyShellState],
  );

  const handleExportContextPacks = useCallback(
    (scopeFilter: SmartContextPackScopeFilter): void => {
      const packsToExport = filterSmartContextPacksByScope(
        workspaceContextPacks,
        scopeFilter,
      );

      if (packsToExport.length === 0) {
        return;
      }

      const payload = createSmartContextPackExportPayload(packsToExport);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const date = new Date().toISOString().slice(0, 10);
      const scopeSuffix = scopeFilter === "all" ? "" : `-${scopeFilter}`;

      anchor.href = url;
      anchor.download = `machdoch-context-packs${scopeSuffix}-${date}.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    },
    [workspaceContextPacks],
  );

  const importContextPackPayload = useCallback(
    (
      payload: unknown,
      workspaceRoot: string | null,
      scope: SmartContextPackScope,
    ): void => {
      if (scope === "workspace" && !workspaceRoot) {
        throw new Error("Choose a workspace before importing context packs.");
      }
      importSmartContextPacksIntoShellState(
        state.shellState,
        payload,
        workspaceRoot,
        scope,
      );
      state.applyShellState((prev) =>
        importSmartContextPacksIntoShellState(
          prev,
          payload,
          workspaceRoot,
          scope,
        ),
      );
    },
    [state.shellState, state.applyShellState],
  );
  const handleImportContextPacks = useCallback(
    async (file: File, scope: SmartContextPackScope): Promise<void> => {
      const payload: unknown = JSON.parse(await file.text());
      importContextPackPayload(payload, activeComposerSession.workspace, scope);
    },
    [activeComposerSession.workspace, importContextPackPayload],
  );
  const handleRemoteSaveContextPack = useCallback(
    (sessionId: string, input: SaveSmartContextPackInput): void => {
      const session = state.shellState.sessions.find(
        (entry) => entry.id === sessionId,
      );
      if (!session) throw new Error("The session no longer exists.");
      handleSaveContextPack(input, session.workspace);
    },
    [state.shellState.sessions, handleSaveContextPack],
  );
  const handleRemoteImportContextPacks = useCallback(
    (
      sessionId: string,
      payload: unknown,
      scope: SmartContextPackScope,
    ): void => {
      const session = state.shellState.sessions.find(
        (entry) => entry.id === sessionId,
      );
      if (!session) throw new Error("The session no longer exists.");
      importContextPackPayload(payload, session.workspace, scope);
    },
    [state.shellState.sessions, importContextPackPayload],
  );

  const handleSaveMessageAsContextPack = useCallback(
    (message: ChatSessionMessage): void => {
      if (message.role !== "user") {
        return;
      }

      const prompt = message.content.trim();

      if (!prompt) {
        return;
      }

      const contextAttachments = message.contextAttachments ?? [];
      const name =
        prompt.replace(/\s+/gu, " ").slice(0, 48).trim() || "Context pack";
      const messageSettings = message.settings;

      handleSaveContextPack({
        name,
        scope: state.activeSession.workspace ? "workspace" : "global",
        instructions: "",
        prompt,
        contextAttachments,
        variables: extractSmartContextPackVariables(prompt),
        triggerPhrases: [],
        triggerPathPatterns: [],
        provider: messageSettings?.provider ?? state.activeSession.provider,
        model: messageSettings?.model ?? state.activeSession.model,
        mode: messageSettings?.mode ?? activeRunMode,
        reasoning: messageSettings?.reasoning ?? activeReasoning,
        promptEnhancementMode:
          messageSettings?.promptEnhancementMode ?? promptEnhancementMode,
        interviewEnabled:
          messageSettings?.interviewEnabled ?? chatInterviewEnabled,
        sessionMemoryEnabled:
          messageSettings?.sessionMemoryEnabled ??
          state.activeSession.sessionMemoryEnabled,
        useGlobalMemory:
          messageSettings?.useGlobalMemory ??
          state.activeSession.useGlobalMemory,
        uiControlEnabled:
          messageSettings?.uiControlEnabled ??
          state.activeSession.uiControlEnabled,
      });
    },
    [
      activeReasoning,
      activeRunMode,
      chatInterviewEnabled,
      handleSaveContextPack,
      promptEnhancementMode,
      state.activeSession.model,
      state.activeSession.provider,
      state.activeSession.sessionMemoryEnabled,
      state.activeSession.uiControlEnabled,
      state.activeSession.useGlobalMemory,
      state.activeSession.workspace,
    ],
  );

  const handleStartMessageEdit = useCallback(
    (message: ChatSessionMessage): void => {
      if (message.role !== "user" || message.taskAction) {
        return;
      }

      const sourceSession = shellStateRef.current.sessions.find((session) =>
        session.messages.some((entry) => entry.id === message.id),
      );

      if (
        !sourceSession ||
        getSessionOverviewStatus(sourceSession) === "running" ||
        promptEnhancementPendingTasks.some(
          (pending) => pending.sessionId === sourceSession.id,
        )
      ) {
        return;
      }

      const settings = getSessionMessageSettingsForReplay(
        message,
        sourceSession,
      );
      const content =
        settings.promptEnhancementMode !== "off"
          ? (message.promptEnhancement?.originalContent ??
            getRenderedMessageContent(message))
          : getRenderedMessageContent(message);

      if (!content.trim()) {
        return;
      }

      const contextAttachments = (message.contextAttachments ?? []).map(
        (attachment) => ({ ...attachment }),
      );
      const sessionWithSettings = applySessionMessageSettings(
        sourceSession,
        settings,
      );
      const currentEdit = activeMessageEditRef.current;

      if (currentEdit) {
        invalidateAttachmentMutation(`message-edit:${currentEdit.messageId}`);
      }

      setMessageEdit({
        messageId: message.id,
        sourceSessionId: sourceSession.id,
        startedAt: Date.now(),
        session: {
          ...sessionWithSettings,
          draft: content,
          draftContextAttachments: contextAttachments,
        },
        promptEnhancementMode: settings.promptEnhancementMode,
        interviewEnabled: settings.interviewEnabled,
      });
    },
    [invalidateAttachmentMutation, promptEnhancementPendingTasks],
  );

  useEffect(() => {
    if (!messageEdit) {
      return;
    }

    const sourceSession = state.shellState.sessions.find(
      (session) => session.id === messageEdit.sourceSessionId,
    );

    if (
      state.activeSession.id !== messageEdit.sourceSessionId ||
      !sourceSession?.messages.some(
        (message) => message.id === messageEdit.messageId,
      )
    ) {
      closeMessageEdit(messageEdit.messageId);
    }
  }, [
    closeMessageEdit,
    messageEdit,
    state.activeSession.id,
    state.shellState.sessions,
  ]);

  const handleRemoveContextAttachment = useCallback(
    (target: FileDropTarget, attachmentId: string): void => {
      if (target === "quick-task") {
        const mutationKey = "quick-task";
        attachmentMutationVersionsRef.current.set(
          mutationKey,
          (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
        );
        setQuickTaskContextAttachments((attachments) =>
          attachments.filter((attachment) => attachment.id !== attachmentId),
        );
        return;
      }

      const currentEdit = activeMessageEditRef.current;

      if (currentEdit) {
        const mutationKey = `message-edit:${currentEdit.messageId}`;
        attachmentMutationVersionsRef.current.set(
          mutationKey,
          (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
        );
        updateMessageEditSession((session) => ({
          ...session,
          draftContextAttachments: session.draftContextAttachments.filter(
            (attachment) => attachment.id !== attachmentId,
          ),
          updatedAt: Date.now(),
        }));
        return;
      }

      const targetSessionId = activeSessionIdRef.current;
      const mutationKey = `session:${targetSessionId}`;
      attachmentMutationVersionsRef.current.set(
        mutationKey,
        (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
      );
      composerState.commitHistoryPreview();
      state.updateSessionById(targetSessionId, (session) => {
        const updatedAt = Date.now();

        return {
          ...session,
          draftContextAttachments: session.draftContextAttachments.filter(
            (attachment) => attachment.id !== attachmentId,
          ),
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [
      composerState.commitHistoryPreview,
      state.updateSessionById,
      updateMessageEditSession,
    ],
  );

  const handleClearContextAttachments = useCallback(
    (target: FileDropTarget): void => {
      if (target === "quick-task") {
        const mutationKey = "quick-task";
        attachmentMutationVersionsRef.current.set(
          mutationKey,
          (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
        );
        setQuickTaskContextAttachments([]);
        return;
      }

      const currentEdit = activeMessageEditRef.current;

      if (currentEdit) {
        const mutationKey = `message-edit:${currentEdit.messageId}`;
        attachmentMutationVersionsRef.current.set(
          mutationKey,
          (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
        );
        updateMessageEditSession((session) => ({
          ...session,
          draftContextAttachments: [],
          updatedAt: Date.now(),
        }));
        return;
      }

      const targetSessionId = activeSessionIdRef.current;
      const mutationKey = `session:${targetSessionId}`;
      attachmentMutationVersionsRef.current.set(
        mutationKey,
        (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
      );
      composerState.commitHistoryPreview();
      state.updateSessionById(targetSessionId, (session) => {
        if (session.draftContextAttachments.length === 0) {
          return session;
        }

        const updatedAt = Date.now();

        return {
          ...session,
          draftContextAttachments: [],
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [
      composerState.commitHistoryPreview,
      state.updateSessionById,
      updateMessageEditSession,
    ],
  );

  const fileDrop = useSessionFileDrops({
    fileDropTarget: options.fileDropTarget,
    isDesktop,
    onAttachPaths: handleAttachPaths,
    onAttachReferences: handleAttachReferences,
    onAppendText: handleAppendDroppedText,
    onAttachImageFiles: handlePasteContextImages,
  });

  const clearSessionComposerInput = useCallback(
    (
      sessionId: string,
      expectedComposer?: ComposerClearGuard,
    ): ComposerClearGuard | null => {
      let clearedComposer: ComposerClearGuard | null = null;

      if (sessionId === state.activeSession.id) {
        composerState.resetDraftHistoryState();
      }

      state.updateSessionById(sessionId, (session) => {
        if (
          expectedComposer &&
          !isComposerClearGuardCurrent(session, expectedComposer)
        ) {
          return session;
        }

        if (
          session.draft.length === 0 &&
          session.draftContextAttachments.length === 0
        ) {
          clearedComposer = createComposerClearGuard(session);
          return resetTemporaryContextPackSettings(session);
        }

        const updatedAt = Date.now();
        const nextSession: ChatSessionRecord = {
          ...resetTemporaryContextPackSettings(session),
          draft: "",
          draftContextAttachments: [],
          draftUpdatedAt: updatedAt,
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };

        clearedComposer = createComposerClearGuard(nextSession);
        return nextSession;
      });

      if (clearedComposer) {
        const clearedSession = state.getSessionById(sessionId);

        if (clearedSession) {
          clearedComposer = createComposerClearGuard(clearedSession);
        }
        invalidateAttachmentMutation(`session:${sessionId}`);
      }

      return clearedComposer;
    },
    [
      composerState.resetDraftHistoryState,
      state.getSessionById,
      invalidateAttachmentMutation,
      state.activeSession.id,
      state.updateSessionById,
    ],
  );

  const restoreSessionComposerInput = useCallback(
    (input: {
      sessionId: string;
      prompt: string;
      contextAttachments: ChatSessionContextAttachment[];
      composerClearGuard: ComposerClearGuard;
    }): void => {
      state.updateSessionById(input.sessionId, (session) => {
        if (!isComposerClearGuardCurrent(session, input.composerClearGuard)) {
          return session;
        }

        const updatedAt = Date.now();

        return {
          ...session,
          draft: input.prompt,
          draftContextAttachments: input.contextAttachments.map(
            (attachment) => ({ ...attachment }),
          ),
          draftUpdatedAt: updatedAt,
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [state.updateSessionById],
  );

  const restorePromptEnhancementComposer = useCallback(
    (pending: PromptEnhancementPendingState): void => {
      state.updateSessionById(pending.sessionId, (session) => {
        const nextMessages = session.messages.filter(
          (message) => getMessageTaskId(message) !== pending.taskId,
        );
        const shouldRestoreComposer = Boolean(
          pending.composerClearGuard &&
          isComposerClearGuardCurrent(session, pending.composerClearGuard),
        );

        if (
          nextMessages.length === session.messages.length &&
          !shouldRestoreComposer
        ) {
          return session;
        }

        const updatedAt = Date.now();

        return applySessionMessageLimit({
          ...session,
          messages: nextMessages,
          ...(shouldRestoreComposer
            ? {
                draft: pending.prompt,
                draftContextAttachments: pending.contextAttachments.map(
                  (attachment) => ({ ...attachment }),
                ),
              }
            : {}),
          ...(shouldRestoreComposer
            ? {
                draftUpdatedAt: updatedAt,
                draftAttachmentsUpdatedAt: updatedAt,
              }
            : {}),
          updatedAt,
        });
      });
    },
    [applySessionMessageLimit, state.updateSessionById],
  );

  const updateQueuedMessageStatus = useCallback(
    (
      messageId: string,
      status: ChatSessionQueuedMessage["status"],
      failureMessage?: string,
    ): void => {
      const normalizedFailureMessage = failureMessage?.trim();

      updateQueuedSessionMessages((current) =>
        current.map((message) => {
          if (
            message.id !== messageId ||
            (message.status === status &&
              message.failureMessage === normalizedFailureMessage)
          ) {
            return message;
          }

          const updatedAt = Date.now();
          return setQueuedMessageStatus(
            message,
            status,
            updatedAt,
            normalizedFailureMessage,
          );
        }),
      );
    },
    [updateQueuedSessionMessages],
  );

  const markQueuedMessagePromptEnhancementFailed = useCallback(
    (messageId: string, cancelled: boolean): void => {
      updateQueuedMessageStatus(
        messageId,
        "failed",
        cancelled ? "Enhancement cancelled." : "Enhancement failed.",
      );
    },
    [updateQueuedMessageStatus],
  );

  const rebindQueuedPromptEnhancementFollowers = useCallback(
    (
      sessionId: string,
      promptEnhancementTaskId: string,
      taskId: string,
    ): void => {
      updateQueuedSessionMessages((current) =>
        current.map((message) => {
          if (
            message.sessionId !== sessionId ||
            message.blockedByTaskId !== promptEnhancementTaskId
          ) {
            return message;
          }

          const updatedAt = Date.now();

          return {
            ...message,
            blockedByTaskId: taskId,
            blockerUpdatedAt: updatedAt,
            updatedAt,
          };
        }),
      );
    },
    [updateQueuedSessionMessages],
  );

  const failQueuedPromptEnhancementFollowers = useCallback(
    (sessionId: string, promptEnhancementTaskId: string): void => {
      updateQueuedSessionMessages((current) =>
        current.map((message) => {
          if (
            message.sessionId !== sessionId ||
            message.blockedByTaskId !== promptEnhancementTaskId
          ) {
            return message;
          }

          const updatedAt = Date.now();
          const nextMessage = {
            ...message,
            blockerUpdatedAt: updatedAt,
          };

          delete nextMessage.blockedByTaskId;

          return setQueuedMessageStatus(
            nextMessage,
            "failed",
            updatedAt,
            "The request ahead of this one did not start.",
          );
        }),
      );
    },
    [updateQueuedSessionMessages],
  );

  const showPromptEnhancementSessionPlaceholder = useCallback(
    (pending: PromptEnhancementPendingState): void => {
      state.updateSessionById(pending.sessionId, (session) => {
        if (
          session.messages.some(
            (message) => getMessageTaskId(message) === pending.taskId,
          )
        ) {
          return session;
        }

        return applySessionMessageLimit({
          ...session,
          updatedAt: pending.startedAt,
          messages: [
            ...session.messages,
            ...createPromptEnhancementSessionMessages(pending),
          ],
        });
      });
    },
    [applySessionMessageLimit, state.updateSessionById],
  );

  const removePromptEnhancementSessionPlaceholder = useCallback(
    (pending: PromptEnhancementPendingState): void => {
      state.updateSessionById(pending.sessionId, (session) => {
        const nextMessages = session.messages.filter(
          (message) => getMessageTaskId(message) !== pending.taskId,
        );

        if (nextMessages.length === session.messages.length) {
          return session;
        }

        return applySessionMessageLimit({
          ...session,
          updatedAt: Date.now(),
          messages: nextMessages,
        });
      });
    },
    [applySessionMessageLimit, state.updateSessionById],
  );

  const taskSubmission = useSessionTaskSubmission({
    state,
    runtime,
    voice,
    uiControlAvailability,
    aiContextMessageLimit,
    activeDesktopTasksRef,
    unsettledDesktopTasksRef,
    ignoredDesktopTaskIdsRef,
    progressRoutesRef: desktopTaskProgressRoutesRef,
    applySessionMessageLimit,
    updateThinkingTrace,
    onComposerCleared: (sessionId) =>
      invalidateAttachmentMutation(`session:${sessionId}`),
    onSessionOperationConflict: (submission) =>
      sessionOperationConflictHandlerRef.current(submission),
  });

  const enhancePromptForSubmission = useCallback(
    async (
      submission: Extract<
        ChatInputNeededSubmission,
        { kind: "active-session" }
      >,
      prompt: string,
      placement: PromptEnhancementPendingPlacement,
      queuedMessage?: ChatSessionQueuedMessage,
    ): Promise<PromptEnhancementResult> => {
      const normalizedPrompt = prompt.trim();
      const enhancementMode = submission.promptEnhancementMode;

      if (!normalizedPrompt || enhancementMode === "off") {
        return { task: normalizedPrompt, taskId: null };
      }

      if (
        enhancementMode === "web-search" &&
        !promptEnhancementWebSearchAvailable
      ) {
        const error = PROMPT_ENHANCEMENT_WEB_SEARCH_UNAVAILABLE_REASON;
        setPromptEnhancementStatus({
          sessionId: submission.sessionSnapshot.id,
          tone: "error",
          text: error,
        });
        throw new Error(error);
      }

      const activeMode = enhancementMode as ActivePromptEnhancementMode;
      const taskId = queuedMessage?.promptEnhancementAttempt
        ? getExecutionAttemptTaskId(
            queuedMessage.promptEnhancementAttempt.execution,
          )
        : `${PROMPT_ENHANCEMENT_TASK_ID_PREFIX}${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 8)}`;
      const sessionSnapshot = submission.sessionSnapshot;
      const targetMessageId = submission.conversationCutoffMessageId?.trim();

      if (placement === "edit-composer" && !targetMessageId) {
        throw new Error(
          "Edited-message enhancement requires a target message.",
        );
      }

      const pending: PromptEnhancementPendingState = {
        taskId,
        sessionId: sessionSnapshot.id,
        mode: activeMode,
        prompt: normalizedPrompt,
        contextAttachments: submission.contextAttachments.map((attachment) => ({
          ...attachment,
        })),
        placement,
        startedAt: Date.now(),
        ownerLaunchId:
          shellStateRef.current.lastRecoveredLaunchId ?? "pending-launch",
        ownerWindowId: chatOperationWindowId,
        ownerInstanceId: chatOperationInstanceId,
        abortController: new AbortController(),
        ...(targetMessageId ? { targetMessageId } : {}),
      };
      const imagePaths = getImageAttachmentPaths(submission.contextAttachments);
      promptEnhancementAbortControllersRef.current.add(pending.abortController);

      setPromptEnhancementStatus(null);
      setPromptEnhancementPreview((current) =>
        current?.sessionId === sessionSnapshot.id ? null : current,
      );
      setPromptEnhancementPendingTasks((current) => [...current, pending]);
      desktopTaskProgressRoutesRef.current.set(taskId, {});
      activeDesktopTasksRef.current.set(taskId, sessionSnapshot.id);
      activePromptEnhancementInputsRef.current.set(taskId, normalizedPrompt);

      if (placement === "message" && !submission.conversationCutoffMessageId) {
        const clearedComposer = clearSessionComposerInput(
          sessionSnapshot.id,
          submission.composerClearGuard,
        );

        if (clearedComposer) {
          pending.composerClearGuard = clearedComposer;
          submission.composerClearGuard = clearedComposer;
        }
      }

      showPromptEnhancementSessionPlaceholder(pending);

      try {
        await state.flushPersistence();
        const operationOwned = shellStateRef.current.sessions.some(
          (session) =>
            session.id === sessionSnapshot.id &&
            session.messages.some(
              (message) =>
                isTransientChatOperationMessage(message) &&
                getMessageTaskId(message) === taskId,
            ),
        );
        if (!operationOwned) {
          throw new Error(
            "The session was deleted before prompt enhancement started.",
          );
        }

        const enhancedPrompt = await runPromptEnhancement({
          taskId,
          task: createPromptEnhancementTask({
            mode: activeMode,
            prompt: normalizedPrompt,
            contextAttachments: submission.contextAttachments,
          }),
          previousAttempt: queuedMessage?.promptEnhancementAttempt,
          signal: pending.abortController.signal,
          getSettings: () => retrySettingsRef.current,
          assertActive: () => {
            const currentSession = state.getSessionById(pending.sessionId);
            const currentQueuedMessage = queuedMessage
              ? shellStateRef.current.queuedSessionMessages.find(
                  (message) => message.id === queuedMessage.id,
                )
              : undefined;
            if (
              ignoredDesktopTaskIdsRef.current.has(pending.taskId) ||
              !isPromptEnhancementCurrent({
                session: currentSession,
                taskId: pending.taskId,
                targetMessageId: pending.targetMessageId,
                queuedMessage,
                currentQueuedMessage,
              })
            ) {
              throw new PromptEnhancementCancellationError(pending.taskId);
            }
          },
          persist: async (attempt) => {
            const previousTaskId = pending.taskId;
            const nextTaskId = getExecutionAttemptTaskId(attempt.execution);
            state.applyShellState((current) =>
              updatePromptEnhancementAttempt(current, {
                sessionId: pending.sessionId,
                taskId: previousTaskId,
                attempt,
                queuedMessage,
              }),
            );
            if (nextTaskId !== previousTaskId) {
              activeDesktopTasksRef.current.delete(previousTaskId);
              activePromptEnhancementInputsRef.current.delete(previousTaskId);
              desktopTaskProgressRoutesRef.current.delete(previousTaskId);
              activeDesktopTasksRef.current.set(nextTaskId, pending.sessionId);
              activePromptEnhancementInputsRef.current.set(
                nextTaskId,
                pending.prompt,
              );
              desktopTaskProgressRoutesRef.current.set(nextTaskId, {});
              pending.taskId = nextTaskId;
              setPromptEnhancementPendingTasks((tasks) =>
                tasks.map((entry) =>
                  entry.taskId === previousTaskId || entry === pending
                    ? { ...pending }
                    : entry,
                ),
              );
            }
            await state.flushPersistence();
          },
          run: (task, attemptTaskId) =>
            runInternalDesktopTask(sessionSnapshot.workspace, task, {
              conversationContext: createConversationContextFromSession(
                sessionSnapshot,
                runtime.userMemorySettings.globalEnabled,
                uiControlAvailability,
                aiContextMessageLimit,
                runtime.runtimeSnapshot?.workspaceMemoryEnabled ??
                  runtime.userMemorySettings.workspaceDefaultEnabled !== false,
              ),
              mode: "ask",
              ...(imagePaths.length > 0 ? { imagePaths } : {}),
              sessionId: sessionSnapshot.id,
              taskId: attemptTaskId,
              operationKind: "prompt-enhancement",
            }),
        });

        setPromptEnhancementStatus(null);

        return { task: enhancedPrompt, taskId: pending.taskId };
      } catch (error) {
        const message = getPromptEnhancementErrorMessage(error);
        const wasCancelled = isPromptEnhancementCancellation(
          error,
          pending.taskId,
          ignoredDesktopTaskIdsRef.current,
        );

        if (placement === "message") {
          removePromptEnhancementSessionPlaceholder(pending);
          restorePromptEnhancementComposer(pending);
        }

        failQueuedPromptEnhancementFollowers(pending.sessionId, pending.taskId);

        setPromptEnhancementStatus(
          wasCancelled
            ? null
            : {
                sessionId: pending.sessionId,
                tone: "error",
                text: `Prompt enhancement failed: ${message}`,
              },
        );
        throw error instanceof Error ? error : new Error(message);
      } finally {
        activeDesktopTasksRef.current.delete(pending.taskId);
        activePromptEnhancementInputsRef.current.delete(pending.taskId);
        desktopTaskProgressRoutesRef.current.delete(pending.taskId);
        ignoredDesktopTaskIdsRef.current.delete(pending.taskId);
        promptEnhancementAbortControllersRef.current.delete(
          pending.abortController,
        );
        removePromptEnhancementSessionPlaceholder(pending);
        setPromptEnhancementPendingTasks((current) =>
          current.filter((entry) => entry.taskId !== pending.taskId),
        );
      }
    },
    [
      aiContextMessageLimit,
      chatOperationInstanceId,
      chatOperationWindowId,
      clearSessionComposerInput,
      failQueuedPromptEnhancementFollowers,
      promptEnhancementWebSearchAvailable,
      removePromptEnhancementSessionPlaceholder,
      restorePromptEnhancementComposer,
      runtime.userMemorySettings.globalEnabled,
      showPromptEnhancementSessionPlaceholder,
      state.flushPersistence,
      state.getSessionById,
      state.applyShellState,
      uiControlAvailability,
    ],
  );

  const requestChatInputNeededValues = useCallback(
    (
      submission: ChatInputNeededSubmission,
      rememberedValues: Record<string, string> = {},
    ): boolean => {
      const placeholders = extractChatInputNeededPlaceholders(
        submission.task,
      ).filter(
        (placeholder) => rememberedValues[placeholder.lookupKey] === undefined,
      );

      if (placeholders.length === 0) {
        return false;
      }

      setChatInputNeeded({ submission, placeholders, rememberedValues });

      return true;
    },
    [],
  );

  const queueActiveSessionMessage = useCallback(
    (
      placement: "front" | "back",
      input?: {
        sessionId: string;
        task: string;
        messageSettings?: ChatSessionMessageSettings;
        goalObjective?: string;
        visibleMessageContent?: string;
        promptHistoryContent?: string;
        reference?: ChatSessionMessageReference;
        promptEnhancement?: ChatSessionMessagePromptEnhancement;
        promptEnhancementRequest?: ChatSessionQueuedPromptEnhancementRequest;
        blockedByTaskId?: string;
        contextAttachments: ChatSessionContextAttachment[];
        composerClearGuard?: ComposerClearGuard;
        clearComposer?: boolean;
      },
    ): ChatSessionQueuedMessage | null => {
      const task = (input?.task ?? state.activeSession.draft).trim();
      const sessionId = input?.sessionId ?? state.activeSession.id;
      const targetSession = shellStateRef.current.sessions.find(
        (session) => session.id === sessionId,
      );
      const contextAttachments = (
        input?.contextAttachments ?? state.activeSession.draftContextAttachments
      ).map((attachment) => ({ ...attachment }));
      const blockedByTaskId =
        input?.blockedByTaskId ??
        (targetSession ? getLatestRunningTaskId(targetSession) : null) ??
        getActiveDesktopTaskIdForSession(sessionId) ??
        getUnsettledDesktopTaskIdForSession(sessionId);
      const hasUnsupportedImage = Boolean(
        targetSession &&
        getImageAttachmentPaths(contextAttachments).length > 0 &&
        !modelSupportsImageInput(targetSession.provider, targetSession.model),
      );

      if (!task || !targetSession || hasUnsupportedImage) {
        return null;
      }

      const now = Date.now();
      const sessionOrderRanks = shellStateRef.current.queuedSessionMessages
        .filter((message) => message.sessionId === sessionId)
        .map((message) => message.orderRank);
      const orderRank =
        placement === "front"
          ? Math.min(0, ...sessionOrderRanks) - 1
          : Math.max(-1, ...sessionOrderRanks) + 1;
      const queuedMessage: ChatSessionQueuedMessage = {
        id: crypto.randomUUID(),
        sessionId,
        task,
        ...(input?.messageSettings
          ? { settings: input.messageSettings }
          : targetSession.temporaryPackSettings
            ? {
                settings: createSessionMessageSettings(
                  targetSession,
                  targetSession.temporaryPackSettings.promptEnhancementMode,
                  targetSession.temporaryPackSettings.interviewEnabled,
                ),
              }
            : {}),
        ...(input?.goalObjective ? { goalObjective: input.goalObjective } : {}),
        ...(input?.visibleMessageContent?.trim()
          ? { visibleMessageContent: input.visibleMessageContent.trim() }
          : {}),
        ...(input?.promptHistoryContent?.trim()
          ? { promptHistoryContent: input.promptHistoryContent.trim() }
          : {}),
        ...(input?.reference ? { reference: input.reference } : {}),
        ...(input?.promptEnhancement
          ? { promptEnhancement: input.promptEnhancement }
          : {}),
        ...(input?.promptEnhancementRequest
          ? { promptEnhancementRequest: input.promptEnhancementRequest }
          : {}),
        ...(blockedByTaskId ? { blockedByTaskId } : {}),
        contextAttachments,
        contentUpdatedAt: now,
        attachmentsUpdatedAt: now,
        attachmentTombstones: {},
        blockerUpdatedAt: now,
        orderRank,
        orderUpdatedAt: now,
        status: "queued",
        statusUpdatedAt: now,
        createdAt: now,
        updatedAt: now,
      };

      updateQueuedSessionMessages((current) =>
        placement === "front"
          ? [queuedMessage, ...current]
          : [...current, queuedMessage],
      );
      if (input?.clearComposer !== false) {
        clearSessionComposerInput(
          queuedMessage.sessionId,
          input?.composerClearGuard,
        );
      }

      return queuedMessage;
    },
    [
      clearSessionComposerInput,
      getActiveDesktopTaskIdForSession,
      getUnsettledDesktopTaskIdForSession,
      state.activeSession,
      updateQueuedSessionMessages,
    ],
  );

  const handleSessionOperationConflict = useCallback(
    (submission: SessionOperationConflictSubmission): boolean => {
      const { activeTaskId, queuedMessageRecovery, ...queuedSubmission } =
        submission;

      if (queuedMessageRecovery) {
        const updatedAt = Date.now();
        const recoveredQueuedMessage = createConflictedQueuedMessageRecovery(
          {
            ...queuedMessageRecovery,
            contextAttachments: queuedSubmission.contextAttachments.map(
              (attachment) => ({ ...attachment }),
            ),
          },
          crypto.randomUUID(),
          activeTaskId,
          updatedAt,
        );

        updateQueuedSessionMessages((current) => [
          ...current,
          recoveredQueuedMessage,
        ]);
        activeDesktopTasksRef.current.set(activeTaskId, submission.sessionId);
        return true;
      }

      const queuedMessage = queueActiveSessionMessage("back", {
        ...queuedSubmission,
        blockedByTaskId: activeTaskId,
        clearComposer: false,
      });

      if (!queuedMessage) {
        return false;
      }

      activeDesktopTasksRef.current.set(activeTaskId, submission.sessionId);
      return true;
    },
    [queueActiveSessionMessage, updateQueuedSessionMessages],
  );
  sessionOperationConflictHandlerRef.current = handleSessionOperationConflict;

  useEffect(() => {
    if (!blockedQueuedTaskIdsSignature) {
      return;
    }

    let disposed = false;
    let reconcileInFlight = false;

    const reconcileSessionOperationConflicts = async (): Promise<void> => {
      if (disposed || reconcileInFlight) {
        return;
      }

      reconcileInFlight = true;

      try {
        const activeTasks = await loadActiveDesktopTasks();

        if (disposed || activeTasks === null) {
          return;
        }

        const activeTaskIds = new Set(activeTasks.map((task) => task.id));
        const blockedMessages =
          shellStateRef.current.queuedSessionMessages.filter(
            (message) => message.blockedByTaskId,
          );

        for (const blockedMessage of blockedMessages) {
          const taskId = blockedMessage.blockedByTaskId;

          if (!taskId) {
            continue;
          }

          if (activeTaskIds.has(taskId)) {
            activeDesktopTasksRef.current.set(taskId, blockedMessage.sessionId);
            continue;
          }

          if (
            !activePromptEnhancementInputsRef.current.has(taskId) &&
            activeDesktopTasksRef.current.get(taskId) ===
              blockedMessage.sessionId
          ) {
            activeDesktopTasksRef.current.delete(taskId);
          }
        }
      } finally {
        reconcileInFlight = false;
      }
    };

    void reconcileSessionOperationConflicts();
    const intervalId = window.setInterval(() => {
      void reconcileSessionOperationConflicts();
    }, 2_000);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
    };
  }, [blockedQueuedTaskIdsSignature]);

  const dispatchNextQueuedMessageForSession = useCallback(
    (session: ChatSessionRecord): void => {
      const stopQueueOnFailure = retrySettingsRef.current.stopQueueOnFailure;
      const nextQueuedMessage = findQueuedHead(
        queuedSessionMessages,
        session.id,
        stopQueueOnFailure,
      );

      if (
        !nextQueuedMessage ||
        nextQueuedMessage.status === "failed" ||
        !canDispatchQueuedMessage(
          nextQueuedMessage,
          session,
          getUnsettledDesktopTaskIdForSession(session.id),
        ) ||
        dispatchingQueuedMessageIds.has(nextQueuedMessage.id)
      ) {
        return;
      }

      dispatchingQueuedMessageIds.add(nextQueuedMessage.id);
      void beginCrossWindowOperation(`queued-message:${nextQueuedMessage.id}`)
        .then(async (lease) => {
          if (!lease) {
            return;
          }

          let promptEnhancementTaskId: string | null = null;

          try {
            const queuedMessageAtDispatch =
              shellStateRef.current.queuedSessionMessages.find(
                (message) => message.id === nextQueuedMessage.id,
              );
            let latestSession = state.getSessionById(session.id);
            const queuedHeadAtDispatch = findQueuedHead(
              shellStateRef.current.queuedSessionMessages,
              session.id,
              stopQueueOnFailure,
            );

            if (
              !queuedMessageAtDispatch ||
              !latestSession ||
              queuedHeadAtDispatch?.id !== queuedMessageAtDispatch.id ||
              queuedMessageAtDispatch.status === "failed" ||
              !canDispatchQueuedMessage(
                queuedMessageAtDispatch,
                latestSession,
                getUnsettledDesktopTaskIdForSession(latestSession.id),
              ) ||
              getSessionOverviewStatus(latestSession) === "running"
            ) {
              await releaseCrossWindowOperation(lease);
              return;
            }

            latestSession = resetTemporaryContextPackSettings(latestSession);
            if (queuedMessageAtDispatch.settings) {
              latestSession = applySessionMessageSettings(
                latestSession,
                queuedMessageAtDispatch.settings,
              );
            }
            const promptEnhancementRequest =
              queuedMessageAtDispatch.promptEnhancementRequest;
            let enhancedPrompt: string | undefined;

            if (promptEnhancementRequest) {
              updateQueuedMessageStatus(
                queuedMessageAtDispatch.id,
                "enhancing",
              );

              try {
                const enhancement = await enhancePromptForSubmission(
                  {
                    kind: "active-session",
                    sessionSnapshot: latestSession,
                    task: queuedMessageAtDispatch.task,
                    contextAttachments:
                      queuedMessageAtDispatch.contextAttachments.map(
                        (attachment) => ({ ...attachment }),
                      ),
                    runningAction: null,
                    composerClearGuard: createComposerClearGuard(latestSession),
                    messageSettings: createSessionMessageSettings(
                      latestSession,
                      promptEnhancementRequest.mode,
                      false,
                      queuedMessageAtDispatch.goalObjective,
                    ),
                    promptEnhancementMode: promptEnhancementRequest.mode,
                    iterationMode: DEFAULT_REQUEST_ITERATION_MODE,
                    interviewEnabled: false,
                  },
                  queuedMessageAtDispatch.task,
                  "queued-message",
                  queuedMessageAtDispatch,
                );
                enhancedPrompt = enhancement.task;
                promptEnhancementTaskId = enhancement.taskId;
              } catch (error) {
                const failedQueuedMessage =
                  shellStateRef.current.queuedSessionMessages.find(
                    (message) => message.id === queuedMessageAtDispatch.id,
                  );

                if (
                  failedQueuedMessage &&
                  isQueuedPromptEnhancementInputCurrent(
                    queuedMessageAtDispatch,
                    failedQueuedMessage,
                  )
                ) {
                  markQueuedMessagePromptEnhancementFailed(
                    failedQueuedMessage.id,
                    error instanceof PromptEnhancementCancellationError,
                  );
                  await releaseCrossWindowOperation(lease);
                } else {
                  await releaseCrossWindowOperation(lease);
                }
                return;
              }
            }

            const refreshedQueuedMessage =
              shellStateRef.current.queuedSessionMessages.find(
                (message) => message.id === queuedMessageAtDispatch.id,
              );
            const refreshedSession = state.getSessionById(session.id);
            const refreshedQueuedHead = findQueuedHead(
              shellStateRef.current.queuedSessionMessages,
              session.id,
              stopQueueOnFailure,
            );

            if (
              !refreshedQueuedMessage ||
              !refreshedSession ||
              !isQueuedPromptEnhancementInputCurrent(
                queuedMessageAtDispatch,
                refreshedQueuedMessage,
              )
            ) {
              if (promptEnhancementTaskId) {
                failQueuedPromptEnhancementFollowers(
                  latestSession.id,
                  promptEnhancementTaskId,
                );
              }
              await releaseCrossWindowOperation(lease);
              return;
            }

            const dispatchAttempt = createQueuedMessageDispatchAttempt(
              refreshedQueuedMessage,
              enhancedPrompt,
              Date.now(),
            );
            let dispatchAttemptStored = false;

            updateQueuedSessionMessages((current) => {
              const updatedMessages = current.map((message) => {
                if (
                  message.id !== refreshedQueuedMessage.id ||
                  !isQueuedPromptEnhancementInputCurrent(
                    refreshedQueuedMessage,
                    message,
                  )
                ) {
                  return message;
                }

                dispatchAttemptStored = true;
                return dispatchAttempt.message;
              });

              return dispatchAttemptStored && enhancedPrompt !== undefined
                ? applyEnhancedPromptToQueuedRequestIterations(
                    updatedMessages,
                    refreshedQueuedMessage,
                    dispatchAttempt.prompt.task,
                    dispatchAttempt.message.contentUpdatedAt,
                  )
                : updatedMessages;
            });

            if (!dispatchAttemptStored) {
              if (promptEnhancementTaskId) {
                failQueuedPromptEnhancementFollowers(
                  latestSession.id,
                  promptEnhancementTaskId,
                );
              }
              await releaseCrossWindowOperation(lease);
              return;
            }

            const canStartDispatch = canStartQueuedMessageDispatch(
              dispatchAttempt.message,
              refreshedQueuedHead?.id,
              refreshedSession,
              getUnsettledDesktopTaskIdForSession(refreshedSession.id),
            );

            if (!canStartDispatch) {
              updateQueuedMessageStatus(dispatchAttempt.message.id, "queued");
              if (promptEnhancementTaskId) {
                failQueuedPromptEnhancementFollowers(
                  refreshedSession.id,
                  promptEnhancementTaskId,
                );
              }
              await releaseCrossWindowOperation(lease);
              return;
            }

            const queuedMessageToSubmit = dispatchAttempt.message;
            const dispatchPrompt = dispatchAttempt.prompt;
            latestSession = resetTemporaryContextPackSettings(refreshedSession);
            const promptEnhancementTaskIdForStartedTask =
              promptEnhancementTaskId;

            const didSubmit = taskSubmission.submitTaskToSession({
              sessionSnapshot: latestSession,
              taskId: `queued-${queuedMessageToSubmit.id}`,
              task: dispatchPrompt.task,
              contextAttachments: queuedMessageToSubmit.contextAttachments,
              clearDraft: false,
              activateSession: shouldActivateSubmittedSession(latestSession.id),
              visibleMessageContent: dispatchPrompt.visibleMessageContent,
              promptHistoryContent: dispatchPrompt.promptHistoryContent,
              ...(queuedMessageToSubmit.reference
                ? { reference: queuedMessageToSubmit.reference }
                : {}),
              ...(queuedMessageToSubmit.iteration
                ? { iteration: queuedMessageToSubmit.iteration }
                : {}),
              consumedQueuedMessageId: queuedMessageToSubmit.id,
              queuedMessageRecovery: queuedMessageToSubmit,
              ...(dispatchPrompt.promptEnhancement
                ? { promptEnhancement: dispatchPrompt.promptEnhancement }
                : {}),
              messageSettings:
                queuedMessageToSubmit.settings ??
                createSessionMessageSettings(
                  latestSession,
                  promptEnhancementRequest?.mode ?? "off",
                  false,
                  queuedMessageToSubmit.goalObjective,
                ),
              ...(promptEnhancementTaskIdForStartedTask
                ? {
                    onTaskStarted: (taskId: string) =>
                      rebindQueuedPromptEnhancementFollowers(
                        latestSession.id,
                        promptEnhancementTaskIdForStartedTask,
                        taskId,
                      ),
                  }
                : {}),
            });

            if (!didSubmit) {
              if (promptEnhancementTaskId) {
                failQueuedPromptEnhancementFollowers(
                  latestSession.id,
                  promptEnhancementTaskId,
                );
              }
              const currentSession = state.getSessionById(latestSession.id);
              updateQueuedMessageStatus(
                queuedMessageToSubmit.id,
                "failed",
                currentSession
                  ? "Task could not start."
                  : "The target session no longer exists.",
              );
              await releaseCrossWindowOperation(lease);
              return;
            }

            await state.flushPersistence();
            await completeCrossWindowOperation(lease);
          } catch (error) {
            updateQueuedMessageStatus(
              nextQueuedMessage.id,
              "failed",
              "Queue dispatch failed.",
            );
            if (promptEnhancementTaskId) {
              failQueuedPromptEnhancementFollowers(
                session.id,
                promptEnhancementTaskId,
              );
            }
            await releaseCrossWindowOperation(lease);
            throw error;
          }
        })
        .catch((error) => {
          console.error("Failed to dispatch queued message", error);
        })
        .finally(() => {
          dispatchingQueuedMessageIds.delete(nextQueuedMessage.id);
        });
    },
    [
      enhancePromptForSubmission,
      failQueuedPromptEnhancementFollowers,
      getUnsettledDesktopTaskIdForSession,
      markQueuedMessagePromptEnhancementFailed,
      queuedSessionMessages,
      rebindQueuedPromptEnhancementFollowers,
      shouldActivateSubmittedSession,
      state.getSessionById,
      taskSubmission,
      updateQueuedMessageStatus,
      updateQueuedSessionMessages,
    ],
  );

  const handleQueuePausedChange = useCallback(
    (sessionId: string, paused: boolean): void => {
      state.updateSessionById(sessionId, (session) =>
        setSessionQueuePaused(session, paused, Date.now()),
      );
    },
    [state.updateSessionById],
  );

  useAutomaticChatWork({
    ready: state.hasHydrated && runtime.userAgentLimitsSettingsLoaded,
    state,
    settings: runtime.userAgentLimitsSettings,
    getUnsettledTaskId: getUnsettledDesktopTaskIdForSession,
    dispatchQueued: dispatchNextQueuedMessageForSession,
    pauseQueue: (sessionId) => handleQueuePausedChange(sessionId, true),
    submit: taskSubmission.submitTaskToSession,
  });

  const shutdownWhenIdle = useShutdownWhenIdle({
    ready: state.hasHydrated && runtime.userAgentLimitsSettingsLoaded,
    state: state.shellState,
    settings: runtime.userAgentLimitsSettings,
    hasUnsettledWork: () =>
      unsettledDesktopTasksRef.current.size > 0 ||
      activeDesktopTasksRef.current.size > 0 ||
      dispatchingQueuedMessageIds.size > 0 ||
      activePromptEnhancementInputsRef.current.size > 0,
    flush: state.flushPersistence,
  });

  const handleQueuedMessageChange = useCallback(
    (messageId: string, content: string): void => {
      updateQueuedSessionMessages((current) =>
        current.map((message) => {
          if (message.id !== messageId || isQueuedMessageInProgress(message)) {
            return message;
          }

          const updatedAt = Date.now();
          const currentMessage = { ...message };
          delete currentMessage.promptEnhancement;
          delete currentMessage.failureMessage;

          const hasContent = Boolean(content.trim());

          return setQueuedMessageStatus(
            {
              ...currentMessage,
              task: content,
              visibleMessageContent: content,
              promptHistoryContent: content,
              contentUpdatedAt: updatedAt,
            },
            hasContent ? "queued" : "failed",
            updatedAt,
            hasContent ? undefined : "Enter a message or remove this item.",
          );
        }),
      );
    },
    [updateQueuedSessionMessages],
  );

  const handleQueuedMessageMove = useCallback(
    (messageId: string, direction: -1 | 1): void => {
      updateQueuedSessionMessages((current) => {
        const movingMessage = current.find(
          (message) => message.id === messageId,
        );

        if (
          !movingMessage ||
          isQueuedMessageInProgress(movingMessage) ||
          current.some(
            (message) =>
              message.sessionId === movingMessage.sessionId &&
              isQueuedMessageInProgress(message),
          )
        ) {
          return current;
        }

        const sessionMessages = sortQueuedMessages(
          current.filter(
            (message) => message.sessionId === movingMessage.sessionId,
          ),
        );

        return reorderQueuedMessagesWithinSession(
          current,
          messageId,
          getQueuedMessageStepTargetIndex(
            sessionMessages,
            messageId,
            direction,
          ),
        );
      });
    },
    [updateQueuedSessionMessages],
  );

  const handleQueuedMessageReorder = useCallback(
    (messageId: string, targetIndex: number): void => {
      updateQueuedSessionMessages((current) => {
        const message = current.find((entry) => entry.id === messageId);

        if (
          !message ||
          isQueuedMessageInProgress(message) ||
          current.some(
            (entry) =>
              entry.sessionId === message.sessionId &&
              isQueuedMessageInProgress(entry),
          )
        ) {
          return current;
        }

        return reorderQueuedMessagesWithinSession(
          current,
          messageId,
          targetIndex,
        );
      });
    },
    [updateQueuedSessionMessages],
  );

  const handleQueuedMessageRemove = useCallback(
    (messageId: string): void => {
      const mutationKey = `queued:${messageId}`;
      attachmentMutationVersionsRef.current.set(
        mutationKey,
        (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
      );
      updateQueuedSessionMessages((current) => {
        const message = current.find((entry) => entry.id === messageId);

        return message && !isQueuedMessageInProgress(message)
          ? current.filter((entry) => entry.id !== messageId)
          : current;
      });
    },
    [updateQueuedSessionMessages],
  );

  const handleQueuedMessageRetry = useCallback(
    (messageId: string): void => {
      updateQueuedSessionMessages((current) =>
        current.map((message) =>
          message.id === messageId && message.status === "failed"
            ? createQueuedMessageRetry(message, crypto.randomUUID(), Date.now())
            : message,
        ),
      );
    },
    [updateQueuedSessionMessages],
  );

  const handleAttachQueuedMessagePaths = useCallback(
    async (
      messageId: string,
      paths: string[],
      expectedMutationVersion?: number,
    ): Promise<void> => {
      const mutationKey = `queued:${messageId}`;
      const mutationVersion =
        expectedMutationVersion ??
        attachmentMutationVersionsRef.current.get(mutationKey) ??
        0;
      const resolution = await resolveDroppedPaths(paths);
      const attachments = resolution.entries.map(createContextAttachment);

      if (
        attachments.length === 0 ||
        (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) !==
          mutationVersion
      ) {
        return;
      }

      updateQueuedSessionMessages((current) =>
        current.map((message) =>
          message.id === messageId && !isQueuedMessageInProgress(message)
            ? (() => {
                const updatedAt = Date.now();
                return setQueuedMessageStatus(
                  {
                    ...message,
                    contextAttachments: mergeContextAttachments(
                      message.contextAttachments,
                      attachments,
                    ),
                    attachmentsUpdatedAt: updatedAt,
                  },
                  "queued",
                  updatedAt,
                );
              })()
            : message,
        ),
      );
    },
    [updateQueuedSessionMessages],
  );

  const handleSelectQueuedMessageAttachments = useCallback(
    async (
      messageId: string,
      selectionKind: AttachmentSelectionKind,
    ): Promise<void> => {
      const queuedMessage = queuedSessionMessages.find(
        (message) => message.id === messageId,
      );

      if (!queuedMessage) {
        return;
      }

      if (isQueuedMessageInProgress(queuedMessage)) {
        return;
      }

      const mutationKey = `queued:${messageId}`;
      const mutationVersion =
        attachmentMutationVersionsRef.current.get(mutationKey) ?? 0;

      const targetSession =
        state.shellState.sessions.find(
          (session) => session.id === queuedMessage.sessionId,
        ) ?? state.activeSession;
      const selectingFolders = selectionKind === "folders";
      const selectingImages = selectionKind === "images";

      if (
        selectingImages &&
        !modelSupportsImageInput(targetSession.provider, targetSession.model)
      ) {
        console.error(
          createImageInputUnsupportedModelMessage(
            targetSession.provider,
            targetSession.model,
          ),
        );
        return;
      }

      if (!isDesktop) {
        await handleAttachQueuedMessagePaths(
          messageId,
          [
            selectingFolders
              ? "/mock/context-folder"
              : selectingImages
                ? "/mock/screenshot.png"
                : "/mock/document.txt",
          ],
          mutationVersion,
        );
        return;
      }

      try {
        const selected = (await open({
          directory: selectingFolders,
          multiple: true,
          title: selectingFolders
            ? "Add Folders to Queued Message"
            : selectingImages
              ? "Add Images to Queued Message"
              : "Add Files to Queued Message",
          ...(selectingImages
            ? {
                filters: [
                  {
                    name: "Images",
                    extensions: getSupportedImageInputExtensions(
                      targetSession.provider,
                      targetSession.model,
                    ),
                  },
                ],
              }
            : {}),
        })) as DialogSelection;

        await handleAttachQueuedMessagePaths(
          messageId,
          normalizeDialogSelection(selected),
          mutationVersion,
        );
      } catch (error) {
        console.error("Failed to select queued message attachments", error);
      }
    },
    [
      handleAttachQueuedMessagePaths,
      isDesktop,
      queuedSessionMessages,
      state.activeSession,
      state.shellState.sessions,
    ],
  );

  const handlePasteQueuedMessageImages = useCallback(
    async (messageId: string, files: File[]): Promise<void> => {
      const queuedMessage = queuedSessionMessages.find(
        (message) => message.id === messageId,
      );

      if (!queuedMessage || isQueuedMessageInProgress(queuedMessage)) {
        return;
      }

      const mutationKey = `queued:${messageId}`;
      const mutationVersion =
        attachmentMutationVersionsRef.current.get(mutationKey) ?? 0;
      const targetSession =
        state.shellState.sessions.find(
          (session) => session.id === queuedMessage.sessionId,
        ) ?? state.activeSession;
      const paths = await saveSupportedClipboardImageFiles(
        files,
        targetSession.provider,
        targetSession.model,
      );

      if (paths.length === 0) {
        return;
      }

      await handleAttachQueuedMessagePaths(messageId, paths, mutationVersion);
    },
    [
      handleAttachQueuedMessagePaths,
      queuedSessionMessages,
      state.activeSession,
      state.shellState.sessions,
    ],
  );

  const handleQueuedMessageRemoveContextAttachment = useCallback(
    (messageId: string, attachmentId: string): void => {
      const mutationKey = `queued:${messageId}`;
      attachmentMutationVersionsRef.current.set(
        mutationKey,
        (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
      );
      updateQueuedSessionMessages((current) =>
        current.map((message) =>
          message.id === messageId && !isQueuedMessageInProgress(message)
            ? (() => {
                const updatedAt = Date.now();
                return setQueuedMessageStatus(
                  {
                    ...message,
                    contextAttachments: message.contextAttachments.filter(
                      (attachment) => attachment.id !== attachmentId,
                    ),
                    attachmentTombstones: {
                      ...message.attachmentTombstones,
                      [attachmentId]: updatedAt,
                    },
                    attachmentsUpdatedAt: updatedAt,
                  },
                  "queued",
                  updatedAt,
                );
              })()
            : message,
        ),
      );
    },
    [updateQueuedSessionMessages],
  );

  const handleQueuedMessageClearContextAttachments = useCallback(
    (messageId: string): void => {
      const mutationKey = `queued:${messageId}`;
      attachmentMutationVersionsRef.current.set(
        mutationKey,
        (attachmentMutationVersionsRef.current.get(mutationKey) ?? 0) + 1,
      );
      updateQueuedSessionMessages((current) =>
        current.map((message) =>
          message.id === messageId &&
          !isQueuedMessageInProgress(message) &&
          message.contextAttachments.length > 0
            ? (() => {
                const updatedAt = Date.now();
                return setQueuedMessageStatus(
                  {
                    ...message,
                    contextAttachments: [],
                    attachmentTombstones: {
                      ...message.attachmentTombstones,
                      ...Object.fromEntries(
                        message.contextAttachments.map((attachment) => [
                          attachment.id,
                          updatedAt,
                        ]),
                      ),
                    },
                    attachmentsUpdatedAt: updatedAt,
                  },
                  "queued",
                  updatedAt,
                );
              })()
            : message,
        ),
      );
    },
    [updateQueuedSessionMessages],
  );

  const handleRemoteRenameSession = useCallback(
    (sessionId: string, title: string): void => {
      const normalizedTitle = title.trim();

      if (!normalizedTitle) {
        return;
      }

      state.updateSessionById(sessionId, (session) => {
        if (!canRenameSession(session)) {
          return session;
        }

        if (session.manualTitle === normalizedTitle) {
          return session;
        }

        return {
          ...session,
          manualTitle: normalizedTitle,
          updatedAt: Date.now(),
        };
      });
    },
    [state.updateSessionById],
  );

  const handleRemoteTagSession = useCallback(
    (sessionId: string, tags: string[]): void => {
      const normalizedTags = normalizeSessionTags(tags);

      state.updateSessionById(sessionId, (session) => {
        if (
          session.tags.length === normalizedTags.length &&
          session.tags.every((tag, index) => tag === normalizedTags[index])
        ) {
          return session;
        }

        return {
          ...session,
          tags: normalizedTags,
          updatedAt: Date.now(),
        };
      });
    },
    [state.updateSessionById],
  );

  const handleRemoteClearSessionHistory = useCallback(
    (sessionId: string): void => {
      const taskIds = new Set<string>();

      for (const [
        taskId,
        activeSessionId,
      ] of activeDesktopTasksRef.current.entries()) {
        if (activeSessionId !== sessionId) {
          continue;
        }

        taskIds.add(taskId);
        activeDesktopTasksRef.current.delete(taskId);
      }

      const targetSession = state.shellState.sessions.find(
        (session) => session.id === sessionId,
      );
      const latestRunningTaskId = targetSession
        ? getLatestRunningTaskId(targetSession)
        : null;

      if (latestRunningTaskId) {
        taskIds.add(latestRunningTaskId);
      }

      for (const taskId of taskIds) {
        ignoredDesktopTaskIdsRef.current.add(taskId);
        void cancelDesktopTask(taskId).catch((error) => {
          console.error("Failed to cancel remote-cleared session task:", error);
        });
      }

      state.updateSessionById(sessionId, (session) => {
        const updatedAt = Date.now();

        return {
          ...session,
          messages: [],
          promptHistory: [],
          promptContextHistory: [],
          sessionMemory: [],
          historyClearedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [
      activeDesktopTasksRef,
      ignoredDesktopTaskIdsRef,
      state.shellState.sessions,
      state.updateSessionById,
    ],
  );

  const handleRemoteUpdateSessionDraft = useCallback(
    (sessionId: string, draft: string): void => {
      state.updateSessionById(sessionId, (session) => {
        if (session.draft === draft) {
          return session;
        }

        const updatedAt = Date.now();

        return {
          ...session,
          draft,
          draftUpdatedAt: updatedAt,
          updatedAt,
        };
      });
    },
    [state.updateSessionById],
  );

  const handleRemoteSetSessionModel = useCallback(
    (sessionId: string, provider: RuntimeProvider, model: string): void => {
      if (!providerChooserState.chooserProviders.includes(provider)) {
        return;
      }

      state.applyShellState((prev) => {
        let sessionChanged = false;
        const sessions = prev.sessions.map((session) => {
          if (session.id !== sessionId) {
            return session;
          }

          if (session.provider === provider && session.model === model) {
            return session;
          }

          sessionChanged = true;
          return {
            ...session,
            provider,
            model,
            parallelAgentMode: resolveParallelAgentMode(
              provider,
              model,
              session.parallelAgentMode,
            ),
            updatedAt: Date.now(),
          };
        });
        const selectionChanged =
          prev.lastSelectedProvider !== provider ||
          prev.lastSelectedModelByProvider[provider] !== model ||
          prev.lastSelectedParallelAgentMode !==
            resolveParallelAgentMode(
              provider,
              model,
              prev.lastSelectedParallelAgentMode,
            );

        if (!sessionChanged && !selectionChanged) {
          return prev;
        }

        return {
          ...prev,
          lastSelectedProvider: provider,
          lastSelectedModelByProvider: {
            ...prev.lastSelectedModelByProvider,
            [provider]: model,
          },
          lastSelectedParallelAgentMode: resolveParallelAgentMode(
            provider,
            model,
            prev.lastSelectedParallelAgentMode,
          ),
          sessions,
        };
      });
    },
    [providerChooserState.chooserProviders, state.applyShellState],
  );

  const handleRemoteSetSessionMode = useCallback(
    (sessionId: string, mode: RunMode | null): void => {
      state.applyShellState((prev) => {
        let sessionChanged = false;
        const sessions = prev.sessions.map((session) => {
          if (session.id !== sessionId) {
            return session;
          }

          if (
            (mode && session.mode === mode) ||
            (!mode && session.mode === undefined)
          ) {
            return session;
          }

          sessionChanged = true;
          const nextSession = mode
            ? { ...session, mode }
            : removeSessionModeOverride(session);

          return {
            ...nextSession,
            updatedAt: Date.now(),
          };
        });
        const selectionChanged = Boolean(
          mode && prev.lastSelectedMode !== mode,
        );

        if (!sessionChanged && !selectionChanged) {
          return prev;
        }

        return {
          ...prev,
          ...(mode ? { lastSelectedMode: mode } : {}),
          sessions,
        };
      });
    },
    [state.applyShellState],
  );

  const handleRemoteSetParallelAgentMode = useCallback(
    (sessionId: string, mode: ParallelAgentMode): void => {
      state.applyShellState((previous) => {
        const selectedSession = previous.sessions.find(
          (session) => session.id === sessionId,
        );
        if (!selectedSession) return previous;
        const selectedMode = resolveParallelAgentMode(
          selectedSession.provider,
          selectedSession.model,
          mode,
        );
        return {
          ...previous,
          lastSelectedParallelAgentMode: selectedMode,
          sessions: previous.sessions.map((session) =>
            session.id === sessionId
              ? {
                  ...session,
                  parallelAgentMode: selectedMode,
                  updatedAt: Date.now(),
                }
              : session,
          ),
        };
      });
    },
    [state.applyShellState],
  );
  const handleAdaptiveControllerOverrideChange = useCallback(
    (override: boolean | null): void => {
      if (activeMessageEditRef.current) {
        updateMessageEditSession((session) => ({
          ...session,
          adaptiveControllerOverride: override,
          updatedAt: Date.now(),
        }));
        return;
      }
      state.updateSessionById(state.activeSession.id, (session) => ({
        ...session,
        adaptiveControllerOverride: override,
        updatedAt: Date.now(),
      }));
    },
    [state, updateMessageEditSession],
  );

  const handleRemoteSetSessionReasoning = useCallback(
    (sessionId: string, reasoning: ReasoningMode | null): void => {
      state.applyShellState((prev) => {
        let normalizedReasoning: ReasoningMode | undefined;
        let sessionFound = false;
        let sessionChanged = false;
        const sessions = prev.sessions.map((session) => {
          if (session.id !== sessionId) {
            return session;
          }

          sessionFound = true;
          normalizedReasoning = normalizeSessionReasoningOverride(
            reasoning,
            session.provider,
            session.model,
          );

          if (session.reasoning === normalizedReasoning) {
            return session;
          }

          sessionChanged = true;
          const nextSession: ChatSessionRecord = {
            ...session,
            updatedAt: Date.now(),
          };

          if (normalizedReasoning) {
            nextSession.reasoning = normalizedReasoning;
          } else {
            delete nextSession.reasoning;
          }

          return nextSession;
        });

        if (!sessionFound) {
          return prev;
        }

        const selectionChanged = normalizedReasoning
          ? prev.lastSelectedReasoning !== normalizedReasoning
          : prev.lastSelectedReasoning !== undefined;

        if (!sessionChanged && !selectionChanged) {
          return prev;
        }

        const nextState: ShellPersistedState = {
          ...prev,
          sessions,
        };

        if (normalizedReasoning) {
          nextState.lastSelectedReasoning = normalizedReasoning;
        } else {
          delete nextState.lastSelectedReasoning;
        }

        return nextState;
      });
    },
    [state.applyShellState],
  );

  const handleRemoteSetSessionFlag = useCallback(
    (
      sessionId: string,
      key:
        | "sessionMemoryEnabled"
        | "useWorkspaceMemory"
        | "useGlobalMemory"
        | "uiControlEnabled",
      enabled: boolean,
    ): void => {
      state.updateSessionById(sessionId, (session) => {
        if (session[key] === enabled) {
          return session;
        }

        return {
          ...session,
          [key]: enabled,
          updatedAt: Date.now(),
        };
      });
    },
    [state.updateSessionById],
  );

  const handleRemoteRemoveContextAttachment = useCallback(
    (sessionId: string, attachmentId: string): void => {
      let removed = false;
      state.updateSessionById(sessionId, (session) => {
        if (
          !session.draftContextAttachments.some(
            (attachment) => attachment.id === attachmentId,
          )
        ) {
          return session;
        }

        removed = true;
        const updatedAt = Date.now();

        return {
          ...session,
          draftContextAttachments: session.draftContextAttachments.filter(
            (attachment) => attachment.id !== attachmentId,
          ),
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });

      if (removed) {
        invalidateAttachmentMutation(`session:${sessionId}`);
      }
    },
    [invalidateAttachmentMutation, state.updateSessionById],
  );

  const handleRemoteClearContextAttachments = useCallback(
    (sessionId: string): void => {
      let cleared = false;
      state.updateSessionById(sessionId, (session) => {
        if (session.draftContextAttachments.length === 0) {
          return session;
        }

        cleared = true;
        const updatedAt = Date.now();

        return {
          ...session,
          draftContextAttachments: [],
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });

      if (cleared) {
        invalidateAttachmentMutation(`session:${sessionId}`);
      }
    },
    [invalidateAttachmentMutation, state.updateSessionById],
  );

  const handleRemoteApplyContextPack = useCallback(
    (
      sessionId: string,
      packId: string,
      variableValues: Record<string, string> = {},
    ): boolean => {
      let applied = false;
      let appliedPromptEnhancementMode: PromptEnhancementMode | undefined;
      let appliedInterviewEnabled: boolean | undefined;

      state.applyShellState((prev) => {
        const targetSession = prev.sessions.find(
          (session) => session.id === sessionId,
        );

        if (!targetSession) {
          return prev;
        }

        const pack = getSmartContextPacksForWorkspace(
          prev.contextPacks,
          targetSession.workspace,
        ).find((contextPack) => contextPack.id === packId);

        if (!pack) {
          return prev;
        }

        if (
          getSmartContextPackMissingVariableNames(pack, variableValues).length >
          0
        ) {
          return prev;
        }

        applied = true;
        const nextComposerSettings = applySmartContextPackSettingsToComposer(
          {
            promptEnhancementMode,
            interviewEnabled: chatInterviewEnabled,
          },
          pack,
        );
        if (!pack.temporary) {
          appliedPromptEnhancementMode =
            nextComposerSettings.promptEnhancementMode;
          appliedInterviewEnabled = nextComposerSettings.interviewEnabled;
        }

        const now = Date.now();
        const savedModelSelection = getSmartContextPackModelSelection(
          pack,
          providerChooserState.chooserProviders,
        );

        const nextState: ShellPersistedState = {
          ...prev,
          contextPacks: prev.contextPacks.map((contextPack) =>
            contextPack.id === pack.id
              ? {
                  ...contextPack,
                  lastUsedAt: now,
                  useCount: contextPack.useCount + 1,
                }
              : contextPack,
          ),
          sessions: prev.sessions.map((session) => {
            if (session.id !== sessionId) {
              return session;
            }

            const application = applySmartContextPackToComposer(
              session.draft,
              session.draftContextAttachments,
              pack,
              variableValues,
            );
            return applySmartContextPackSettingsToSession(
              {
                ...session,
                draft: application.draft,
                draftContextAttachments: application.contextAttachments,
                draftUpdatedAt: now,
                draftAttachmentsUpdatedAt: now,
                updatedAt: now,
              },
              pack,
              savedModelSelection,
            );
          }),
        };

        return applySmartContextPackSettingsToShellDefaults(
          nextState,
          pack,
          savedModelSelection,
        );
      });

      if (applied && activeSessionIdRef.current === sessionId) {
        if (appliedPromptEnhancementMode !== undefined) {
          setPromptEnhancementMode(appliedPromptEnhancementMode);
        }

        if (appliedInterviewEnabled !== undefined) {
          setChatInterviewEnabled(appliedInterviewEnabled);
        }
      }

      return applied;
    },
    [
      chatInterviewEnabled,
      promptEnhancementMode,
      providerChooserState.chooserProviders,
      state.applyShellState,
    ],
  );

  useFleetManagedSettings({
    hasHydrated: state.hasHydrated,
    shellState: state.shellState,
    applyShellState: state.applyShellState,
    userAgentLimitsSettings: runtime.userAgentLimitsSettings,
    applyLoadedUserAgentLimitsSettings:
      runtime.applyLoadedUserAgentLimitsSettings,
    refreshInstructions: refreshInstructionRegistry,
  });

  const messageSharing = useMessageSharing({
    sessions: state.shellState.sessions,
    activeSessionId: state.activeSession.id,
    onActivateSession: state.setActiveSessionId,
    onSubmitMessage: ({ sessionId, prompt, reference }) =>
      remoteSessionMessageSubmitRef.current({
        sessionId,
        prompt,
        promptEnhancementMode: "off",
        interviewEnabled: false,
        contextAttachments: [],
        preserveDraft: true,
        reference,
      }),
  });

  useFleetControl({
    hasHydrated: state.hasHydrated,
    shellState: state.shellState,
    activeSession: state.activeSession,
    runningTaskMessageAction: activeSessionPromptEnhancementBusy
      ? "queue"
      : runningTaskMessageAction,
    canSteerRunningTask: activeSessionCanSteer,
    imageInputSupported: activeSessionImageInputSupported,
    imageInputDisabledReason: activeSessionImageInputSupported
      ? null
      : createImageInputUnsupportedModelMessage(
          state.activeSession.provider,
          state.activeSession.model,
        ),
    visibleMessages: state.visibleMessages,
    runtimeSnapshot: runtime.runtimeSnapshot,
    runtimeLoading: runtime.runtimeLoading,
    runtimeError: runtime.runtimeError,
    hasAnyProvider: providerChooserState.hasAnyProvider,
    chooserProviders: providerChooserState.chooserProviders,
    defaultMode: defaultRunMode,
    defaultReasoning: workspaceDefaultReasoning,
    defaultAdaptiveControllerEnabled,
    activeRunMode,
    activeReasoning,
    composerWorkspaceLabel: memorySummaryState.composerWorkspaceLabel,
    recentWorkspaces: state.shellState.recentWorkspaces,
    promptEnhancementMode: activePromptEnhancementMode,
    interviewEnabled: chatInterviewEnabled,
    interviewAvailable: !chatInterviewBusy,
    instructionRegistry,
    instructionRegistryLoading,
    instructionRegistryError:
      instructionRegistryMessage?.tone === "error"
        ? instructionRegistryMessage.text
        : null,
    onRefreshInstructions: refreshInstructionRegistry,
    isGlobalMemoryAvailable: memorySummaryState.isGlobalMemoryAvailable,
    isGlobalMemoryActive: memorySummaryState.isGlobalMemoryActive,
    isWorkspaceMemoryAvailable: memorySummaryState.isWorkspaceMemoryAvailable,
    isWorkspaceMemoryActive: memorySummaryState.isWorkspaceMemoryActive,
    isUiControlAvailable,
    uiControlDescription,
    canSendMessage,
    sendDisabledReason: activeSessionSendDisabledReason,
    workspaceContextPacks,
    matchedContextPackIds,
    quickTaskSession,
    quickTaskDraft,
    quickTaskProvider,
    quickTaskModel,
    quickTaskAutopilotEnabled: quickTaskEffectiveRunMode === "machdoch",
    quickTaskGlobalMemoryEnabled,
    quickTaskUiControlEnabled:
      isUiControlAvailable && quickTaskUiControlEnabled,
    quickTaskAttachmentCount: quickTaskContextAttachments.length,
    quickTaskStatus: quickTaskSession
      ? getSessionOverviewStatus(quickTaskSession)
      : "empty",
    quickTaskIsExecuting: quickTaskSession
      ? getSessionOverviewStatus(quickTaskSession) === "running"
      : false,
    voiceSupported: voice.supported,
    speakingMessageId: voice.speakingMessageId,
    speechInputSupported: speechInput.browserSupported,
    speechInputEnabled: speechInput.enabled,
    speechInputRecording: speechInput.recording,
    speechInputBusy: speechInput.starting || speechInput.transcribing,
    speechInputStatus: speechInput.statusText,
    activeDesktopTasksRef,
    flushPersistence: state.flushPersistence,
    onImportSessionPayload: lifecycleActions.importSessionPayload,
    onMarkFleetCommandHandled: (commandId: string) => {
      state.applyShellState((prev) => {
        if (prev.handledFleetCommandIds.includes(commandId)) {
          return prev;
        }

        return {
          ...prev,
          handledFleetCommandIds: [
            ...prev.handledFleetCommandIds,
            commandId,
          ].slice(-512),
        };
      });
    },
    onRetryTask: taskSubmission.handleRetryTask,
    onEditMessage: taskSubmission.handleEditMessage,
    onReplayMessage: taskSubmission.handleRetryMessage,
    onCreatePoseChat: createPoseChat,
    onOpenQuickChat: openQuickChat,
    onContinueTask: taskSubmission.handleContinueTask,
    onCreateSession: (workspace, sessionId) =>
      handleCreateSession({
        ...(workspace ? { workspace } : {}),
        ...(sessionId ? { id: sessionId } : {}),
      }),
    onActivateSession: state.setActiveSessionId,
    onMarkSessionRead: state.markSessionAsRead,
    onArchiveSession: lifecycleActions.archiveSession,
    onTogglePinnedSession: lifecycleActions.togglePinnedSession,
    onDuplicateSession: (sessionId: string) =>
      lifecycleActions.cloneSession(sessionId, "duplicate"),
    onBranchSession: (sessionId: string) =>
      lifecycleActions.cloneSession(sessionId, "branch"),
    onDeleteSession: lifecycleActions.deleteSession,
    onRenameSession: handleRemoteRenameSession,
    onTagSession: handleRemoteTagSession,
    onClearSessionHistory: handleRemoteClearSessionHistory,
    onResetSessionTime: lifecycleActions.resetSessionTime,
    onMoveSessionToTop: lifecycleActions.moveSessionToTop,
    onUpdateSessionDraft: handleRemoteUpdateSessionDraft,
    onRestorePromptHistory: (sessionId, draft, history) => {
      let restored = false;
      state.updateSessionById(sessionId, (session) => {
        const result = resolvePromptHistoryRestore(session, history, draft);
        if (!result) return session;
        restored = true;
        const updatedAt = Date.now();
        return {
          ...session,
          ...result,
          draftUpdatedAt: updatedAt,
          draftAttachmentsUpdatedAt: updatedAt,
          updatedAt,
        };
      });
      if (restored && activeSessionIdRef.current === sessionId)
        composerState.resetDraftHistoryState();
      return restored;
    },
    onSetSessionModel: handleRemoteSetSessionModel,
    onSetSessionMode: handleRemoteSetSessionMode,
    onSetAdaptiveController: (sessionId, override) => {
      state.updateSessionById(sessionId, (session) => ({
        ...session,
        adaptiveControllerOverride: override,
        updatedAt: Date.now(),
      }));
    },
    onSetGoalMode: (sessionId, mode) => {
      state.updateSessionById(sessionId, (session) => ({
        ...session,
        goalMode: resolveGoalMode(session.provider, mode),
        updatedAt: Date.now(),
      }));
    },
    onSetParallelAgentMode: handleRemoteSetParallelAgentMode,
    onSetSessionReasoning: handleRemoteSetSessionReasoning,
    onSetSessionContextWindow: (sessionId, contextWindow) => {
      const session = state.getSessionById(sessionId);
      if (!session) throw new Error("Choose a session first.");
      state.applyShellState((previous) => ({
        ...previous,
        sessions: previous.sessions.map((entry) =>
          entry.id === sessionId
            ? { ...entry, contextWindow, updatedAt: Date.now() }
            : entry,
        ),
      }));
    },
    onSetSessionWorkspace: applyRemoteWorkspaceSelection,
    onSetSessionGitBranch: (sessionId, branch) => {
      state.updateSessionById(sessionId, (session) =>
        withSelectedSessionGitBranch(
          session,
          branch,
          runtime.userDesktopSettings.syncBranchVariable,
        ),
      );
    },
    onAddWorkspace: addWorkspaceToHistory,
    onRemoveWorkspace: removeWorkspaceFromHistory,
    onRelinkWorkspace: relinkWorkspaceInHistory,
    onSetPromptEnhancementMode: handlePromptEnhancementModeChange,
    onSetInterview: handleInterviewEnabledChange,
    onCancelPromptEnhancement: (taskId: string) => {
      ignoredDesktopTaskIdsRef.current.add(taskId);
      promptEnhancementPendingTasks
        .find((pending) => pending.taskId === taskId)
        ?.abortController.abort();
      void cancelDesktopTask(taskId).catch((error) => {
        console.error("Failed to cancel prompt enhancement", error);
      });
    },
    onSubmitSessionMessage: (input) =>
      remoteSessionMessageSubmitRef.current(input),
    onSetSessionMemory: (sessionId: string, enabled: boolean) =>
      handleRemoteSetSessionFlag(sessionId, "sessionMemoryEnabled", enabled),
    onForgetSessionMemory: forgetSessionMemory,
    onSetWorkspaceMemory: (sessionId: string, enabled: boolean) =>
      handleRemoteSetSessionFlag(sessionId, "useWorkspaceMemory", enabled),
    onSetGlobalMemory: (sessionId: string, enabled: boolean) =>
      handleRemoteSetSessionFlag(sessionId, "useGlobalMemory", enabled),
    onSetUiControl: (sessionId: string, enabled: boolean) =>
      handleRemoteSetSessionFlag(sessionId, "uiControlEnabled", enabled),
    onRemoveContextAttachment: handleRemoteRemoveContextAttachment,
    onClearContextAttachments: handleRemoteClearContextAttachments,
    onAddContextAttachments: async (sessionId, paths, messageId) => {
      if (messageId) await handleAttachQueuedMessagePaths(messageId, paths);
      else
        await handleAttachPaths(paths, "active-session", {
          targetSessionId: sessionId,
          updateWorkspaceRoot: false,
        });
    },
    onApplyContextPack: handleRemoteApplyContextPack,
    onSaveContextPack: handleRemoteSaveContextPack,
    onImportContextPacks: handleRemoteImportContextPacks,
    onRunningTaskMessageActionChange: setRunningTaskMessageAction,
    onQueuedMessageChange: handleQueuedMessageChange,
    onQueuedMessageMove: handleQueuedMessageMove,
    onQueuedMessageReorder: handleQueuedMessageReorder,
    onQueuedMessageRemove: handleQueuedMessageRemove,
    onQueuedMessageRetry: handleQueuedMessageRetry,
    onQueuePausedChange: handleQueuePausedChange,
    onShareMessage: messageSharing.sendMessage,
    onQueuedMessageRemoveContextAttachment:
      handleQueuedMessageRemoveContextAttachment,
    onQueuedMessageClearContextAttachments:
      handleQueuedMessageClearContextAttachments,
    onDeleteContextPack: handleDeleteContextPack,
    onSaveMessageAsContextPack: handleSaveMessageAsContextPack,
    onSpeakMessage: voice.speakMessage,
    onStopSpeaking: voice.stopSpeaking,
    onSetAutoSpeak: voice.setAutoSpeakResponses,
    onSetSpeechInputRecording: async (sessionId, recording) => {
      if (sessionId !== state.activeSession.id) {
        throw new Error("Select this session on the device before recording.");
      }
      await speechInput.setRecording(recording);
    },
  });

  useAgentSessionControl({
    enabled: state.hasHydrated,
    shellState: state.shellState,
    providerChooserState,
    onStartSession: (session, prompt, reference) => {
      let startedTaskId: string | null = null;
      const submitted = taskSubmission.submitTaskToSession({
        sessionSnapshot: session,
        task: prompt,
        contextAttachments: [],
        clearDraft: false,
        createSessionIfMissing: true,
        activateSession: false,
        ...(reference ? { reference } : {}),
        onTaskStarted: (taskId) => {
          startedTaskId = taskId;
        },
      });
      return submitted ? startedTaskId : null;
    },
    onSendMessage: ({ sessionId, prompt, runningAction, reference }) =>
      remoteSessionMessageSubmitRef.current({
        sessionId,
        prompt,
        promptEnhancementMode: "off",
        interviewEnabled: false,
        runningAction,
        contextAttachments: [],
        preserveDraft: true,
        ...(reference ? { reference } : {}),
      }),
    onCancelSession: requestTaskCancellation,
    onRenameSession: handleRemoteRenameSession,
    onArchiveSession: lifecycleActions.archiveSession,
  });

  const submitQuickVoiceCommand = useCallback(
    (
      transcript: string,
      contextAttachments: ChatSessionContextAttachment[] = [],
    ): boolean => {
      const normalizedTranscript = transcript.trim();

      if (!normalizedTranscript) {
        return false;
      }

      const appView = appControl.snapshot();
      const viewed = appView.location.length > 0 || appView.actions.length > 0;
      const viewWorkspace = viewed ? appView.workspaceRoot : null;
      const previousWorkspace = quickTaskSession?.workspace;
      const switchWorkspace =
        viewWorkspace !== null && viewWorkspace !== previousWorkspace;
      if (switchWorkspace) {
        updateQuickTaskSession((session) => ({
          ...session,
          workspace: viewWorkspace,
          updatedAt: Date.now(),
        }));
      }

      const submitted = taskSubmission.submitTaskToSession({
        sessionSnapshot: buildQuickVoiceSessionSnapshot(),
        task: normalizedTranscript,
        contextAttachments,
        clearDraft: true,
        createSessionIfMissing: true,
        activateSession: false,
        ...(viewed ? { appView } : {}),
      });
      if (!submitted && switchWorkspace && previousWorkspace !== undefined) {
        updateQuickTaskSession((session) => ({
          ...session,
          workspace: previousWorkspace,
        }));
      }
      return submitted;
    },
    [
      buildQuickVoiceSessionSnapshot,
      quickTaskSession?.workspace,
      taskSubmission,
      updateQuickTaskSession,
    ],
  );

  const handleQuickTaskDraftSend = useCallback(
    (draft = quickTaskDraft): void => {
      const normalizedDraft = draft.trim();

      if (!normalizedDraft || quickTaskImageInputError) {
        return;
      }

      const contextAttachments = quickTaskContextAttachments.map(
        (attachment) => ({
          ...attachment,
        }),
      );

      if (
        requestChatInputNeededValues({
          kind: "quick-task",
          task: normalizedDraft,
          contextAttachments,
        })
      ) {
        return;
      }

      if (submitQuickVoiceCommand(normalizedDraft, contextAttachments)) {
        invalidateAttachmentMutation("quick-task");
        setQuickTaskDraft("");
        setQuickTaskContextAttachments([]);
      }
    },
    [
      quickTaskContextAttachments,
      quickTaskDraft,
      quickTaskImageInputError,
      invalidateAttachmentMutation,
      requestChatInputNeededValues,
      submitQuickVoiceCommand,
    ],
  );

  const handleQuickTaskCancel = useCallback((): void => {
    if (!quickTaskSession) {
      return;
    }

    requestTaskCancellation(quickTaskSession);
  }, [quickTaskSession, requestTaskCancellation]);

  const clearQuickTaskHistory = useCallback((): void => {
    const currentQuickTaskSession = quickTaskSession;
    const quickTaskSessionId = currentQuickTaskSession?.id ?? null;

    if (currentQuickTaskSession && quickTaskSessionId) {
      const quickTaskIds = new Set<string>();
      const latestRunningQuickTaskId = getLatestRunningTaskId(
        currentQuickTaskSession,
      );

      if (latestRunningQuickTaskId) {
        quickTaskIds.add(latestRunningQuickTaskId);
      }

      for (const [
        taskId,
        sessionId,
      ] of activeDesktopTasksRef.current.entries()) {
        if (sessionId !== quickTaskSessionId) {
          continue;
        }

        quickTaskIds.add(taskId);
        activeDesktopTasksRef.current.delete(taskId);
      }

      for (const taskId of quickTaskIds) {
        ignoredDesktopTaskIdsRef.current.add(taskId);
        void cancelDesktopTask(taskId).catch((error) => {
          console.error("Failed to cancel cleared Quick Chat task:", error);
        });
      }
    }

    state.applyShellState((prev) => {
      const nextUpdatedAt = Date.now();
      let didClearQuickTaskHistory = false;
      const sessions = prev.sessions.map((session) => {
        if (!isQuickVoiceSession(session)) {
          return session;
        }

        const hasHistory =
          session.messages.length > 0 ||
          session.promptHistory.length > 0 ||
          session.promptContextHistory.length > 0 ||
          session.sessionMemory.length > 0;

        if (!hasHistory) {
          return session;
        }

        didClearQuickTaskHistory = true;

        return {
          ...session,
          messages: [],
          promptHistory: [],
          promptContextHistory: [],
          sessionMemoryEnabled: false,
          sessionMemory: [],
          historyClearedAt: nextUpdatedAt,
          updatedAt: nextUpdatedAt,
        };
      });

      if (!didClearQuickTaskHistory) {
        return prev;
      }

      return {
        ...prev,
        sessions,
      };
    });
  }, [quickTaskSession, state.applyShellState]);

  const submitTaskFromInterview = (
    context: ChatInterviewStartContext,
    finalPrompt: string,
    interviewTaskId?: string,
  ): void => {
    if (interviewTaskId) {
      activeDesktopTasksRef.current.delete(interviewTaskId);
      desktopTaskProgressRoutesRef.current.delete(interviewTaskId);
      ignoredDesktopTaskIdsRef.current.delete(interviewTaskId);
    }

    const visibleTask = context.task;
    const promptEnhancement = createMessagePromptEnhancement(
      visibleTask,
      context.originalTask,
    );
    const composerClearGuard =
      interviewComposerClearGuardsRef.current.get(context);

    setPromptEnhancementPreview((current) =>
      current?.sessionId === context.sessionSnapshot.id ? null : current,
    );

    const submitted = taskSubmission.submitTaskToSession({
      sessionSnapshot: context.sessionSnapshot,
      task: finalPrompt,
      contextAttachments: context.contextAttachments,
      ...(context.messageSettings
        ? { messageSettings: context.messageSettings }
        : {}),
      clearDraft: !context.conversationCutoffMessageId,
      ...(composerClearGuard ? { composerClearGuard } : {}),
      activateSession: shouldActivateSubmittedSession(
        context.sessionSnapshot.id,
      ),
      visibleMessageContent: visibleTask,
      promptHistoryContent: context.originalTask ?? visibleTask,
      ...(promptEnhancement ? { promptEnhancement } : {}),
      ...(context.conversationCutoffMessageId
        ? {
            conversationCutoffMessageId: context.conversationCutoffMessageId,
          }
        : {}),
    });

    if (submitted) {
      interviewComposerClearGuardsRef.current.delete(context);
      setChatInterview(null);
      if (context.conversationCutoffMessageId) {
        closeMessageEdit(context.conversationCutoffMessageId);
      }
      return;
    }

    setChatInterview((current) =>
      current?.context === context
        ? {
            ...current,
            status: "blocked",
            summary:
              "The task could not start because the session is already running.",
            error:
              "The task could not start because the session is already running.",
          }
        : current,
    );
  };

  const applyChatInterviewResult = async (
    context: ChatInterviewStartContext,
    taskId: string,
    result: TaskInterviewResult,
    requestRevision: number,
  ): Promise<void> => {
    if (chatInterviewRequestRevisionRef.current !== requestRevision) {
      return;
    }

    const fields = result.fields ?? [];
    const nextValues = createDefaultRalphInputValues(fields);
    const findings = result.session.findings ?? [];
    const assumptions = result.session.assumptions ?? [];
    const relevantFiles = result.session.relevantFiles ?? [];

    if (result.status === "questions") {
      setChatInterview((current) =>
        current?.taskId === taskId
          ? {
              ...current,
              status: "ready",
              session: result.session,
              fields,
              values: nextValues,
              answerComments: {},
              expandedCommentFieldIds: [],
              skippedFieldIds: [],
              validationErrors: {},
              summary: result.summary,
              findings,
              assumptions,
              relevantFiles,
              provider: result.provider,
              model: result.model,
              error: undefined,
            }
          : current,
      );
      return;
    }

    if (result.status === "blocked") {
      setChatInterview((current) =>
        current?.taskId === taskId
          ? {
              ...current,
              status: "blocked",
              session: result.session,
              fields,
              values: nextValues,
              answerComments: {},
              expandedCommentFieldIds: [],
              skippedFieldIds: [],
              validationErrors: {},
              summary: result.summary,
              findings,
              assumptions,
              relevantFiles,
              provider: result.provider,
              model: result.model,
              error: result.summary,
            }
          : current,
      );
      return;
    }

    const finalPrompt =
      result.finalPrompt ??
      createLocalTaskInterviewPrompt(context, result.session, [], {});

    if (chatInterviewRequestRevisionRef.current !== requestRevision) {
      return;
    }

    setChatInterview((current) =>
      current?.taskId === taskId
        ? {
            ...current,
            status: "starting",
            session: result.session,
            fields: [],
            values: {},
            answerComments: {},
            expandedCommentFieldIds: [],
            skippedFieldIds: [],
            validationErrors: {},
            summary: result.summary,
            findings,
            assumptions,
            relevantFiles,
            finalPrompt,
            provider: result.provider,
            model: result.model,
          }
        : current,
    );
    submitTaskFromInterview(context, finalPrompt, taskId);
  };

  const requestChatInterviewRound = async (
    context: ChatInterviewStartContext,
    session?: ChatInterviewDialogState["session"],
    answers?: Record<string, RalphInputValue>,
    answerComments?: Record<string, string>,
  ): Promise<void> => {
    const requestRevision = ++chatInterviewRequestRevisionRef.current;
    const taskId = `task-interview-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const initialThinking = createInitialThinkingTrace(
      context.mode,
      Date.now(),
    );

    activeDesktopTasksRef.current.set(taskId, context.sessionSnapshot.id);
    state.updateSessionById(context.sessionSnapshot.id, (sessionRecord) => {
      if (
        sessionRecord.messages.some(
          (message) => getMessageTaskId(message) === taskId,
        )
      ) {
        return sessionRecord;
      }

      return applySessionMessageLimit({
        ...sessionRecord,
        updatedAt: Date.now(),
        messages: [
          ...sessionRecord.messages,
          {
            id: `${taskId}-marker`,
            taskId,
            role: "agent",
            content: "",
            createdAt: Date.now(),
            lifecycle: {
              kind: "transient",
              owner: "task-interview",
              operationId: taskId,
              slot: "marker",
              ownerLaunchId:
                shellStateRef.current.lastRecoveredLaunchId ?? "pending-launch",
              ownerWindowId: chatOperationWindowId,
              ownerInstanceId: chatOperationInstanceId,
            },
            source: {
              kind: "thinking",
              thinking: initialThinking,
            },
          },
        ],
      });
    });
    desktopTaskProgressRoutesRef.current.set(taskId, {
      onProgress: (progress, timestamp) => {
        setChatInterview((current) => {
          if (current?.taskId !== taskId) {
            return current;
          }

          return {
            ...current,
            thinking: appendThinkingProgress(
              current.thinking ?? initialThinking,
              progress,
              timestamp,
            ),
          };
        });
      },
    });

    setChatInterview((current) => ({
      context,
      status: "loading",
      session: session ?? current?.session,
      fields: current?.fields ?? [],
      values: current?.values ?? {},
      answerComments: current?.answerComments ?? {},
      expandedCommentFieldIds: current?.expandedCommentFieldIds ?? [],
      skippedFieldIds: current?.skippedFieldIds ?? [],
      validationErrors: {},
      summary: session ? "Reviewing answers" : "Preparing questions",
      findings: current?.findings ?? [],
      assumptions: current?.assumptions ?? [],
      relevantFiles: current?.relevantFiles ?? [],
      taskId,
      thinking: initialThinking,
    }));

    try {
      await state.flushPersistence();
      const operationOwned = shellStateRef.current.sessions.some(
        (session) =>
          session.id === context.sessionSnapshot.id &&
          session.messages.some(
            (message) =>
              isTransientChatOperationMessage(message) &&
              getMessageTaskId(message) === taskId,
          ),
      );
      if (!operationOwned) {
        throw new Error(
          "The session was deleted before Task Interview started.",
        );
      }
      const result = await runInternalTaskInterview(
        context.sessionSnapshot.workspace,
        {
          prompt: context.task,
          mode: context.mode,
          contextNotes: createTaskInterviewContextNotes(
            context,
            aiContextMessageLimit,
          ),
          ...(context.reasoning ? { reasoning: context.reasoning } : {}),
          maxTurns: 5,
          taskId,
          sessionId: context.sessionSnapshot.id,
          ...(session ? { session } : {}),
          ...(answers ? { answers } : {}),
          ...(answerComments && Object.keys(answerComments).length > 0
            ? { answerComments }
            : {}),
        },
      );

      await applyChatInterviewResult(context, taskId, result, requestRevision);
    } catch (error) {
      if (chatInterviewRequestRevisionRef.current !== requestRevision) {
        return;
      }

      const errorMessage =
        error instanceof Error ? error.message : String(error);
      const failure = getDesktopTaskRunFailure(error);
      const status =
        failure?.kind === "cancelled"
          ? "cancelled"
          : failure?.kind === "timed-out"
            ? "timed-out"
            : "failed";

      setChatInterview((current) =>
        current?.taskId === taskId
          ? {
              ...current,
              status,
              summary: errorMessage,
              error: errorMessage,
              thinking: appendThinkingProgress(
                current.thinking ?? initialThinking,
                {
                  task: context.task,
                  mode: context.mode,
                  state: "blocked",
                  message: errorMessage,
                  executedTools: [],
                  outputSections: [],
                  cancellable: false,
                },
              ),
            }
          : current,
      );
    } finally {
      desktopTaskProgressRoutesRef.current.delete(taskId);
      activeDesktopTasksRef.current.delete(taskId);
      ignoredDesktopTaskIdsRef.current.delete(taskId);
      state.updateSessionById(context.sessionSnapshot.id, (sessionRecord) => {
        const messages = sessionRecord.messages.filter(
          (message) => getMessageTaskId(message) !== taskId,
        );

        return messages.length === sessionRecord.messages.length
          ? sessionRecord
          : applySessionMessageLimit({
              ...sessionRecord,
              messages,
              updatedAt: Date.now(),
            });
      });
    }
  };

  const startChatInterview = (
    task: string,
    sessionSnapshot = state.activeSession,
    contextAttachments = state.activeSession.draftContextAttachments,
    originalTask?: string,
    composerClearGuard?: ComposerClearGuard,
    messageSettings?: ChatSessionMessageSettings,
    conversationCutoffMessageId?: string,
  ): void => {
    const reasoning = normalizeSessionReasoningOverride(
      sessionSnapshot.reasoning,
      sessionSnapshot.provider,
      sessionSnapshot.model,
    );
    const context: ChatInterviewStartContext = {
      sessionSnapshot,
      task,
      ...(originalTask && originalTask.trim() !== task.trim()
        ? { originalTask: originalTask.trim() }
        : {}),
      contextAttachments: contextAttachments.map((attachment) => ({
        ...attachment,
      })),
      mode: activeRunMode,
      provider: sessionSnapshot.provider,
      model: sessionSnapshot.model,
      ...(reasoning ? { reasoning } : {}),
      ...(messageSettings ? { messageSettings } : {}),
      ...(conversationCutoffMessageId ? { conversationCutoffMessageId } : {}),
    };

    if (composerClearGuard) {
      interviewComposerClearGuardsRef.current.set(context, composerClearGuard);
    }

    void requestChatInterviewRound(context);
  };

  const updateChatInterviewValue = (
    fieldId: string,
    value: RalphInputValue,
  ): void => {
    setChatInterview((current) =>
      current
        ? {
            ...current,
            values: {
              ...current.values,
              [fieldId]: value,
            },
            skippedFieldIds: current.skippedFieldIds.filter(
              (id) => id !== fieldId,
            ),
            validationErrors: {
              ...current.validationErrors,
              [fieldId]: "",
            },
          }
        : current,
    );
  };

  const updateChatInterviewComment = (
    fieldId: string,
    comment: string,
  ): void => {
    setChatInterview((current) =>
      current
        ? {
            ...current,
            answerComments: {
              ...current.answerComments,
              [fieldId]: comment,
            },
          }
        : current,
    );
  };

  const toggleChatInterviewComment = (fieldId: string): void => {
    setChatInterview((current) =>
      current
        ? {
            ...current,
            expandedCommentFieldIds: current.expandedCommentFieldIds.includes(
              fieldId,
            )
              ? current.expandedCommentFieldIds.filter((id) => id !== fieldId)
              : [...current.expandedCommentFieldIds, fieldId],
          }
        : current,
    );
  };

  const skipChatInterviewField = (fieldId: string): void => {
    setChatInterview((current) =>
      current
        ? {
            ...current,
            values: {
              ...current.values,
              [fieldId]: null,
            },
            skippedFieldIds: current.skippedFieldIds.includes(fieldId)
              ? current.skippedFieldIds
              : [...current.skippedFieldIds, fieldId],
            validationErrors: {
              ...current.validationErrors,
              [fieldId]: "",
            },
          }
        : current,
    );
  };

  const submitChatInterviewAnswers = async (): Promise<void> => {
    if (!chatInterview?.session || chatInterview.status !== "ready") {
      return;
    }

    const validationErrors = validateRalphInputFieldValues(
      chatInterview.fields,
      chatInterview.values,
    );

    if (Object.keys(validationErrors).length > 0) {
      setChatInterview((current) =>
        current ? { ...current, validationErrors } : current,
      );
      return;
    }

    const answerComments = getTrimmedTaskInterviewAnswerComments(
      chatInterview.answerComments,
    );

    await requestChatInterviewRound(
      chatInterview.context,
      chatInterview.session,
      chatInterview.values,
      answerComments,
    );
  };

  const startTaskFromChatInterviewNow = (): void => {
    if (!chatInterview) {
      return;
    }

    const validationErrors = validateRalphInputFieldValues(
      chatInterview.fields,
      chatInterview.values,
    );

    if (Object.keys(validationErrors).length > 0) {
      setChatInterview((current) =>
        current ? { ...current, validationErrors } : current,
      );
      return;
    }

    const answerComments = getTrimmedTaskInterviewAnswerComments(
      chatInterview.answerComments,
    );
    const finalPrompt =
      chatInterview.finalPrompt ??
      createLocalTaskInterviewPrompt(
        chatInterview.context,
        chatInterview.session,
        chatInterview.fields,
        chatInterview.values,
        answerComments,
      );

    setChatInterview((current) =>
      current
        ? {
            ...current,
            status: "starting",
            summary: "Starting task with interview context.",
            finalPrompt,
          }
        : current,
    );
    submitTaskFromInterview(chatInterview.context, finalPrompt);
  };

  const closeChatInterview = useCallback((): void => {
    chatInterviewRequestRevisionRef.current += 1;
    const taskId = chatInterview?.taskId;

    if (taskId && activeDesktopTasksRef.current.has(taskId)) {
      ignoredDesktopTaskIdsRef.current.add(taskId);
      void cancelDesktopTask(taskId).catch((error) => {
        console.error("Failed to cancel closed task interview:", error);
      });
    }

    setChatInterview(null);
    setPromptEnhancementPreview(null);
  }, [chatInterview]);

  const submitResolvedChatInputNeededSubmission = useCallback(
    (
      incomingSubmission: ChatInputNeededSubmission,
      resolvedTask: string,
    ): void => {
      const submission: ChatInputNeededSubmission =
        incomingSubmission.kind === "active-session" &&
        isGoalCommand(resolvedTask)
          ? {
              ...incomingSubmission,
              promptEnhancementMode: "off",
              interviewEnabled: false,
              iterationCount: 1,
              messageSettings: {
                ...incomingSubmission.messageSettings,
                promptEnhancementMode: "off",
                interviewEnabled: false,
              },
            }
          : incomingSubmission;
      if (submission.kind === "quick-task") {
        if (
          submitQuickVoiceCommand(resolvedTask, submission.contextAttachments)
        ) {
          invalidateAttachmentMutation("quick-task");
          setQuickTaskDraft("");
          setQuickTaskContextAttachments([]);
        }
        return;
      }

      const iterationCount = normalizeRequestIterationCount(
        submission.iterationCount ?? 1,
      );
      if (iterationCount > 1 && !submission.interviewEnabled) {
        const sessionId = submission.sessionSnapshot.id;
        const targetSession = shellStateRef.current.sessions.find(
          (session) => session.id === sessionId,
        );
        if (!targetSession) return;
        const timestamp = Date.now();
        const sessionRanks = shellStateRef.current.queuedSessionMessages
          .filter((message) => message.sessionId === sessionId)
          .map((message) => message.orderRank);
        const insertAtFront = submission.runningAction === "stop-and-send";
        const orderRank = insertAtFront
          ? Math.min(0, ...sessionRanks) - iterationCount
          : Math.max(-1, ...sessionRanks) + 1;
        const messages = createQueuedRequestIterations({
          sessionId,
          task: resolvedTask,
          count: iterationCount,
          mode: submission.iterationMode,
          orderRank,
          contextAttachments: submission.contextAttachments,
          promptEnhancementRequest: createQueuedPromptEnhancementRequest(
            submission.promptEnhancementMode,
          ),
          timestamp,
        });
        updateQueuedSessionMessages((current) => [
          ...current,
          ...messages.map((message) => ({
            ...message,
            settings: submission.messageSettings,
          })),
        ]);
        clearSessionComposerInput(sessionId, submission.composerClearGuard);
        if (insertAtFront) requestTaskCancellation(targetSession);
        return;
      }

      const submitActiveSessionTask = (
        task: string,
        originalTask = submission.promptEnhancementOriginalContent,
        promptEnhancementTaskId: string | null = null,
      ): void => {
        const promptEnhancement = createMessagePromptEnhancement(
          task,
          originalTask,
        );
        const promptEnhancementRequest =
          shouldDeferPromptEnhancementUntilQueuedDispatch(
            submission.promptEnhancementMode,
            submission.runningAction,
          )
            ? createQueuedPromptEnhancementRequest(
                submission.promptEnhancementMode,
              )
            : undefined;
        const promptEnhancementRequestOnConflict =
          originalTask !== undefined
            ? createQueuedPromptEnhancementRequest(
                submission.promptEnhancementMode,
              )
            : undefined;
        const promptHistoryContent = promptEnhancement?.originalContent ?? task;

        const restoreFailedTaskHandoff = (message: string): void => {
          if (submission.conversationCutoffMessageId) {
            setMessageEdit((current) =>
              current &&
              current.messageId === submission.conversationCutoffMessageId &&
              current.sourceSessionId === submission.sessionSnapshot.id
                ? {
                    ...current,
                    session: {
                      ...current.session,
                      draft: task,
                      updatedAt: Date.now(),
                    },
                  }
                : current,
            );
          } else {
            restoreSessionComposerInput({
              sessionId: submission.sessionSnapshot.id,
              prompt: task,
              contextAttachments: submission.contextAttachments,
              composerClearGuard: submission.composerClearGuard,
            });
          }
          setPromptEnhancementStatus({
            sessionId: submission.sessionSnapshot.id,
            tone: "error",
            text: message,
          });
        };

        if (submission.runningAction) {
          // While the agent waits on a question, the next message answers it,
          // whether it was typed here or sent from machdoch.cloud.
          const pendingQuestion = findPendingAgentQuestion(
            submission.sessionSnapshot,
          );
          const questionTaskId = pendingQuestion
            ? getActiveDesktopTaskIdForSession(submission.sessionSnapshot.id)
            : null;
          if (
            pendingQuestion &&
            questionTaskId &&
            getAgentControlEndpoint(questionTaskId)?.capabilities.includes(
              "answer",
            ) &&
            submission.contextAttachments.length === 0
          ) {
            const sessionId = submission.sessionSnapshot.id;
            clearSessionComposerInput(sessionId, submission.composerClearGuard);
            void sendAgentControl(questionTaskId, {
              type: "answer",
              questionId: pendingQuestion.id,
              answers: answerQuestionWithMessage(pendingQuestion, task),
            }).catch((error: unknown) => {
              restoreSessionComposerInput({
                sessionId,
                prompt: task,
                contextAttachments: submission.contextAttachments,
                composerClearGuard: submission.composerClearGuard,
              });
              setPromptEnhancementStatus({
                sessionId,
                tone: "error",
                text: error instanceof Error ? error.message : String(error),
              });
            });
            return;
          }
          switch (submission.runningAction) {
            case "steer": {
              const sessionId = submission.sessionSnapshot.id;
              const taskId = getActiveDesktopTaskIdForSession(sessionId);
              const queueInput = {
                sessionId,
                task,
                messageSettings: submission.messageSettings,
                visibleMessageContent: task,
                promptHistoryContent,
                ...(submission.reference
                  ? { reference: submission.reference }
                  : {}),
                contextAttachments: submission.contextAttachments,
              };
              const queueReason = isGoalCommand(task)
                ? "Goal commands start their own turn."
                : submission.contextAttachments.length > 0
                  ? "Messages with attachments start their own turn."
                  : promptEnhancement || promptEnhancementRequest
                    ? "Enhanced prompts start their own turn."
                    : taskId &&
                        getAgentControlEndpoint(taskId)?.capabilities.includes(
                          "steer",
                        )
                      ? null
                      : "This run can't take messages right now.";
              if (!taskId || queueReason) {
                queueActiveSessionMessage("back", {
                  ...queueInput,
                  ...(promptEnhancement ? { promptEnhancement } : {}),
                  ...(promptEnhancementRequest
                    ? { promptEnhancementRequest }
                    : {}),
                  composerClearGuard: submission.composerClearGuard,
                });
                if (queueReason) {
                  setPromptEnhancementStatus({
                    sessionId,
                    tone: "info",
                    text: `Message queued. ${queueReason}`,
                  });
                }
                return;
              }
              clearSessionComposerInput(
                sessionId,
                submission.composerClearGuard,
              );
              void sendAgentControl(taskId, {
                type: "steer",
                text: task,
              }).catch((error: unknown) => {
                queueActiveSessionMessage("back", {
                  ...queueInput,
                  clearComposer: false,
                });
                setPromptEnhancementStatus({
                  sessionId,
                  tone: "info",
                  text: `${error instanceof Error ? error.message : String(error)} The message was queued as the next turn instead.`,
                });
              });
              return;
            }
            case "stop-and-send": {
              const queuedMessage = queueActiveSessionMessage("front", {
                sessionId: submission.sessionSnapshot.id,
                task,
                messageSettings: submission.messageSettings,
                ...(submission.messageSettings.goalObjective
                  ? { goalObjective: submission.messageSettings.goalObjective }
                  : {}),
                visibleMessageContent: task,
                promptHistoryContent,
                ...(submission.reference
                  ? { reference: submission.reference }
                  : {}),
                ...(promptEnhancement ? { promptEnhancement } : {}),
                ...(promptEnhancementRequest
                  ? { promptEnhancementRequest }
                  : {}),
                contextAttachments: submission.contextAttachments,
                composerClearGuard: submission.composerClearGuard,
              });

              if (queuedMessage) {
                requestTaskCancellation(submission.sessionSnapshot);
              }
              return;
            }
            case "queue":
              queueActiveSessionMessage("back", {
                sessionId: submission.sessionSnapshot.id,
                task,
                messageSettings: submission.messageSettings,
                ...(submission.messageSettings.goalObjective
                  ? { goalObjective: submission.messageSettings.goalObjective }
                  : {}),
                visibleMessageContent: task,
                promptHistoryContent,
                ...(submission.reference
                  ? { reference: submission.reference }
                  : {}),
                ...(promptEnhancement ? { promptEnhancement } : {}),
                ...(promptEnhancementRequest
                  ? { promptEnhancementRequest }
                  : {}),
                contextAttachments: submission.contextAttachments,
                composerClearGuard: submission.composerClearGuard,
              });
              return;
          }
        }

        if (submission.interviewEnabled) {
          if (promptEnhancementTaskId) {
            failQueuedPromptEnhancementFollowers(
              submission.sessionSnapshot.id,
              promptEnhancementTaskId,
            );
          }
          if (promptEnhancement) {
            setPromptEnhancementPreview({
              id: `prompt-enhancement-preview-${Date.now()}-${Math.random()
                .toString(36)
                .slice(2, 8)}`,
              sessionId: submission.sessionSnapshot.id,
              content: task,
              originalContent: promptEnhancement.originalContent,
              contextAttachments: submission.contextAttachments.map(
                (attachment) => ({ ...attachment }),
              ),
            });
            void waitForPromptEnhancementPreviewFrame().then(() => {
              startChatInterview(
                task,
                submission.sessionSnapshot,
                submission.contextAttachments,
                promptEnhancement.originalContent,
                submission.composerClearGuard,
                submission.messageSettings,
                submission.conversationCutoffMessageId,
              );
            });
            return;
          }

          startChatInterview(
            task,
            submission.sessionSnapshot,
            submission.contextAttachments,
            originalTask,
            submission.composerClearGuard,
            submission.messageSettings,
            submission.conversationCutoffMessageId,
          );
          return;
        }

        const didSubmit = taskSubmission.submitTaskToSession({
          sessionSnapshot: submission.sessionSnapshot,
          task,
          contextAttachments: submission.contextAttachments,
          messageSettings: submission.messageSettings,
          clearDraft: !submission.conversationCutoffMessageId,
          composerClearGuard: submission.composerClearGuard,
          activateSession: shouldActivateSubmittedSession(
            submission.sessionSnapshot.id,
          ),
          visibleMessageContent: task,
          promptHistoryContent,
          ...(submission.reference ? { reference: submission.reference } : {}),
          ...(promptEnhancement ? { promptEnhancement } : {}),
          ...(promptEnhancementRequestOnConflict
            ? { promptEnhancementRequestOnConflict }
            : {}),
          ...(submission.conversationCutoffMessageId
            ? {
                conversationCutoffMessageId:
                  submission.conversationCutoffMessageId,
              }
            : {}),
          ...(promptEnhancementTaskId
            ? {
                onTaskStarted: (taskId: string) =>
                  rebindQueuedPromptEnhancementFollowers(
                    submission.sessionSnapshot.id,
                    promptEnhancementTaskId,
                    taskId,
                  ),
              }
            : {}),
        });

        if (!didSubmit) {
          if (promptEnhancementTaskId) {
            failQueuedPromptEnhancementFollowers(
              submission.sessionSnapshot.id,
              promptEnhancementTaskId,
            );
          }
          restoreFailedTaskHandoff(
            "The request could not start because the session is already running.",
          );
          return;
        }

        if (submission.conversationCutoffMessageId) {
          closeMessageEdit(submission.conversationCutoffMessageId);
        }
      };

      if (
        submission.promptEnhancementMode === "off" ||
        shouldDeferPromptEnhancementUntilQueuedDispatch(
          submission.promptEnhancementMode,
          submission.runningAction,
        )
      ) {
        submitActiveSessionTask(resolvedTask);
        return;
      }

      void (async (): Promise<void> => {
        const enhancementPlacement =
          resolveImmediatePromptEnhancementPlacement(submission);

        try {
          const enhancement = await enhancePromptForSubmission(
            submission,
            resolvedTask,
            enhancementPlacement,
          );
          submitActiveSessionTask(
            enhancement.task,
            resolvedTask,
            enhancement.taskId,
          );
        } catch {
          return;
        }
      })();
    },
    [
      clearSessionComposerInput,
      closeMessageEdit,
      enhancePromptForSubmission,
      failQueuedPromptEnhancementFollowers,
      getActiveDesktopTaskIdForSession,
      queueActiveSessionMessage,
      rebindQueuedPromptEnhancementFollowers,
      requestTaskCancellation,
      invalidateAttachmentMutation,
      restoreSessionComposerInput,
      shouldActivateSubmittedSession,
      startChatInterview,
      submitQuickVoiceCommand,
      taskSubmission,
      updateQueuedSessionMessages,
    ],
  );

  const submitRemoteSessionMessage = useCallback(
    (input: {
      sessionId: string;
      prompt: string;
      promptEnhancementMode: PromptEnhancementMode;
      interviewEnabled: boolean;
      goalObjective?: string;
      iterationCount?: number;
      iterationMode?: RequestIterationMode;
      runningAction?: RunningTaskMessageAction;
      contextAttachments?: ChatSessionContextAttachment[];
      preserveDraft?: boolean;
      reference?: ChatSessionMessageReference;
    }): boolean => {
      const prompt = input.prompt.trim();
      const session = state.getSessionById(input.sessionId);
      if (!prompt || !session) {
        return false;
      }
      const activeTaskId = getActiveDesktopTaskIdForSession(session.id);
      submitResolvedChatInputNeededSubmission(
        {
          kind: "active-session",
          sessionSnapshot: session,
          task: prompt,
          contextAttachments:
            input.contextAttachments ?? session.draftContextAttachments,
          runningAction: getSessionMessageRunningAction({
            session,
            activeTaskId,
            unsettledTaskId: getUnsettledDesktopTaskIdForSession(session.id),
            runningAction: input.runningAction ?? runningTaskMessageAction,
          }),
          composerClearGuard: {
            ...createComposerClearGuard(session),
            preserve:
              input.preserveDraft === true || prompt !== session.draft.trim(),
          },
          messageSettings: createSessionMessageSettings(
            session,
            input.promptEnhancementMode,
            input.interviewEnabled,
            isGoalCommand(prompt) ? undefined : input.goalObjective,
          ),
          promptEnhancementMode: input.promptEnhancementMode,
          iterationCount: input.iterationCount ?? 1,
          iterationMode: input.iterationMode ?? DEFAULT_REQUEST_ITERATION_MODE,
          interviewEnabled: input.interviewEnabled,
          ...(input.reference ? { reference: input.reference } : {}),
        },
        prompt,
      );
      return true;
    },
    [
      runningTaskMessageAction,
      getActiveDesktopTaskIdForSession,
      getUnsettledDesktopTaskIdForSession,
      state.getSessionById,
      submitResolvedChatInputNeededSubmission,
    ],
  );
  remoteSessionMessageSubmitRef.current = submitRemoteSessionMessage;

  const queueContextPackFlow = useCallback(
    (
      submission: ContextPackFlowSubmission,
      valuesByLookupKey: Record<string, string>,
    ): void => {
      const targetSession = shellStateRef.current.sessions.find(
        (session) => session.id === submission.sessionId,
      );

      if (!targetSession) {
        return;
      }

      const runningAction = getSessionMessageRunningAction({
        session: targetSession,
        activeTaskId: getActiveDesktopTaskIdForSession(targetSession.id),
        unsettledTaskId: getUnsettledDesktopTaskIdForSession(targetSession.id),
        runningAction: runningTaskMessageAction,
      });
      const insertAtFront = runningAction === "stop-and-send";
      const sessionRanks = shellStateRef.current.queuedSessionMessages
        .filter((message) => message.sessionId === targetSession.id)
        .map((message) => message.orderRank);
      const timestamp = Date.now();
      const messages = createQueuedContextPackFlowSteps({
        session: targetSession,
        flowName: submission.flowName,
        steps: submission.steps,
        valuesByLookupKey,
        availableProviders: providerChooserState.chooserProviders,
        promptEnhancementMode: submission.promptEnhancementMode,
        orderRank: insertAtFront
          ? Math.min(0, ...sessionRanks) - submission.steps.length
          : Math.max(-1, ...sessionRanks) + 1,
        timestamp,
      });
      const unsupportedImageStepIndex = messages.findIndex(
        (message) =>
          message.settings &&
          getImageAttachmentPaths(message.contextAttachments).length > 0 &&
          !modelSupportsImageInput(
            message.settings.provider,
            message.settings.model,
          ),
      );

      if (unsupportedImageStepIndex !== -1) {
        setPromptEnhancementStatus({
          sessionId: targetSession.id,
          tone: "error",
          text: `Step ${unsupportedImageStepIndex + 1}: ${createImageInputUnsupportedModelMessage(
            messages[unsupportedImageStepIndex]?.settings?.provider ??
              targetSession.provider,
            messages[unsupportedImageStepIndex]?.settings?.model ??
              targetSession.model,
          )}`,
        });
        return;
      }

      const packIds = new Set(submission.steps.map((step) => step.pack.id));

      updateQueuedSessionMessages((current) => [...current, ...messages]);
      state.applyShellState((prev) => ({
        ...prev,
        contextPacks: prev.contextPacks.map((pack) =>
          packIds.has(pack.id)
            ? { ...pack, lastUsedAt: timestamp, useCount: pack.useCount + 1 }
            : pack,
        ),
        contextPackFlows: prev.contextPackFlows.map((flow) =>
          flow.id === submission.flowId
            ? { ...flow, lastUsedAt: timestamp }
            : flow,
        ),
      }));

      if (insertAtFront) {
        requestTaskCancellation(targetSession);
      }
    },
    [
      providerChooserState.chooserProviders,
      requestTaskCancellation,
      runningTaskMessageAction,
      state.applyShellState,
      updateQueuedSessionMessages,
    ],
  );

  const handleRunContextPackFlow = useCallback(
    async (flowId: string): Promise<void> => {
      const flow = workspaceContextPackFlows.find(
        (entry) => entry.id === flowId,
      );

      if (!flow || activeMessageEditRef.current) {
        return;
      }

      const sessionId = activeComposerSession.id;
      const resolvedSteps = resolveContextPackFlowSteps(
        flow,
        state.shellState.contextPacks,
      );
      const issue = getContextPackFlowIssue(resolvedSteps);
      const packs = resolvedSteps.flatMap((entry) =>
        entry.pack ? [entry.pack] : [],
      );
      const unavailableEnhancementStepIndex = packs.findIndex(
        (pack) =>
          (pack.promptEnhancementMode ?? activePromptEnhancementMode) ===
            "web-search" && !promptEnhancementWebSearchAvailable,
      );
      const errorText =
        issue ??
        (unavailableEnhancementStepIndex === -1
          ? null
          : `Step ${unavailableEnhancementStepIndex + 1}: ${PROMPT_ENHANCEMENT_WEB_SEARCH_UNAVAILABLE_REASON}`);

      if (errorText) {
        setPromptEnhancementStatus({
          sessionId,
          tone: "error",
          text: errorText,
        });
        return;
      }

      const steps: ContextPackFlowRunStep[] = await Promise.all(
        packs.map(async (pack) => ({
          pack,
          contextAttachments: await revalidateContextPackAttachments(
            pack.contextAttachments,
          ),
        })),
      );
      const session = state.getSessionById(sessionId);

      if (!session) {
        return;
      }

      const submission: ContextPackFlowSubmission = {
        kind: "context-pack-flow",
        flowId: flow.id,
        sessionId,
        flowName: flow.name,
        steps,
        promptEnhancementMode: activePromptEnhancementMode,
      };
      const rememberedValues = session.promptVariables ?? {};
      const placeholders = collectContextPackFlowPlaceholders(
        packs,
        rememberedValues,
      );

      if (placeholders.length > 0) {
        setChatInputNeeded({ submission, placeholders, rememberedValues });
        return;
      }

      queueContextPackFlow(submission, rememberedValues);
    },
    [
      activeComposerSession.id,
      activePromptEnhancementMode,
      promptEnhancementWebSearchAvailable,
      queueContextPackFlow,
      state.getSessionById,
      state.shellState.contextPacks,
      workspaceContextPackFlows,
    ],
  );

  const cancelChatInputNeeded = useCallback((): void => {
    setChatInputNeeded(null);
  }, []);

  const completeChatInputNeeded = useCallback(
    (valuesByLookupKey: Record<string, string>, remember: boolean): void => {
      if (!chatInputNeeded) {
        return;
      }

      const { submission, rememberedValues } = chatInputNeeded;

      setChatInputNeeded(null);

      if (remember && submission.kind !== "quick-task") {
        state.updateSessionById(
          submission.kind === "context-pack-flow"
            ? submission.sessionId
            : submission.sessionSnapshot.id,
          (session) =>
            withSessionPromptVariables(session, {
              ...session.promptVariables,
              ...valuesByLookupKey,
            }),
        );
      }

      if (submission.kind === "context-pack-flow") {
        queueContextPackFlow(submission, {
          ...rememberedValues,
          ...valuesByLookupKey,
        });
        return;
      }

      submitResolvedChatInputNeededSubmission(
        submission,
        replaceChatInputNeededPlaceholders(submission.task, {
          ...rememberedValues,
          ...valuesByLookupKey,
        }),
      );
    },
    [
      chatInputNeeded,
      queueContextPackFlow,
      state.updateSessionById,
      submitResolvedChatInputNeededSubmission,
    ],
  );

  const handleSend = (
    draft = activeComposerSession.draft,
    iterationCount = 1,
    iterationMode: RequestIterationMode = DEFAULT_REQUEST_ITERATION_MODE,
    goalObjective?: string,
  ): void => {
    const task = expandReviewChangesCommand(draft.trim());
    const goalCommand = isGoalCommand(task);
    if (
      task === "/goal pause" &&
      getActiveDesktopTaskIdForSession(activeComposerSession.id)
    ) {
      requestTaskCancellation(activeComposerSession);
      return;
    }
    const currentEdit = activeMessageEditRef.current;
    const activeComposerTaskId = getActiveDesktopTaskIdForSession(
      activeComposerSession.id,
    );
    const activePromptEnhancementInput = activeComposerTaskId
      ? activePromptEnhancementInputsRef.current.get(activeComposerTaskId)
      : undefined;

    if (
      !task ||
      activeSessionImageInputError ||
      (currentEdit &&
        (activeSessionPromptEnhancementBusy || activeComposerTaskId)) ||
      (!currentEdit && activePromptEnhancementInput === task) ||
      (!goalCommand && promptEnhancementUnavailableReason)
    ) {
      return;
    }

    const committedHistorySession =
      !currentEdit && composerState.isHistoryPreviewActive
        ? composerState.commitHistoryPreview()
        : null;

    if (
      !currentEdit &&
      composerState.isHistoryPreviewActive &&
      !committedHistorySession
    ) {
      return;
    }

    const renderedSessionSnapshot =
      currentEdit?.session ?? committedHistorySession ?? activeComposerSession;
    const currentSessionSnapshot =
      currentEdit || committedHistorySession
        ? null
        : state.getSessionById(renderedSessionSnapshot.id);
    const sessionSnapshot = createComposerSubmissionSessionSnapshot(
      renderedSessionSnapshot,
      currentSessionSnapshot,
      draft,
    );
    const contextAttachments = sessionSnapshot.draftContextAttachments.map(
      (attachment) => ({ ...attachment }),
    );
    const selectedPromptEnhancementMode =
      sessionSnapshot.temporaryPackSettings?.promptEnhancementMode ??
      currentEdit?.promptEnhancementMode ??
      promptEnhancementMode;
    const submission: ChatInputNeededSubmission = {
      kind: "active-session",
      sessionSnapshot,
      task,
      contextAttachments,
      composerClearGuard: createComposerClearGuard(sessionSnapshot),
      messageSettings: createSessionMessageSettings(
        sessionSnapshot,
        selectedPromptEnhancementMode,
        sessionSnapshot.temporaryPackSettings?.interviewEnabled ??
          currentEdit?.interviewEnabled ??
          chatInterviewEnabled,
        !currentEdit && !goalCommand ? goalObjective : undefined,
      ),
      promptEnhancementMode: selectedPromptEnhancementMode,
      iterationCount: currentEdit ? 1 : iterationCount,
      iterationMode,
      interviewEnabled:
        sessionSnapshot.temporaryPackSettings?.interviewEnabled ??
        currentEdit?.interviewEnabled ??
        chatInterviewEnabled,
      runningAction: currentEdit
        ? null
        : getSessionMessageRunningAction({
            session: sessionSnapshot,
            activeTaskId: activeComposerTaskId,
            unsettledTaskId: getUnsettledDesktopTaskIdForSession(
              sessionSnapshot.id,
            ),
            runningAction:
              activeSessionPromptEnhancementBusy ||
              Boolean(activePromptEnhancementInput)
                ? "queue"
                : runningTaskMessageAction,
          }),
      ...(currentEdit
        ? {
            conversationCutoffMessageId: currentEdit.messageId,
          }
        : {}),
    };

    const rememberedValues = sessionSnapshot.promptVariables ?? {};

    if (
      !goalCommand &&
      requestChatInputNeededValues(submission, rememberedValues)
    ) {
      return;
    }

    submitResolvedChatInputNeededSubmission(
      submission,
      goalCommand
        ? task
        : replaceChatInputNeededPlaceholders(task, rememberedValues),
    );
  };

  const conversationPromptEnhancementPreview =
    promptEnhancementPreview?.sessionId === state.activeSession.id
      ? {
          id: promptEnhancementPreview.id,
          content: promptEnhancementPreview.content,
          originalContent: promptEnhancementPreview.originalContent,
          contextAttachments: promptEnhancementPreview.contextAttachments,
        }
      : null;
  const activePromptEnhancementEditMessageId =
    getActivePromptEnhancementEditMessageId(state.activeSession);
  const activeEditingMessageId =
    messageEdit?.sourceSessionId === state.activeSession.id
      ? messageEdit.messageId
      : activePromptEnhancementEditMessageId;
  const editingPromptEnhancement = activePromptEnhancementEditMessageId
    ? { messageId: activePromptEnhancementEditMessageId }
    : null;
  const activeSessionExecuting =
    getSessionOverviewStatus(state.activeSession) === "running" &&
    !activeSessionPromptEnhancementBusy;
  const activeWorkspaceTaskRunning = useMemo(() => {
    const workspace = state.activeSession.workspace;
    if (!workspace) return false;
    const workspaceKey = createWorkspaceRootKey(workspace);
    return state.shellState.sessions.some(
      (session) =>
        session.workspace !== null &&
        createWorkspaceRootKey(session.workspace) === workspaceKey &&
        getSessionOverviewStatus(session) === "running",
    );
  }, [state.activeSession.workspace, state.shellState.sessions]);
  const savedPoseScenes = useMemo(
    () => getSavedPoseScenes(state.shellState.sessions),
    [state.shellState.sessions],
  );
  const sidebarSessions = useMemo(
    () =>
      state.filteredSessions.filter((session) => !isQuickVoiceSession(session)),
    [state.filteredSessions],
  );

  return {
    isDesktop,
    hasHydrated: state.hasHydrated,
    flushPersistence: state.flushPersistence,
    fileManager: {
      knownWorkspaceRoots: state.shellState.recentWorkspaces,
      onRoute: applyFileManagerInvocationRoute,
    },
    quickVoiceSettingsLoaded:
      runtime.userDesktopSettingsLoaded &&
      runtime.userSpeechToTextSettingsLoaded,
    submitQuickVoiceCommand,
    clearQuickTaskHistory,
    fileDrop,
    workspaceChat: {
      attachPaths: (paths: string[]) =>
        handleAttachPaths(paths, "active-session"),
      appendText: (text: string) =>
        handleAppendDroppedText(text, "active-session"),
    },
    voiceInputOverlay: {
      visible:
        speechInput.starting ||
        speechInput.recording ||
        speechInput.transcribing,
      starting: speechInput.starting,
      recording: speechInput.recording,
      transcribing: speechInput.transcribing,
      level: speechInput.level,
      statusText: speechInput.statusText,
      statusTone: speechInput.statusTone,
      onAction: handleSpeechInputAction,
      onCancel: speechInput.cancelSpeechInput,
    },
    quickTask: {
      session: quickTaskSession,
      visibleMessages: quickTaskVisibleMessages,
      workspaceRoot:
        quickTaskSession?.workspace ?? state.activeSession.workspace,
      onOpenWorkspaceFile: handleOpenQuickTaskWorkspaceFile,
      onOpenLocalFile: handleOpenLocalFile,
      canClearHistory: Boolean(
        quickTaskSession &&
        (quickTaskSession.messages.length > 0 ||
          quickTaskSession.promptHistory.length > 0 ||
          quickTaskSession.promptContextHistory.length > 0 ||
          quickTaskSession.sessionMemory.length > 0),
      ),
      status: quickTaskSession
        ? getSessionOverviewStatus(quickTaskSession)
        : "empty",
    },
    catalogOpen: state.catalogOpen,
    setCatalogOpen: state.setCatalogOpen,
    hasAnyProvider: providerChooserState.hasAnyProvider,
    hasRunningSession,
    chatViewOperationIds,
    titlebar: {
      shutdownWhenIdle,
      providerStatuses: providerChooserState.activeProviderStats,
      onMinimizeWindow: windowControls.onMinimizeWindow,
      onToggleMaximizeWindow: windowControls.onToggleMaximizeWindow,
      onCloseWindow: windowControls.onCloseWindow,
    },
    attachMediaAssetToChat,
    createPoseChat,
    updatePoseScene,
    savedPoseScenes,
    renamePoseScene: handleRemoteRenameSession,
    openProviderSettings: () => settingsActions.openSettings("providers"),
    sidebar: {
      totalSessions:
        state.shellState.sessions.length - (quickTaskSession ? 1 : 0),
      activeSessionId: state.activeSession.id,
      filteredSessions: sidebarSessions,
      queuedSessionMessages: state.shellState.queuedSessionMessages,
      sessionScopeFilter: state.sessionScopeFilter,
      sessionStatusFilters: state.sessionStatusFilters,
      sessionSearchQuery: state.sessionSearchQuery,
      sessionProjectFilter: state.sessionProjectFilter,
      inactiveSessionArchiveDays:
        runtime.userDesktopSettings.inactiveSessionArchiveDays,
      archivedSessionRetentionDays:
        runtime.userDesktopSettings.archivedSessionRetentionDays,
      sessionProjectFacets: state.sessionProjectFacets,
      sessionTagFacets: state.sessionTagFacets,
      sessionTagFilters: state.sessionTagFilters,
      onSessionScopeFilterChange: state.setSessionScopeFilter,
      onSessionStatusFiltersChange: state.setSessionStatusFilters,
      onSessionSearchQueryChange: state.setSessionSearchQuery,
      onSessionProjectFilterChange: state.setSessionProjectFilter,
      onSessionTagFilterToggle: lifecycleActions.toggleSessionTagFilter,
      onCreateSession: () => handleCreateSession(),
      onActivateSession: state.setActiveSessionId,
      onArchiveSession: lifecycleActions.archiveSession,
      onDeleteSession: lifecycleActions.deleteSession,
      onTogglePinnedSession: lifecycleActions.togglePinnedSession,
      onDuplicateSession: (sessionId: string) =>
        lifecycleActions.cloneSession(sessionId, "duplicate"),
      onShareSessionMessage: messageSharing.shareSessionMessage,
      onResetSessionTime: lifecycleActions.resetSessionTime,
      onMoveSessionToTop: lifecycleActions.moveSessionToTop,
      onExportSessions: lifecycleActions.exportSessions,
      onImportSessions: lifecycleActions.importSessions,
    },
    header: {
      activeSession: state.activeSession,
      currentSessionTitle,
      isRenamingSession: state.isRenamingSession,
      renameValue: state.renameValue,
      canRenameSession: canRenameSession(state.activeSession),
      canDeleteSession: canDeleteSession(state.activeSession),
      canEditSessionMetadata: !isQuickVoiceSession(state.activeSession),
      canPinSession: canPinSession(state.activeSession),
      canBranchSession: canDuplicateSession(state.activeSession),
      primaryTaskRunning: activeSessionExecuting,
      workspaceTaskRunning: activeWorkspaceTaskRunning,
      showClearSessionHistory: isQuickVoiceSession(state.activeSession),
      canClearSessionHistory:
        isQuickVoiceSession(state.activeSession) &&
        (state.activeSession.messages.length > 0 ||
          state.activeSession.promptHistory.length > 0 ||
          state.activeSession.promptContextHistory.length > 0 ||
          state.activeSession.sessionMemory.length > 0),
      activeRunModeLabel: activeRunModeMeta.label,
      activeRunModeBadgeClassName: activeRunModeMeta.badgeClassName,
      isUsingWorkspaceDefaultMode,
      runtimeSnapshot: runtime.runtimeSnapshot,
      runtimeLoading: runtime.runtimeLoading,
      runtimeError: runtime.runtimeError,
      onTagCommit: lifecycleActions.commitSessionTags,
      onGitBranchCommit: (branchName: string | null) =>
        lifecycleActions.commitSessionGitBranch(
          branchName,
          runtime.userDesktopSettings.syncBranchVariable,
        ),
      onPromptVariablesCommit: lifecycleActions.commitSessionPromptVariables,
      onTogglePinnedSession: () =>
        lifecycleActions.togglePinnedSession(state.activeSession.id),
      onBranchSession: () =>
        lifecycleActions.cloneSession(state.activeSession.id, "branch"),
      onRenameValueChange: state.setRenameValue,
      onRenameCommit: handleRenameCommit,
      onRenameCancel: handleRenameCancel,
      onSelectFolder: handleSelectFolder,
      onCreateSession: () => handleCreateSession(),
      onStartRename: () => {
        state.setRenameValue(currentSessionTitle);
        state.setIsRenamingSession(true);
      },
      onClearSessionHistory: clearQuickTaskHistory,
      onDeleteSession: () =>
        lifecycleActions.deleteSession(state.activeSession.id),
    },
    conversation: {
      visibleMessages: state.visibleMessages,
      promptEnhancementPreview: conversationPromptEnhancementPreview,
      workspaceRoot: state.activeSession.workspace,
      aiContextMessageLimit,
      isSessionRunning:
        activeSessionExecuting || activeSessionPromptEnhancementBusy,
      bottomRef: state.bottomRef,
      showScrollToTopButton: state.showScrollToTopButton,
      onScrollToTop: state.scrollToTop,
      showScrollToNewestButton: state.showScrollToNewestButton,
      onScrollToNewest: state.scrollToNewest,
      onRetryTask: taskSubmission.handleRetryTask,
      onRetryMessage: taskSubmission.handleRetryMessage,
      onEditMessage: taskSubmission.handleEditMessage,
      onStartEditMessage: handleStartMessageEdit,
      activeEditingMessageId,
      editingPromptEnhancement,
      onCancelPromptEnhancement: activeSessionPromptEnhancementBusy
        ? handleCancel
        : undefined,
      onContinueTask: taskSubmission.handleContinueTask,
      onPickSuggestion: (suggestion: string) => {
        composerState.handleDraftChange(suggestion);
        window.requestAnimationFrame(() => {
          document
            .querySelector<HTMLTextAreaElement>(".app-composer-textarea")
            ?.focus();
        });
      },
      onSendSuggestion: (suggestion: string) => handleSend(suggestion),
      onSaveMessageAsContextPack: handleSaveMessageAsContextPack,
      onShareMessage: messageSharing.shareMessage,
      getMessageReferenceTitle: messageSharing.getReferenceTitle,
      onOpenMessageReference: messageSharing.openReference,
      navigationRequestMessageId: messageSharing.navigationRequestMessageId,
      onNavigationRequestHandled: messageSharing.clearNavigationRequest,
      onOpenWorkspaceFile: handleOpenWorkspaceFile,
      onOpenLocalFile: handleOpenLocalFile,
      onOpenAttachment: handleOpenAttachment,
      voicePlayback: {
        supported: voice.supported,
        errorText: voice.errorText,
        onDismissError: voice.dismissError,
        speakingMessageId: voice.speakingMessageId,
        onSpeakMessage: voice.speakMessage,
        onOpenInStudio: voice.openInStudio,
        onSaveSpeech: voice.canSaveAudio ? voice.saveAudio : undefined,
        onStopSpeaking: voice.stopSpeaking,
      },
    },
    shareMessageDialog: messageSharing.dialog,
    attachmentImagePreview: {
      preview: attachmentImagePreview,
      onOpenChange: (open: boolean) => {
        if (!open) {
          handleCloseAttachmentImagePreview();
        }
      },
    },
    filePreview: {
      preview: filePreview,
      markdownContext: filePreviewMarkdownContext,
      onOpenChange: (open: boolean) => {
        if (!open) {
          handleCloseFilePreview();
        }
      },
      onOpenExternal: handleOpenFilePreviewExternally,
    },
    chatInterview: {
      state: chatInterview,
      onClose: closeChatInterview,
      onValueChange: updateChatInterviewValue,
      onToggleComment: toggleChatInterviewComment,
      onCommentChange: updateChatInterviewComment,
      onSkipField: skipChatInterviewField,
      onStartNow: startTaskFromChatInterviewNow,
      onSubmitAnswers: () => void submitChatInterviewAnswers(),
    },
    inputNeeded: chatInputNeeded
      ? {
          placeholders: chatInputNeeded.placeholders,
          onCancel: cancelChatInputNeeded,
          onComplete: (valuesByLookupKey: Record<string, string>) =>
            completeChatInputNeeded(valuesByLookupKey, false),
          ...(chatInputNeeded.submission.kind === "context-pack-flow" ||
          (chatInputNeeded.submission.kind === "active-session" &&
            !isQuickVoiceSession(chatInputNeeded.submission.sessionSnapshot))
            ? {
                onCompleteAndRemember: (
                  valuesByLookupKey: Record<string, string>,
                ) => completeChatInputNeeded(valuesByLookupKey, true),
              }
            : {}),
        }
      : null,
    composer: {
      activeSession: activeComposerSession,
      editingMessageId: activeMessageEdit?.messageId ?? null,
      chooserProviders: providerChooserState.chooserProviders,
      activeRunMode,
      activeRunModeMeta,
      defaultRunMode,
      defaultReasoning: normalizedEffectiveReasoning,
      workspaceContextWindow: workspaceSnapshotMatchesSession
        ? runtime.runtimeSnapshot?.contextWindow
        : undefined,
      activeReasoning,
      isUsingWorkspaceDefaultMode,
      isUsingWorkspaceDefaultReasoning,
      defaultAdaptiveControllerEnabled,
      hasActiveWorkspace,
      workspaceLocked,
      workspaceSwitchBlocked,
      recentWorkspaces: state.shellState.recentWorkspaces,
      composerWorkspaceLabel: memorySummaryState.composerWorkspaceLabel,
      sessionMemoryDescription: memorySummaryState.sessionMemoryDescription,
      workspaceMemoryDescription: memorySummaryState.workspaceMemoryDescription,
      globalMemoryDescription: memorySummaryState.globalMemoryDescription,
      uiControlDescription,
      isGlobalMemoryAvailable: memorySummaryState.isGlobalMemoryAvailable,
      isGlobalMemoryActive: memorySummaryState.isGlobalMemoryActive,
      isWorkspaceMemoryAvailable: memorySummaryState.isWorkspaceMemoryAvailable,
      isWorkspaceMemoryActive: memorySummaryState.isWorkspaceMemoryActive,
      isUiControlAvailable,
      interviewEnabled: activeChatInterviewEnabled,
      interviewDisabled: !isDesktop || chatInterviewBusy,
      interviewDescription: isDesktop
        ? "Ask focused precheck questions before starting the task."
        : "Task interviews are available in the desktop app.",
      promptEnhancementMode: activePromptEnhancementMode,
      promptEnhancementWebSearchAvailable,
      promptEnhancementWebSearchUnavailableReason:
        PROMPT_ENHANCEMENT_WEB_SEARCH_UNAVAILABLE_REASON,
      statusMessage:
        promptEnhancementStatus?.sessionId === activeComposerSession.id
          ? promptEnhancementStatus
          : null,
      onStatusMessageDismiss: dismissPromptEnhancementStatus,
      contextAttachments: activeComposerSession.draftContextAttachments,
      contextPacks: workspaceContextPacks,
      contextPackFlows: {
        flows: workspaceContextPackFlows,
        onRun: handleRunContextPackFlow,
        onSave: handleSaveContextPackFlow,
        onDelete: handleDeleteContextPackFlow,
      },
      matchedContextPackIds,
      imageInputSupported: activeSessionImageInputSupported,
      imageInputDisabledReason: activeSessionImageInputSupported
        ? null
        : createImageInputUnsupportedModelMessage(
            activeComposerSession.provider,
            activeComposerSession.model,
          ),
      speechInput: {
        live: {
          replyPlayback: {
            enabled:
              voice.conversationAutoSpeak === "auto" ||
              (voice.conversationAutoSpeak === "default" &&
                voice.autoSpeakResponses),
            onChange: (enabled: boolean) =>
              voice.setConversationAutoSpeak(enabled ? "auto" : "manual"),
          },
          inputDeviceId: runtime.userSpeechToTextSettings.inputDeviceId,
          onSpeechStart: voice.stopSpeaking,
          onTranscript: async (prompt: string) => {
            const sent = submitRemoteSessionMessage({
              sessionId: activeComposerSession.id,
              prompt,
              promptEnhancementMode: "off",
              interviewEnabled: false,
              runningAction: "stop-and-send",
            });
            if (!sent)
              throw new Error(
                "The voice message could not be sent. Retry the text below.",
              );
          },
        },
        provider: runtime.userSpeechToTextSettings.activeProvider,
        browserSupported: speechInput.browserSupported,
        enabled: speechInput.enabled,
        recording: speechInput.recording,
        transcribing: speechInput.transcribing,
        statusText: speechInput.statusText,
        statusTone: speechInput.statusTone,
        autoTranslateToEnglish:
          runtime.userSpeechToTextSettings.autoTranslateToEnglish,
        autoFormat: runtime.userSpeechToTextSettings.autoFormat,
        onAction: handleSpeechInputAction,
        onProcessingChange: runtime.handleSpeechToTextProcessingSave,
        onStatusDismiss: speechInput.dismissStatus,
      },
      canSendMessage: canComposeMessage,
      sendDisabledReason: activeSessionSendDisabledReason,
      canSteerRunningTask: activeSessionCanSteer,
      runningTaskMessageAction: activeSessionPromptEnhancementBusy
        ? "queue"
        : runningTaskMessageAction,
      queuedMessages: activeSessionQueuedMessages.map((message) => {
        const blockingIteration = getBlockingRequestIteration(
          message,
          activeSessionQueuedMessages,
        );
        return {
          id: message.id,
          content: message.visibleMessageContent ?? message.task,
          ...(message.iteration ? { iteration: message.iteration } : {}),
          ...(blockingIteration?.iteration
            ? { waitingForIteration: blockingIteration.iteration.index }
            : {}),
          attachments: message.contextAttachments,
          ...(message.promptEnhancementRequest
            ? {
                promptEnhancementMode: message.promptEnhancementRequest.mode,
              }
            : {}),
          status: message.status,
          ...(message.failureMessage
            ? { failureMessage: message.failureMessage }
            : {}),
          createdAt: message.createdAt,
        };
      }),
      onSelectFolder: handleSelectFolder,
      onWorkspaceSelection: applyWorkspaceSelection,
      onWorkspaceRemoval: removeWorkspaceFromHistory,
      onSessionModelSelection: handleSessionModelSelection,
      onSessionModeSelection: handleSessionModeSelection,
      onParallelAgentModeSelection: handleParallelAgentModeSelection,
      onGoalModeSelection: handleGoalModeSelection,
      onAdaptiveControllerOverrideChange:
        handleAdaptiveControllerOverrideChange,
      onSessionReasoningSelection: handleSessionReasoningSelection,
      onContextWindowChange: (
        contextWindow:
          | import("@machdoch/fleet-protocol/context-window").ContextWindow
          | undefined,
      ) => {
        if (activeMessageEditRef.current) {
          updateMessageEditSession((session) => ({
            ...session,
            contextWindow,
            updatedAt: Date.now(),
          }));
          return;
        }
        state.applyShellState((previous) => ({
          ...previous,
          sessions: previous.sessions.map((session) =>
            session.id === state.activeSessionId
              ? { ...session, contextWindow, updatedAt: Date.now() }
              : session,
          ),
        }));
      },
      onSessionMemoryEnabledChange: handleSessionMemoryEnabledChange,
      onForgetSessionMemory: (memoryId: string) =>
        forgetSessionMemory(activeComposerSession.id, memoryId),
      memorySourceSessions,
      workspaceMemoryEntries: runtime.workspaceMemoryEntries,
      globalMemoryEntries: runtime.userMemorySettings.entries,
      onUseWorkspaceMemoryChange: handleUseWorkspaceMemoryChange,
      onUseGlobalMemoryChange: handleUseGlobalMemoryChange,
      onUiControlEnabledChange: handleUiControlEnabledChange,
      onFastModeChange: handleFastModeChange,
      onInterviewEnabledChange: handleInterviewEnabledChange,
      onPromptEnhancementModeChange: handlePromptEnhancementModeChange,
      onSelectContextFiles: () =>
        handleSelectAttachments("active-session", "files"),
      onSelectContextFolders: () =>
        handleSelectAttachments("active-session", "folders"),
      onSelectContextImages: () =>
        handleSelectAttachments("active-session", "images"),
      onPasteContextImages: (files: File[]) =>
        handlePasteContextImages(files, "active-session"),
      onOpenContextAttachment: (attachment: ChatSessionContextAttachment) =>
        handleOpenAttachment(attachment, activeComposerSession.workspace),
      onRemoveContextAttachment: (attachmentId: string) =>
        handleRemoveContextAttachment("active-session", attachmentId),
      onClearContextAttachments: () =>
        handleClearContextAttachments("active-session"),
      onSaveContextPack: handleSaveContextPack,
      onApplyContextPack: handleApplyContextPack,
      onResetTemporaryContextPack: handleResetTemporaryContextPack,
      onDeleteContextPack: handleDeleteContextPack,
      onExportContextPacks: handleExportContextPacks,
      onImportContextPacks: handleImportContextPacks,
      onDraftChange: activeMessageEdit
        ? (value: string) =>
            updateMessageEditSession((session) => ({
              ...session,
              draft: value,
              updatedAt: Date.now(),
            }))
        : composerState.handleDraftChange,
      onComposerHistoryNavigation: activeMessageEdit
        ? () => {}
        : composerState.handleComposerHistoryNavigation,
      onRunningTaskMessageActionChange: setRunningTaskMessageAction,
      onQueuedMessageChange: handleQueuedMessageChange,
      onQueuedMessageMove: handleQueuedMessageMove,
      onQueuedMessageReorder: handleQueuedMessageReorder,
      onQueuedMessageRemove: handleQueuedMessageRemove,
      onQueuedMessageRetry: handleQueuedMessageRetry,
      onQueuePausedChange: (paused: boolean) =>
        handleQueuePausedChange(state.activeSession.id, paused),
      onQueuedMessageSelectContextAttachments:
        handleSelectQueuedMessageAttachments,
      onQueuedMessagePasteContextImages: handlePasteQueuedMessageImages,
      onQueuedMessageRemoveContextAttachment:
        handleQueuedMessageRemoveContextAttachment,
      onQueuedMessageClearContextAttachments:
        handleQueuedMessageClearContextAttachments,
      onSend: handleSend,
      onCancel: activeMessageEdit
        ? () => handleCancelMessageEdit(activeMessageEdit.messageId)
        : handleCancel,
      isExecuting: activeSessionExecuting,
      isPromptEnhancementActive: activeSessionPromptEnhancementBusy,
    },
    quickTaskComposer: {
      draft: quickTaskDraft,
      draftRevision: quickTaskSession?.draftUpdatedAt ?? 0,
      chooserProviders: providerChooserState.chooserProviders,
      provider: quickTaskProvider,
      model: quickTaskModel,
      autopilotEnabled: quickTaskEffectiveRunMode === "machdoch",
      globalMemoryAvailable: quickTaskGlobalMemoryAvailable,
      globalMemoryEnabled: quickTaskGlobalMemoryEnabled,
      uiControlAvailable: isUiControlAvailable,
      uiControlEnabled: isUiControlAvailable && quickTaskUiControlEnabled,
      contextAttachments: quickTaskContextAttachments,
      imageInputSupported: quickTaskImageInputSupported,
      imageInputDisabledReason: quickTaskImageInputSupported
        ? null
        : createImageInputUnsupportedModelMessage(
            quickTaskProvider,
            quickTaskModel,
          ),
      canSend: quickTaskCanSend,
      sendDisabledReason: quickTaskImageInputError,
      isExecuting: quickTaskSession
        ? getSessionOverviewStatus(quickTaskSession) === "running"
        : false,
      onModelSelection: handleQuickTaskModelSelection,
      onAutopilotChange: handleQuickTaskAutopilotChange,
      onSelectContextFiles: () =>
        handleSelectAttachments("quick-task", "files"),
      onSelectContextFolders: () =>
        handleSelectAttachments("quick-task", "folders"),
      onSelectContextImages: () =>
        handleSelectAttachments("quick-task", "images"),
      onPasteContextImages: (files: File[]) =>
        handlePasteContextImages(files, "quick-task"),
      onOpenContextAttachment: (attachment: ChatSessionContextAttachment) =>
        handleOpenAttachment(
          attachment,
          quickTaskSession?.workspace ?? state.activeSession.workspace,
        ),
      onRemoveContextAttachment: (attachmentId: string) =>
        handleRemoveContextAttachment("quick-task", attachmentId),
      onClearContextAttachments: () =>
        handleClearContextAttachments("quick-task"),
      onGlobalMemoryChange: handleQuickTaskGlobalMemoryChange,
      onUiControlChange: handleQuickTaskUiControlChange,
      onDraftChange: setQuickTaskDraft,
      onSend: handleQuickTaskDraftSend,
      onCancel: handleQuickTaskCancel,
    },
    instructionManagement: {
      workspaceRoot: state.activeSession.workspace,
      registry: instructionRegistry,
      loading: instructionRegistryLoading,
      saving: instructionRegistrySaving,
      message: instructionRegistryMessage,
      onRefresh: refreshInstructionRegistry,
      onSave: handleInstructionSave,
    },
    workspaceManagement: {
      workspaceRoots: state.shellState.recentWorkspaces,
      memorySourceSessions,
      workspaceMemoryDefaultEnabled:
        runtime.userMemorySettings.workspaceDefaultEnabled !== false,
      loading: !state.hasHydrated,
      onAdd: addWorkspaceToHistory,
      onRemove: removeWorkspaceFromHistory,
      onRelink: relinkWorkspaceInHistory,
      onLoadMemory: loadWorkspaceMemoryEntries,
      onForgetMemory: forgetManagedWorkspaceMemory,
      onConfigurationChanged: async (workspaceRoot: string) => {
        if (
          state.activeSession.workspace &&
          createWorkspaceRootKey(state.activeSession.workspace) ===
            createWorkspaceRootKey(workspaceRoot)
        ) {
          await runtime.refreshWorkspaceRuntimeSnapshot(workspaceRoot);
        }
      },
    },
    settingsDialog: {
      settingsSection: state.settingsSection,
      onSettingsSectionChange: state.setSettingsSection,
      effectiveWorkspaceMode: defaultRunMode,
      ...createRuntimeSettingsControls(runtime, memorySourceSessions),
      voiceSetup: createRuntimeVoiceSettingsControls(
        runtime,
        createDeviceVoicePreferences(voice, speechInput, speechInputDevices),
        {
          onRefreshSpeechInputDevices: speechInputDevices.refresh,
          onAutoSpeakResponsesChange: voice.setAutoSpeakResponses,
          onAnswerModeChange: voice.setAnswerMode,
          conversationAutoSpeak: voice.conversationAutoSpeak,
          conversationProfileId: voice.conversationProfileId,
          conversationProfiles: voice.conversationProfiles,
          onConversationProfileChange: voice.setConversationProfile,
          onConversationAutoSpeakChange: voice.setConversationAutoSpeak,
          onPreferredVoiceChange: voice.setPreferredVoiceURI,
          onRateChange: voice.setRate,
        },
      ),
    },
  };
};
