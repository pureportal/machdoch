import { SessionAdaptiveControllerPicker } from "./adaptive-controller-picker";
import { ContextWindowPicker } from "./context-window-picker";
import { SessionPromptEnhancementPicker } from "./prompt-enhancement-picker";
import {
  AskIcon,
  ExecuteIcon,
  GlobalMemoryIcon,
  InterviewIcon,
  FullAccessIcon,
  ModelIcon,
  OffIcon,
  ParallelAgentsIcon,
  ReadOnlyIcon,
  SessionMemoryIcon,
  StopIcon,
  UiControlIcon,
  WorkspaceMemoryIcon,
  getParallelAgentOptions,
  GOAL_ADAPTIVE_CONTROLLER_DISABLED_REASON,
} from "@machdoch/product-ui";
import { ReasoningIcons } from "@machdoch/product-ui";
import { reportsGoalCost } from "@machdoch/fleet-protocol/runtime-options";
import { GoalControl, GoalTrigger } from "@machdoch/product-ui";
import { useGoalDraft } from "@machdoch/product-ui";
import type { ProductShell } from "@machdoch/fleet-protocol";
import { Mic, Volume2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { AgentComposer } from "./agent-composer";
import { ComposerNotification } from "./composer-notification";
import { ChatInputNeededDialog } from "./chat-input-needed-dialog";
import {
  extractChatInputNeededPlaceholders,
  replaceChatInputNeededPlaceholders,
  type ChatInputNeededPlaceholder,
} from "./chat-input-needed-placeholders";
import type { RequestIterationMode } from "./model";
import type { RemoteComposerProps } from "@machdoch/product-ui";
import { toContextAttachment } from "./remote-attachments";
import type { RemoteAttachmentControls } from "./remote-attachments";
import {
  ComposerModelPicker,
  rememberRecentComposerModel,
  useRecentComposerModels,
} from "@machdoch/product-ui";
import {
  OptionMenu,
  WorkspaceMenu,
  type OptionMenuItem,
} from "@machdoch/product-ui/composer-controls";
import { MemoryDialog } from "@machdoch/product-ui";
import { useComposerDraft } from "@machdoch/product-ui/composer-controls";

type ProductComposer = NonNullable<ProductShell["composer"]>;
const WORKSPACE_DEFAULT_VALUE = "workspace-default";

interface InputNeededSubmission {
  task: string;
  placeholders: ChatInputNeededPlaceholder[];
  iterationCount: number | undefined;
  iterationMode: RequestIterationMode | undefined;
}

const REASONING_OPTIONS: Record<
  ProductComposer["reasoningOptions"][number],
  Omit<OptionMenuItem, "value">
> = {
  default: {
    label: "Provider default",
    description: "Use the model's default reasoning effort.",
    icon: ReasoningIcons.default,
  },
  none: {
    label: "None",
    description: "Use the lowest available reasoning setting.",
    icon: ReasoningIcons.none,
  },
  minimal: {
    label: "Minimal",
    description: "Prefer minimal reasoning where supported.",
    icon: ReasoningIcons.minimal,
  },
  low: {
    label: "Low",
    description: "Favor speed and lower token use.",
    icon: ReasoningIcons.low,
  },
  medium: {
    label: "Medium",
    description: "Balance quality, cost, and latency.",
    icon: ReasoningIcons.medium,
  },
  high: {
    label: "High",
    description: "Spend more effort on complex tasks.",
    icon: ReasoningIcons.high,
  },
  xhigh: {
    label: "XHigh",
    description: "Use extended effort for long-horizon tasks.",
    icon: ReasoningIcons.xhigh,
  },
  max: {
    label: "Max",
    description: "Use the highest mapped reasoning effort.",
    icon: ReasoningIcons.max,
  },
  ultra: {
    label: "Ultra",
    description: "Use maximum reasoning effort.",
    icon: ReasoningIcons.ultra,
  },
  aeon: {
    label: "Aeon",
    description: "Keep working until stopped.",
    icon: ReasoningIcons.aeon,
  },
};

const MODE_OPTION_BY_VALUE: Record<"ask" | "machdoch", OptionMenuItem> = {
  machdoch: {
    value: "machdoch",
    label: "Machdoch",
    description: "Use all available tools and verify the work.",
    icon: ExecuteIcon,
  },
  ask: {
    value: "ask",
    label: "Ask mode",
    description: "Use read-only tools.",
    icon: AskIcon,
  },
};

const MODE_OPTIONS = [MODE_OPTION_BY_VALUE.machdoch, MODE_OPTION_BY_VALUE.ask];

const PARALLEL_AGENT_ICONS = {
  disabled: OffIcon,
  "read-only": ReadOnlyIcon,
  machdoch: FullAccessIcon,
  native: ModelIcon,
} as const;

export function RemoteComposer({
  composer,
  session,
  workspaces,
  webSearchAvailable,
  onBrowseMediaAssets,
  onCreateMediaAsset,
  voice,
  canCancel,
  drafts,
  pending,
  onCommand,
  attachments,
  renderContextPackPicker,
  onHistoryKeyDown,
  liveVoiceActive = false,
  toolbarActions,
  attachmentError,
  onDismissAttachmentError,
}: RemoteComposerProps & {
  liveVoiceActive?: boolean;
  attachmentError?: string | null;
  onDismissAttachmentError?: () => void;
  toolbarActions?: React.ReactNode;
  attachments: RemoteAttachmentControls;
  renderContextPackPicker: (draft: string) => React.ReactNode;
  onHistoryKeyDown?:
    | ((
        event: KeyboardEvent<HTMLTextAreaElement>,
        currentDraft: string,
      ) => void)
    | undefined;
}): React.ReactElement {
  const {
    draft,
    updateDraft,
    submitDraft,
    submitting,
    error,
    dismissError,
    failedSubmission,
    restoreFailedSubmission,
    discardFailedSubmission,
  } = useComposerDraft(composer, onCommand, drafts);
  const [sessionMemoryOpen, setSessionMemoryOpen] = useState(false);
  const [inputNeeded, setInputNeeded] = useState<InputNeededSubmission | null>(
    null,
  );
  const goalId = useId();
  const [goalOpen, setGoalOpen] = useState(false);
  const [useGoalWithMessage, setUseGoalWithMessage] = useState(false);
  const goalDraft = useGoalDraft(
    composer.sessionId,
    composer.goal,
    useGoalWithMessage && session.specialKind !== "pose",
    composer.isExecuting,
    composer.goalMode ?? "machdoch",
  );
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recentModels = useRecentComposerModels();
  const closeSessionMemory = useCallback(() => setSessionMemoryOpen(false), []);
  useEffect(() => {
    setSessionMemoryOpen(false);
    setInputNeeded(null);
  }, [composer.sessionId]);

  useEffect(() => {
    setGoalOpen(false);
  }, [composer.sessionId]);

  useEffect(() => {
    setUseGoalWithMessage(false);
  }, [
    composer.sessionId,
    composer.goal?.id,
    composer.goal?.objective,
    composer.isExecuting,
  ]);

  const canSubmit =
    composer.canSend && !pending && !submitting && failedSubmission === null;
  const parallelOptions = getParallelAgentOptions(
    composer.availableParallelAgentModes ?? [],
    session.specialKind,
  );
  const parallelAvailable = parallelOptions.some(
    (option) => option.value !== "disabled" && !option.disabledReason,
  );
  const parallelAgentMode = parallelOptions.some(
    (option) =>
      option.value === composer.parallelAgentMode && !option.disabledReason,
  )
    ? (composer.parallelAgentMode ?? "disabled")
    : "disabled";
  const goalEnabled =
    Boolean(goalDraft.submissionObjective) ||
    (composer.isExecuting && composer.goal?.status === "active");

  const defaultReasoning = REASONING_OPTIONS[composer.defaultReasoning];
  const reasoningOptions = [
    {
      value: WORKSPACE_DEFAULT_VALUE,
      label: "Workspace default",
      description: `Currently ${defaultReasoning.label}.`,
      icon: defaultReasoning.icon,
    },
    ...composer.reasoningOptions.map((value) => ({
      value,
      ...REASONING_OPTIONS[value],
    })),
  ];
  const reasoning = REASONING_OPTIONS[composer.reasoning];
  const mode = MODE_OPTION_BY_VALUE[composer.mode];
  const canSteerRunningTask =
    composer.isExecuting && composer.canSteerRunningTask === true;
  const runningAction =
    composer.runningTaskMessageAction === "steer" && !canSteerRunningTask
      ? "queue"
      : composer.runningTaskMessageAction;

  return (
    <div className="relative grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      {failedSubmission !== null ? (
        <ComposerNotification title="Message not sent">
          <p
            tabIndex={0}
            className="max-h-24 overflow-y-auto whitespace-pre-wrap"
          >
            {failedSubmission}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                restoreFailedSubmission();
                textareaRef.current?.focus();
              }}
            >
              Add to draft
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                discardFailedSubmission();
                textareaRef.current?.focus();
              }}
            >
              Discard
            </Button>
          </div>
        </ComposerNotification>
      ) : error ? (
        <ComposerNotification onDismiss={dismissError}>
          {error}
        </ComposerNotification>
      ) : attachmentError ? (
        <ComposerNotification onDismiss={onDismissAttachmentError}>
          {attachmentError}
        </ComposerNotification>
      ) : null}
      <AgentComposer
        variant="session"
        toolbarActions={toolbarActions}
        draftIdentity={composer.sessionId}
        draft={draft}
        draftRevision={drafts.getRevision()}
        textareaLabel="Task composer"
        placeholder={
          runningAction === "steer"
            ? "Add guidance for the running task"
            : "What should machdoch do next?"
        }
        onBrowseMediaAssets={onBrowseMediaAssets}
        onCreateMediaAsset={onCreateMediaAsset}
        textareaRef={textareaRef}
        modelPicker={
          <ComposerModelPicker
            disabled={pending}
            providers={composer.modelCatalog.map((provider) => ({
              id: provider.provider,
              label: provider.label,
              available: provider.available,
              loading: provider.loading,
              ...(provider.error ? { error: provider.error } : {}),
              models: provider.models,
            }))}
            recentModels={recentModels}
            activeProvider={composer.provider}
            activeProviderLabel={composer.providerLabel}
            activeModel={composer.model}
            activeModelLabel={composer.modelLabel}
            loading={composer.modelCatalogLoading}
            onRetry={(provider) => void onCommand({ kind: "refresh-provider-models", provider })}
            onSelect={(provider, modelId) => {
              rememberRecentComposerModel({ provider, model: modelId });
              void onCommand({
                kind: "set-session-model",
                sessionId: session.id,
                provider,
                model: modelId,
              });
            }}
          />
        }
        workspacePicker={
          <WorkspaceMenu
            disabled={pending}
            session={session}
            workspaces={workspaces}
            onCommand={onCommand}
          />
        }
        toolbarControls={
          <fieldset disabled={pending}>
            <OptionMenu
              disabled={pending}
              label="Execution mode"
              activeValue={session.mode ?? WORKSPACE_DEFAULT_VALUE}
              activeLabel={mode.label}
              activeIcon={mode.icon}
              active={composer.mode === "machdoch"}
              usingDefault={session.mode === undefined}
              options={[
                {
                  value: WORKSPACE_DEFAULT_VALUE,
                  label: "Workspace default",
                  description: `Currently ${MODE_OPTION_BY_VALUE[composer.defaultMode].label}.`,
                  icon: MODE_OPTION_BY_VALUE[composer.defaultMode].icon,
                },
                ...MODE_OPTIONS,
              ]}
              onSelect={(value) =>
                void onCommand(
                  value === WORKSPACE_DEFAULT_VALUE
                    ? { kind: "clear-session-mode", sessionId: session.id }
                    : {
                        kind: "set-session-mode",
                        sessionId: session.id,
                        mode: value as "ask" | "machdoch",
                      },
                )
              }
            />
            <OptionMenu
              disabled={pending}
              label="Reasoning mode"
              activeValue={session.reasoning ?? WORKSPACE_DEFAULT_VALUE}
              activeLabel={reasoning.label}
              activeIcon={reasoning.icon}
              active={
                composer.reasoning !== "default" && composer.reasoning !== "none"
              }
              usingDefault={session.reasoning === undefined}
              options={reasoningOptions}
              onSelect={(value) =>
                void onCommand(
                  value === WORKSPACE_DEFAULT_VALUE
                    ? {
                        kind: "clear-session-reasoning",
                        sessionId: session.id,
                      }
                    : {
                        kind: "set-session-reasoning",
                        sessionId: session.id,
                        reasoning:
                          value as ProductComposer["reasoningOptions"][number],
                      },
                )
              }
            />
            <ContextWindowPicker provider={composer.provider} model={composer.model} value={composer.contextWindow} inheritedValue={composer.workspaceContextWindow} capabilities={composer} onChange={(value) => void onCommand({ kind: "set-session-context-window", sessionId: session.id, mode: value ?? "inherit" })} />
            {composer.adaptiveController ? (
              <SessionAdaptiveControllerPicker
                override={composer.adaptiveController.override}
                defaultEnabled={composer.adaptiveController.defaultEnabled}
                disabled={pending}
                disabledReason={
                  goalEnabled ? GOAL_ADAPTIVE_CONTROLLER_DISABLED_REASON : null
                }
                onChange={(override) =>
                  void onCommand({
                    kind: "set-adaptive-controller",
                    sessionId: session.id,
                    mode:
                      override === null
                        ? "default"
                        : override
                          ? "enabled"
                          : "disabled",
                  })
                }
              />
            ) : null}
            <OptionMenu
              disabled={pending || !parallelAvailable}
              disabledReason={
                parallelAvailable ? null : parallelOptions[1]!.disabledReason
              }
              label="Parallel agents"
              activeValue={parallelAgentMode}
              activeLabel={
                {
                  disabled: "Disabled",
                  "read-only": "Read Only",
                  machdoch: "Full Mode",
                  native: "Native",
                }[parallelAgentMode]
              }
              activeIcon={ParallelAgentsIcon}
              active={parallelAgentMode !== "disabled"}
              options={parallelOptions.map((option) => ({
                ...option,
                description: "",
                icon: PARALLEL_AGENT_ICONS[option.value],
              }))}
              onSelect={(value) =>
                void onCommand({
                  kind: "set-parallel-agent-mode",
                  sessionId: session.id,
                  mode: value as NonNullable<
                    ProductComposer["parallelAgentMode"]
                  >,
                })
              }
            />
            {session.specialKind !== "pose" ? (
              <GoalTrigger
                open={goalOpen}
                active={goalEnabled}
                controls={goalId}
                disabled={pending}
                onClick={() => setGoalOpen((open) => !open)}
              />
            ) : null}
            <SessionPromptEnhancementPicker
              disabled={pending}
              mode={composer.promptEnhancementMode}
              webSearchAvailable={webSearchAvailable}
              webSearchUnavailableReason="Web search is unavailable."
              onModeChange={(value) =>
                void onCommand({
                  kind: "set-prompt-enhancement-mode",
                  sessionId: session.id,
                  promptEnhancementMode: value,
                })
              }
            />
            {renderContextPackPicker(draft)}
          </fieldset>
        }
        toggles={[
          {
            id: "session-memory",
            label: "Session memory",
            icon: <SessionMemoryIcon />,
            pressed: composer.sessionMemoryEnabled,
            onPressedChange: (enabled) => {
              if (!pending)
                void onCommand({
                  kind: "set-session-memory",
                  sessionId: session.id,
                  enabled,
                });
            },
            onManage: () => setSessionMemoryOpen(true),
          },
          {
            id: "workspace-memory",
            label: "Workspace memory",
            icon: <WorkspaceMemoryIcon />,
            pressed: composer.workspaceMemoryEnabled === true,
            disabled: composer.workspaceMemoryAvailable !== true,
            onPressedChange: (enabled) => {
              if (!pending)
                void onCommand({
                  kind: "set-workspace-memory",
                  sessionId: session.id,
                  enabled,
                });
            },
          },
          {
            id: "global-memory",
            label: "Global memory",
            icon: <GlobalMemoryIcon />,
            pressed: composer.globalMemoryEnabled,
            disabled: !composer.globalMemoryAvailable,
            onPressedChange: (enabled) => {
              if (!pending)
                void onCommand({
                  kind: "set-global-memory",
                  sessionId: session.id,
                  enabled,
                });
            },
          },
          {
            id: "interview",
            label: "Interview",
            icon: <InterviewIcon />,
            pressed: composer.interviewEnabled,
            disabled: !composer.interviewAvailable,
            onPressedChange: (enabled) => {
              if (!pending)
                void onCommand({
                  kind: "set-interview",
                  sessionId: session.id,
                  enabled,
                });
            },
          },
          {
            id: "ui-control",
            label: "UI control",
            ...(composer.uiControlDescription
              ? { title: composer.uiControlDescription }
              : {}),
            icon: <UiControlIcon />,
            pressed: composer.uiControlEnabled,
            disabled: !composer.uiControlAvailable,
            onPressedChange: (enabled) => {
              if (!pending)
                void onCommand({
                  kind: "set-ui-control",
                  sessionId: session.id,
                  enabled,
                });
            },
          },
        ]}
        inputHeader={
          session.specialKind !== "pose" ? (
            <div className="m-product-composer-goal">
              <GoalControl
                key={composer.sessionId}
                id={goalId}
                open={goalOpen}
                mode={composer.goalMode ?? "machdoch"}
                modes={composer.availableGoalModes ?? ["machdoch"]}
                goal={composer.goal}
                objective={goalDraft.objective}
                error={goalDraft.error}
                onObjectiveChange={(value) => {
                  goalDraft.setObjective(value);
                  if (!value.trim()) setUseGoalWithMessage(false);
                }}
                useWithMessage={Boolean(goalDraft.submissionObjective)}
                onUseWithMessageChange={setUseGoalWithMessage}
                running={composer.isExecuting}
                costLimit={reportsGoalCost(session.provider)}
                disabled={pending}
                onClose={() => setGoalOpen(false)}
                onModeChange={(mode) =>
                  void onCommand({
                    kind: "set-goal-mode",
                    sessionId: session.id,
                    mode,
                  })
                }
                onCommand={(prompt) =>
                  void onCommand({
                    kind: "submit-message",
                    sessionId: session.id,
                    prompt,
                    iterationCount: 1,
                    iterationMode: "continue",
                    promptEnhancementMode: "off",
                    interviewEnabled: false,
                  })
                }
                onPause={() => {
                  if (session.runningTaskId)
                    void onCommand({
                      kind: "cancel",
                      taskId: session.runningTaskId,
                    });
                }}
              />
            </div>
          ) : null
        }
        contextAttachments={composer.attachments.map(toContextAttachment)}
        imageInputSupported={composer.imageInputSupported === true}
        imageInputDisabledReason={composer.imageInputDisabledReason ?? null}
        canSend={canSubmit}
        sendDisabledReason={composer.sendDisabledReason ?? null}
        isExecuting={composer.isExecuting}
        canCancel={canCancel}
        iterationsEnabled={session.specialKind !== "pose" && !goalEnabled}
        iterationsDisabledReason={
          goalEnabled ? "Goals continue automatically." : undefined
        }
        runningTaskMessageAction={composer.runningTaskMessageAction ?? "queue"}
        canSteerRunningTask={canSteerRunningTask}
        queuedMessages={(composer.queuedMessages ?? []).map((message) => ({
          ...message,
          attachments: message.attachments.map(toContextAttachment),
        }))}
        queuePaused={composer.queuePaused === true}
        onQueuePausedChange={(paused) => {
          void onCommand({
            kind: paused ? "pause-queue" : "resume-queue",
            sessionId: session.id,
          });
        }}
        onDraftChange={updateDraft}
        onAdditionalTextareaKeyDown={onHistoryKeyDown}
        onSend={(currentDraft, iterationCount, iterationMode) => {
          if (!canSubmit || drafts.submitting) return;
          updateDraft(currentDraft);
          const task = currentDraft.trim();
          const placeholders = /^\/goal(?:\s|$)/u.test(task)
            ? []
            : extractChatInputNeededPlaceholders(task);
          if (placeholders.length > 0) {
            setInputNeeded({ task, placeholders, iterationCount, iterationMode });
            return;
          }
          void submitDraft({
            goalObjective: goalDraft.submissionObjective,
            iterationCount,
            iterationMode,
            runningAction,
          });
        }}
        onCancel={() => {
          if (session.runningTaskId && canCancel)
            void onCommand({ kind: "cancel", taskId: session.runningTaskId });
        }}
        actions={[
          ...(session.runningTaskId && canCancel
            ? [
                {
                  id: "cancel-task",
                  label: "Stop task",
                  icon: <StopIcon />,
                  disabled: pending,
                  onClick: () => {
                    if (session.runningTaskId)
                      void onCommand({
                        kind: "cancel",
                        taskId: session.runningTaskId,
                      });
                  },
                },
              ]
            : []),
          ...(voice?.supported
            ? [
                {
                  id: "auto-speak",
                  label: "Read responses aloud on device",
                  icon: <Volume2 />,
                  disabled: pending,
                  onClick: () => {
                    void onCommand({
                      kind: "set-auto-speak",
                      enabled: !voice.autoSpeakResponses,
                    });
                  },
                },
              ]
            : []),
          ...(voice?.speechInputSupported
            ? [
                {
                  id: "speech-input",
                  label: voice.speechInputRecording
                    ? "Stop device microphone"
                    : "Start device microphone",
                  icon: <Mic />,
                  disabled:
                    liveVoiceActive ||
                    pending ||
                    voice.speechInputBusy ||
                    !voice.speechInputEnabled,
                  onClick: () => {
                    void onCommand({
                      kind: "set-speech-input-recording",
                      sessionId: session.id,
                      enabled: !voice.speechInputRecording,
                    });
                  },
                },
              ]
            : []),
        ]}
        onSelectContextFiles={() => attachments.select("files")}
        onSelectContextFolders={() => attachments.select("folders")}
        onSelectContextImages={() => attachments.select("images")}
        onPasteContextImages={(files) => attachments.upload(files)}
        onOpenContextAttachment={attachments.open}
        onRemoveContextAttachment={(attachmentId) => {
          void onCommand({
            kind: "remove-attachment",
            sessionId: session.id,
            attachmentId,
          });
        }}
        onClearContextAttachments={() => {
          void onCommand({ kind: "clear-attachments", sessionId: session.id });
        }}
        onRunningTaskMessageActionChange={(runningAction) => {
          void onCommand({
            kind: "set-running-message-action",
            sessionId: session.id,
            runningAction,
          });
        }}
        onQueuedMessageChange={(messageId, prompt) => {
          void onCommand({
            kind: "update-queued-message",
            sessionId: session.id,
            messageId,
            prompt,
          });
        }}
        onQueuedMessageMove={(messageId, direction) => {
          void onCommand({
            kind: "move-queued-message",
            sessionId: session.id,
            messageId,
            direction,
          });
        }}
        onQueuedMessageReorder={(messageId, targetIndex) => {
          void onCommand({
            kind: "reorder-queued-message",
            sessionId: session.id,
            messageId,
            targetIndex,
          });
        }}
        onQueuedMessageRemove={(messageId) => {
          void onCommand({
            kind: "remove-queued-message",
            sessionId: session.id,
            messageId,
          });
        }}
        onQueuedMessageRetry={(messageId) => {
          void onCommand({
            kind: "retry-queued-message",
            sessionId: session.id,
            messageId,
          });
        }}
        onQueuedMessageSelectContextAttachments={(messageId, kind) =>
          attachments.select(kind, messageId)
        }
        onQueuedMessagePasteContextImages={(messageId, files) =>
          attachments.upload(files, messageId)
        }
        onQueuedMessageRemoveContextAttachment={(messageId, attachmentId) => {
          void onCommand({
            kind: "remove-queued-attachment",
            sessionId: session.id,
            messageId,
            attachmentId,
          });
        }}
        onQueuedMessageClearContextAttachments={(messageId) => {
          void onCommand({
            kind: "clear-queued-attachments",
            sessionId: session.id,
            messageId,
          });
        }}
      />
      {inputNeeded ? (
        <ChatInputNeededDialog
          placeholders={inputNeeded.placeholders}
          onCancel={() => setInputNeeded(null)}
          onComplete={(valuesByLookupKey) => {
            setInputNeeded(null);
            void submitDraft({
              prompt: replaceChatInputNeededPlaceholders(
                inputNeeded.task,
                valuesByLookupKey,
              ),
              goalObjective: goalDraft.submissionObjective,
              iterationCount: inputNeeded.iterationCount,
              iterationMode: inputNeeded.iterationMode,
              runningAction,
            });
          }}
        />
      ) : null}
      <MemoryDialog
        title="Session memory"
        open={sessionMemoryOpen}
        enabled={composer.sessionMemoryEnabled}
        entries={composer.sessionMemory.map((entry) => ({
          id: entry.id,
          content: entry.content,
          createdAt: entry.createdAt,
          ...(entry.applicability ? { applicability: entry.applicability } : {}),
          ...(entry.sourceSession
            ? { sourceLabel: entry.sourceSession.title }
            : {}),
        }))}
        emptyLabel="No session memory saved."
        disabled={pending}
        onEnabledChange={(enabled) =>
          onCommand({
            kind: "set-session-memory",
            sessionId: session.id,
            enabled,
          })
        }
        onForget={(memoryId) =>
          onCommand({
            kind: "forget-session-memory",
            sessionId: session.id,
            memoryId,
          })
        }
        onClose={closeSessionMemory}
      />
    </div>
  );
}
