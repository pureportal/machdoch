import {
  StopIcon,
  ComposerInput,
  ComposerSurface,
  type ComposerIconProps,
} from "@machdoch/product-ui";
import { ListOrdered, Pause, Play, Repeat2, SendHorizonal, X } from "lucide-react";
import type {
  ClipboardEvent,
  ComponentType,
  JSX,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  Ref,
} from "react";
import {
  Fragment,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChatSessionContextAttachment } from "./model";
import { MAX_REQUEST_ITERATIONS } from "./model";
import { getDefaultCommandShortcut } from "@machdoch/media-studio/tauri/ui/commands/command-defaults.js";
import { useOptionalRegisterCommands } from "@machdoch/media-studio/tauri/ui/commands/command-context.js";
import type {
  CommandDefinition,
  CommandPageItem,
} from "@machdoch/media-studio/tauri/ui/commands/command-types.js";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  ContextActionMenu,
  type ContextMenuAction,
} from "@machdoch/media-studio/tauri/ui/components/ui/context-action-menu.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@machdoch/media-studio/tauri/ui/components/ui/popover.js";
import {
  SUBMIT_SHORTCUT_ACTION_PROPS,
  SubmitShortcut,
} from "@machdoch/media-studio/tauri/ui/components/ui/submit-shortcut.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import type { RunningTaskMessageAction } from "./model";
import { SteerIcon } from "../conversation/agent-live-icons";
import { getClipboardImageFiles } from "./clipboard-image-files";
import {
  DEFAULT_REQUEST_ITERATION_MODE,
  type RequestIterationMode,
} from "./model";
import type { AttachmentSelectionKind } from "./model";
import {
  ContextAttachmentMenuButton,
  ContextAttachmentsList,
} from "./context-attachments";
import {
  QueuedMessagesPanel,
  type QueuedMessagePanelMessage,
} from "./queued-messages-panel";
import { StableLabel } from "@machdoch/product-ui/stable-label";
import { QueueStatusButton } from "./queue-status-button";
import { ToolToggleButton } from "./tool-toggle-button";
import { CompactDialog } from "../common/compact-dialog";

export type AgentComposerVariant = "session" | "quick";

export interface AgentComposerToggle {
  id: string;
  label: string;
  title?: string;
  description?: string;
  icon: ReactNode;
  pressed: boolean;
  disabled?: boolean;
  onPressedChange: (pressed: boolean) => void;
  onManage?: () => void;
  manageLabel?: string;
  activeClassName?: string;
}

export interface AgentComposerAction {
  id: string;
  label: string;
  title?: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  contextActions?: readonly ContextMenuAction[];
}

export type AgentComposerQueuedMessage = QueuedMessagePanelMessage;

export interface AgentComposerProps {
  variant: AgentComposerVariant;
  draftIdentity: string;
  draft: string;
  draftRevision: number;
  textareaLabel: string;
  placeholder: string;
  modelPicker: ReactNode;
  contextAttachments: ChatSessionContextAttachment[];
  imageInputSupported: boolean;
  imageInputDisabledReason: string | null;
  canSend: boolean;
  sendDisabledReason: string | null;
  isExecuting: boolean;
  canCancel?: boolean;
  inputBlocked?: boolean;
  autoFocus?: boolean;
  submissionLabel?: string;
  showCancelAlongsideSend?: boolean;
  textareaRef?: Ref<HTMLTextAreaElement>;
  workspacePicker?: ReactNode;
  toolbarControls?: ReactNode;
  toolbarActions?: ReactNode;
  inputHeader?: ReactNode;
  /** Shown beside the running-task actions, such as the agent's plan progress. */
  runStatus?: ReactNode;
  toggles?: AgentComposerToggle[];
  actions?: AgentComposerAction[];
  runningTaskMessageAction?: RunningTaskMessageAction;
  /** The running task accepts messages into its current turn. */
  canSteerRunningTask?: boolean;
  queuedMessages?: AgentComposerQueuedMessage[];
  queuePaused?: boolean;
  iterationsEnabled?: boolean;
  iterationsDisabledReason?: string | undefined;
  onSelectContextFiles: () => Promise<void>;
  onSelectContextFolders: () => Promise<void>;
  onSelectContextImages: () => Promise<void>;
  onBrowseMediaAssets?: () => void;
  onCreateMediaAsset?: (prompt: string) => void;
  onPasteContextImages: (files: File[]) => Promise<void>;
  onOpenContextAttachment?: (attachment: ChatSessionContextAttachment) => void;
  onRemoveContextAttachment: (attachmentId: string) => void;
  onClearContextAttachments: () => void;
  onDraftChange: (value: string) => void;
  onAdditionalTextareaKeyDown?: (
    event: KeyboardEvent<HTMLTextAreaElement>,
    currentDraft: string,
  ) => void;
  onRunningTaskMessageActionChange?: (action: RunningTaskMessageAction) => void;
  onQueuedMessageChange?: (messageId: string, content: string) => void;
  onQueuedMessageMove?: (messageId: string, direction: -1 | 1) => void;
  onQueuedMessageReorder?: (messageId: string, targetIndex: number) => void;
  onQueuedMessageRemove?: (messageId: string) => void;
  onQueuedMessageRetry?: (messageId: string) => void;
  onQueuePausedChange?: (paused: boolean) => void;
  onQueuedMessageSelectContextAttachments?: (
    messageId: string,
    selectionKind: AttachmentSelectionKind,
  ) => Promise<void>;
  onQueuedMessagePasteContextImages?: (
    messageId: string,
    files: File[],
  ) => Promise<void>;
  onQueuedMessageRemoveContextAttachment?: (
    messageId: string,
    attachmentId: string,
  ) => void;
  onQueuedMessageClearContextAttachments?: (messageId: string) => void;
  onSend: (
    draft: string,
    iterationCount?: number,
    iterationMode?: RequestIterationMode,
  ) => void;
  onCancel: () => void;
}

const useBufferedDraft = (
  draftIdentity: string,
  draft: string,
  draftRevision: number,
  onDraftChange: (value: string) => void,
): {
  value: string;
  setValue: (value: string) => void;
  flush: () => void;
  getValue: () => string;
} => {
  const [value, setValueState] = useState(draft);
  const valueRef = useRef(draft);
  const identityRef = useRef(draftIdentity);
  const publishedValueRef = useRef(draft);
  const publishedRevisionRef = useRef(draftRevision);
  const pendingValuesRef = useRef<string[]>([]);
  const onDraftChangeRef = useRef(onDraftChange);

  onDraftChangeRef.current = onDraftChange;

  const flush = useCallback((): void => {
    const currentValue = valueRef.current;
    if (currentValue === publishedValueRef.current) {
      return;
    }

    onDraftChangeRef.current(currentValue);
  }, []);
  const getValue = useCallback((): string => valueRef.current, []);

  const setValue = useCallback(
    (nextValue: string): void => {
      valueRef.current = nextValue;
      setValueState(nextValue);
      pendingValuesRef.current.push(nextValue);
      if (pendingValuesRef.current.length > 32) {
        pendingValuesRef.current.splice(
          0,
          pendingValuesRef.current.length - 32,
        );
      }
      startTransition(() => onDraftChange(nextValue));
    },
    [onDraftChange],
  );

  useEffect(() => {
    if (identityRef.current === draftIdentity) {
      return;
    }

    identityRef.current = draftIdentity;
    publishedValueRef.current = draft;
    publishedRevisionRef.current = draftRevision;
    pendingValuesRef.current = [];
    valueRef.current = draft;
    setValueState(draft);
  }, [draft, draftIdentity, draftRevision]);

  useEffect(() => {
    if (identityRef.current !== draftIdentity) {
      return;
    }

    if (draft.length === 0 && draftRevision !== publishedRevisionRef.current) {
      pendingValuesRef.current = [];
      publishedValueRef.current = draft;
      publishedRevisionRef.current = draftRevision;
      valueRef.current = draft;
      setValueState(draft);
      return;
    }

    const pendingIndex = pendingValuesRef.current.lastIndexOf(draft);
    if (pendingIndex >= 0) {
      pendingValuesRef.current.splice(0, pendingIndex + 1);
      publishedValueRef.current = draft;
      publishedRevisionRef.current = draftRevision;
      return;
    }

    if (
      draft === publishedValueRef.current &&
      draftRevision === publishedRevisionRef.current
    ) {
      return;
    }

    pendingValuesRef.current = [];
    publishedValueRef.current = draft;
    publishedRevisionRef.current = draftRevision;
    valueRef.current = draft;
    setValueState(draft);
  }, [draft, draftIdentity, draftRevision]);

  return { value, setValue, flush, getValue };
};

const RUNNING_TASK_MESSAGE_ACTIONS = [
  {
    id: "steer",
    label: "Steer",
    sendLabel: "Send into the running task",
    icon: SteerIcon,
  },
  {
    id: "stop-and-send",
    label: "Stop & Send",
    sendLabel: "Stop task and send message",
    icon: StopIcon,
  },
  {
    id: "queue",
    label: "Queue",
    sendLabel: "Queue message",
    icon: ListOrdered,
  },
] as const satisfies ReadonlyArray<{
  id: RunningTaskMessageAction;
  label: string;
  sendLabel: string;
  icon: ComponentType<ComposerIconProps>;
}>;

const QUEUE_ACTION = RUNNING_TASK_MESSAGE_ACTIONS[2];
const STEER_UNAVAILABLE_REASON = "This run can't take messages right now.";

const keepFocusOnPress = (event: MouseEvent<HTMLDivElement>): void => {
  if (event.currentTarget.contains(event.target as Node)) {
    event.preventDefault();
  }
};

const getRunningTaskMessageActionMeta = (
  action: RunningTaskMessageAction | undefined,
) => {
  return (
    RUNNING_TASK_MESSAGE_ACTIONS.find((entry) => entry.id === action) ??
    QUEUE_ACTION
  );
};

const getVariantStyles = (variant: AgentComposerVariant) => {
  if (variant === "quick") {
    return {
      attachmentListCompact: true,
      attachmentMenuSide: "bottom" as const,
      attachmentButton:
        "h-8 w-8 rounded-full border-slate-800 bg-slate-950/70 text-slate-300 shadow-none hover:bg-slate-900 hover:text-slate-100",
      attachmentIcon: "h-3.5 w-3.5",
      textarea:
        "max-h-32 min-h-16 resize-none overflow-y-auto border-0 bg-transparent px-4 py-3 text-sm text-slate-100 shadow-none placeholder:text-slate-500 focus-visible:border-transparent focus-visible:ring-0 focus-visible:ring-offset-0 [@media(max-height:620px)]:max-h-20 [@media(max-height:620px)]:min-h-12 [@media(max-height:620px)]:py-2.5",
      iconButton:
        "h-8 w-8 rounded-full border-slate-800 bg-slate-950/70 p-0 text-slate-300 shadow-none hover:bg-slate-900 hover:text-slate-100 disabled:cursor-not-allowed disabled:border-dashed disabled:bg-slate-950/40 disabled:text-slate-600 disabled:opacity-100",
      sendButton:
        "h-8 w-8 rounded-full border-slate-800/90 bg-slate-950/70 p-0 text-slate-500 shadow-none hover:bg-slate-800 hover:text-slate-100 disabled:bg-transparent disabled:text-slate-600 disabled:opacity-100",
      sendButtonActive:
        "border-sky-400/30 bg-sky-400/15 text-sky-50 hover:bg-sky-400/20 hover:text-white",
      cancelButton:
        "h-8 w-8 rounded-full border-rose-500/25 bg-rose-500/10 p-0 text-rose-100 shadow-none hover:bg-rose-500/15 hover:text-white",
      iconClassName: "h-3.5 w-3.5",
    };
  }

  return {
    attachmentListCompact: false,
    attachmentMenuSide: "top" as const,
    attachmentButton:
      "app-composer-attachment-button h-7 w-7 shrink-0 rounded-full border-transparent bg-transparent text-slate-400 shadow-none hover:text-slate-100",
    attachmentIcon: "h-4 w-4",
    textarea:
      "app-composer-textarea min-w-0 flex-1 resize-none overflow-y-auto text-slate-100 placeholder:text-slate-500 disabled:cursor-not-allowed disabled:text-slate-500 disabled:opacity-100",
    iconButton:
      "app-composer-icon-button h-7 w-7 shrink-0 rounded-full border-transparent bg-transparent text-slate-400 shadow-none hover:text-slate-100 disabled:text-slate-600 disabled:opacity-100",
    sendButton:
      "app-composer-send-button h-7 w-7 shrink-0 rounded-full border-transparent bg-slate-800/60 text-slate-400 shadow-none hover:bg-slate-800 hover:text-slate-100 disabled:bg-transparent disabled:text-slate-600 disabled:opacity-100",
    sendButtonActive:
      "border-sky-500/30 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30 hover:text-white",
    cancelButton:
      "app-composer-cancel-button h-7 w-7 shrink-0 rounded-full border-rose-500/20 bg-rose-500/10 text-rose-100 shadow-none hover:bg-rose-500/15 hover:text-white",
    iconClassName: "h-4 w-4",
  };
};

const renderToggle = (
  toggle: AgentComposerToggle,
  variant: AgentComposerVariant,
  iconButtonClassName: string,
): JSX.Element => {
  return (
    <ToolToggleButton
      key={toggle.id}
      label={toggle.label}
      title={
        toggle.title ??
        `${toggle.label}: ${toggle.disabled ? "Unavailable" : toggle.pressed ? "Enabled" : "Disabled"}`
      }
      icon={toggle.icon}
      pressed={toggle.pressed}
      disabled={toggle.disabled}
      disabledMode={variant === "quick" ? "native" : "aria"}
      onPressedChange={toggle.onPressedChange}
      onManage={toggle.onManage}
      baseClassName={
        variant === "quick"
          ? iconButtonClassName
          : "h-8 w-8 rounded-full shadow-none"
      }
      activeClassName={variant === "quick" ? toggle.activeClassName : undefined}
      className={
        variant === "session"
          ? "app-composer-toggle-button app-composer-toolbar-control"
          : undefined
      }
    />
  );
};

const renderAction = (
  action: AgentComposerAction,
  iconButtonClassName: string,
): JSX.Element => {
  const button = (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label={action.label}
      tooltip={action.title ?? action.label}
      disabled={action.disabled}
      onClick={action.onClick}
      className={cn(iconButtonClassName, action.className)}
    >
      {action.icon}
    </Button>
  );
  return action.contextActions ? (
    <ContextActionMenu
      key={action.id}
      label={`${action.label} options`}
      actions={action.contextActions}
    >
      {button}
    </ContextActionMenu>
  ) : (
    <Fragment key={action.id}>{button}</Fragment>
  );
};

export const AgentComposer = ({
  variant,
  draftIdentity,
  draft,
  draftRevision,
  textareaLabel,
  placeholder,
  modelPicker,
  contextAttachments,
  imageInputSupported,
  imageInputDisabledReason,
  canSend,
  sendDisabledReason,
  isExecuting,
  canCancel = true,
  inputBlocked = false,
  autoFocus = false,
  submissionLabel,
  showCancelAlongsideSend = false,
  textareaRef,
  workspacePicker,
  toolbarControls,
  toolbarActions,
  inputHeader,
  runStatus,
  toggles = [],
  actions = [],
  runningTaskMessageAction,
  canSteerRunningTask = false,
  queuedMessages = [],
  queuePaused = false,
  iterationsEnabled = false,
  iterationsDisabledReason,
  onSelectContextFiles,
  onSelectContextFolders,
  onSelectContextImages,
  onBrowseMediaAssets,
  onCreateMediaAsset,
  onPasteContextImages,
  onOpenContextAttachment,
  onRemoveContextAttachment,
  onClearContextAttachments,
  onDraftChange,
  onAdditionalTextareaKeyDown,
  onRunningTaskMessageActionChange,
  onQueuedMessageChange,
  onQueuedMessageMove,
  onQueuedMessageReorder,
  onQueuedMessageRemove,
  onQueuedMessageRetry,
  onQueuePausedChange,
  onQueuedMessageSelectContextAttachments,
  onQueuedMessagePasteContextImages,
  onQueuedMessageRemoveContextAttachment,
  onQueuedMessageClearContextAttachments,
  onSend,
  onCancel,
}: AgentComposerProps): JSX.Element => {
  const [iterationCount, setIterationCount] = useState(1);
  const [iterationMode, setIterationMode] = useState<RequestIterationMode>(
    DEFAULT_REQUEST_ITERATION_MODE,
  );
  const [iterationsOpen, setIterationsOpen] = useState(false);
  useEffect(() => {
    setIterationCount(1);
    setIterationMode(DEFAULT_REQUEST_ITERATION_MODE);
    setIterationsOpen(false);
  }, [draftIdentity, iterationsEnabled]);
  useEffect(() => {
    if (inputBlocked) setIterationsOpen(false);
  }, [inputBlocked]);
  const [queueOpen, setQueueOpen] = useState(false);
  useEffect(() => {
    if (queuedMessages.length === 0) setQueueOpen(false);
  }, [queuedMessages.length]);
  useEffect(() => {
    setQueueOpen(false);
  }, [draftIdentity]);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const handleTextareaRef = useCallback(
    (node: HTMLTextAreaElement | null): void => {
      composerTextareaRef.current = node;
      if (typeof textareaRef === "function") {
        textareaRef(node);
      } else if (textareaRef) {
        textareaRef.current = node;
      }
    },
    [textareaRef],
  );
  const bufferedDraft = useBufferedDraft(
    draftIdentity,
    draft,
    draftRevision,
    onDraftChange,
  );
  const styles = getVariantStyles(variant);
  const canSubmit = canSend && Boolean(bufferedDraft.value.trim());
  const showCancelButton =
    isExecuting && canCancel && (variant === "quick" || !canSubmit);
  const isRunningActionAvailable = (action: RunningTaskMessageAction): boolean =>
    action !== "steer" || canSteerRunningTask;
  const selectedRunningAction =
    runningTaskMessageAction === "steer" && !canSteerRunningTask
      ? QUEUE_ACTION.id
      : (runningTaskMessageAction ?? QUEUE_ACTION.id);
  const selectIterationCount = useCallback(
    (count: number): void => {
      setIterationCount(count);
    },
    [],
  );
  const selectedRunningActionMeta = getRunningTaskMessageActionMeta(
    selectedRunningAction,
  );
  const sendLabel =
    submissionLabel ??
    (variant === "session" && isExecuting
      ? selectedRunningActionMeta.sendLabel
      : variant === "quick"
        ? "Send"
        : "Send message");
  const queuePanelVisible = variant === "session" && queuedMessages.length > 0;
  const queuePauseVisible =
    variant === "session" &&
    onQueuePausedChange !== undefined &&
    (isExecuting || queuePanelVisible || queuePaused);

  const submit = useCallback((): void => {
    const currentDraft = bufferedDraft.getValue();
    if (!inputBlocked && canSend && currentDraft.trim()) {
      bufferedDraft.flush();
      onSend(
        currentDraft,
        iterationsEnabled ? iterationCount : 1,
        iterationMode,
      );
      setIterationCount(1);
      setIterationMode(DEFAULT_REQUEST_ITERATION_MODE);
      setIterationsOpen(false);
    }
  }, [
    bufferedDraft.flush,
    bufferedDraft.getValue,
    canSend,
    inputBlocked,
    iterationCount,
    iterationMode,
    iterationsEnabled,
    onSend,
  ]);

  const handleTextareaKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }

    if (event.key === "Escape" && showCancelAlongsideSend) {
      event.preventDefault();
      onCancel();
      return;
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      bufferedDraft.flush();
    }
    onAdditionalTextareaKeyDown?.(event, bufferedDraft.value);
  };

  const handleTextareaPaste = (
    event: ClipboardEvent<HTMLTextAreaElement>,
  ): void => {
    const imageFiles = getClipboardImageFiles(event.clipboardData);

    if (imageFiles.length === 0) {
      return;
    }

    event.preventDefault();

    if (!imageInputSupported) {
      console.error(imageInputDisabledReason ?? "Image input is unavailable.");
      return;
    }

    void onPasteContextImages(imageFiles).catch((error) => {
      console.error("Failed to attach pasted image", error);
    });
  };

  const attachmentMenu = (
    <ContextAttachmentMenuButton
      onSelectFiles={onSelectContextFiles}
      onSelectFolders={onSelectContextFolders}
      onSelectImages={onSelectContextImages}
      onBrowseMediaAssets={onBrowseMediaAssets}
      onCreateMediaAsset={
        onCreateMediaAsset
          ? () => onCreateMediaAsset(bufferedDraft.value.trim())
          : undefined
      }
      disabled={inputBlocked}
      imageInputDisabled={!imageInputSupported}
      imageInputDisabledReason={imageInputDisabledReason}
      mediaLibraryDisabled={!imageInputSupported}
      mediaLibraryDisabledReason={imageInputDisabledReason}
      menuSide={styles.attachmentMenuSide}
      className={styles.attachmentButton}
      iconClassName={styles.attachmentIcon}
    />
  );
  const textarea = (
    <ComposerInput
      onSubmit={submit}
      ref={handleTextareaRef}
      autoFocus={autoFocus}
      aria-label={textareaLabel}
      value={bufferedDraft.value}
      onChange={(event) => bufferedDraft.setValue(event.target.value)}
      onBlur={bufferedDraft.flush}
      onKeyDown={handleTextareaKeyDown}
      onPaste={handleTextareaPaste}
      placeholder={placeholder}
      disabled={inputBlocked}
      className={styles.textarea}
    />
  );
  const toggleButtons = toggles.map((toggle) =>
    renderToggle(
      {
        ...toggle,
        disabled: inputBlocked || toggle.disabled,
      },
      variant,
      styles.iconButton,
    ),
  );
  const actionButtons = actions.map((action) =>
    renderAction(
      {
        ...action,
        disabled: inputBlocked || action.disabled,
      },
      styles.iconButton,
    ),
  );
  const statusBar =
    variant === "session" &&
    (isExecuting || queuePanelVisible || queuePauseVisible) ? (
      <div className="m-composer-status-bar" onMouseDown={keepFocusOnPress}>
        {isExecuting ? (
          <>
            <span className="m-composer-status-running">Running</span>
            <div
              aria-label="Running task message action"
              className="m-composer-status-actions"
              role="group"
            >
              {RUNNING_TASK_MESSAGE_ACTIONS.map((action) => {
                const Icon = action.icon;
                const available = isRunningActionAvailable(action.id);

                return (
                  <button
                    key={action.id}
                    type="button"
                    aria-label={action.label}
                    aria-pressed={action.id === selectedRunningAction}
                    title={
                      available ? action.sendLabel : STEER_UNAVAILABLE_REASON
                    }
                    disabled={inputBlocked || !available}
                    onClick={() => {
                      onRunningTaskMessageActionChange?.(action.id);
                    }}
                  >
                    <Icon />
                    <span>{action.label}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
        <div className="m-composer-status-details">
          {isExecuting ? runStatus : null}
          {queuePanelVisible ? (
            <QueueStatusButton
              messages={queuedMessages}
              onClick={() => setQueueOpen(true)}
            />
          ) : null}
          {queuePauseVisible ? (
            <button
              type="button"
              aria-label={queuePaused ? "Continue queue" : "Pause queue"}
              aria-pressed={queuePaused}
              title={queuePaused ? "Continue queue" : "Pause queue"}
              onClick={() => onQueuePausedChange?.(!queuePaused)}
              className="m-composer-queue-pause"
            >
              {queuePaused ? <Play /> : <Pause />}
              <StableLabel options={["Pause", "Continue"]}>
                {queuePaused ? "Continue" : "Pause"}
              </StableLabel>
            </button>
          ) : null}
        </div>
      </div>
    ) : null;
  const composerCommands = useMemo<readonly CommandDefinition[]>(() => {
    if (variant !== "session") return [];
    const ordinaryFocus = [
      "document",
      "text-entry",
      "interactive-control",
      "command-surface",
    ] as const;
    return [
      {
        id: "chat.composer.focus",
        title: "Focus message input",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        shortcuts: [
          {
            chord: getDefaultCommandShortcut("chat.composer.focus"),
            allowIn: ["document", "text-entry", "interactive-control"],
          },
        ],
        palette: "hidden",
        availability: () =>
          inputBlocked ||
          showCancelAlongsideSend ||
          !composerTextareaRef.current
            ? { state: "hidden" }
            : { state: "enabled" },
        execute: () =>
          composerTextareaRef.current?.focus({ preventScroll: true }),
      },
      {
        id: "chat.composer.send",
        title: sendLabel,
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          inputBlocked
            ? { state: "disabled", reason: "The composer is busy" }
            : canSubmit
              ? { state: "enabled" }
              : {
                  state: "disabled",
                  reason: sendDisabledReason ?? "Enter a message first",
                },
        execute: () => submit(),
      },
      {
        id: "chat.task.cancel",
        title: showCancelAlongsideSend ? "Cancel message edit" : "Cancel task",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        shortcuts: [
          {
            chord: getDefaultCommandShortcut("chat.task.cancel"),
            allowIn: ordinaryFocus,
          },
        ],
        palette: "visible",
        overlayPolicy: "replace-non-modal",
        availability: () =>
          (isExecuting && canCancel) || showCancelAlongsideSend
            ? { state: "enabled" }
            : { state: "disabled", reason: "No active task or edit" },
        execute: () => onCancel(),
      },
      {
        id: "chat.composer.context.add",
        title: "Add context",
        group: "Chat",
        keywords: ["attach", "file", "folder", "image", "media"],
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        overlayPolicy: "replace-non-modal",
        availability: () =>
          inputBlocked
            ? { state: "disabled", reason: "The composer is busy" }
            : { state: "enabled" },
        children: () => ({
          id: "chat-composer-context-add",
          title: "Add context",
          searchPlaceholder: "Choose source",
          groups: [
            {
              id: "context",
              items: [
                {
                  id: "images",
                  title: "Images",
                  availability: imageInputSupported
                    ? { state: "enabled" }
                    : {
                        state: "disabled",
                        reason:
                          imageInputDisabledReason ??
                          "Image input is unavailable",
                      },
                  execute: async () => onSelectContextImages(),
                },
                ...(onBrowseMediaAssets
                  ? [
                      {
                        id: "media-library",
                        title: "Media Library",
                        availability: imageInputSupported
                          ? ({ state: "enabled" } as const)
                          : ({
                              state: "disabled",
                              reason:
                                imageInputDisabledReason ??
                                "Image input is unavailable",
                            } as const),
                        execute: () => onBrowseMediaAssets(),
                      },
                    ]
                  : []),
                ...(onCreateMediaAsset
                  ? [
                      {
                        id: "media-create",
                        title: "Create in Media Studio",
                        execute: () =>
                          onCreateMediaAsset(bufferedDraft.getValue().trim()),
                      },
                    ]
                  : []),
                {
                  id: "files",
                  title: "Files",
                  execute: async () => onSelectContextFiles(),
                },
                {
                  id: "folders",
                  title: "Folders",
                  execute: async () => onSelectContextFolders(),
                },
              ],
            },
          ],
        }),
      },
      {
        id: "chat.composer.context.open",
        title: "Open context attachment",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          contextAttachments.length > 0 && onOpenContextAttachment
            ? { state: "enabled" }
            : { state: "disabled", reason: "No context attachments" },
        children: () => ({
          id: "chat-composer-context-open",
          title: "Open context attachment",
          searchPlaceholder: "Choose attachment",
          groups: [
            {
              id: "attachments",
              items: contextAttachments.map((attachment) => ({
                id: attachment.id,
                title: attachment.name,
                keywords: [
                  "path" in attachment ? attachment.path : attachment.assetId,
                ],
                execute: () => onOpenContextAttachment?.(attachment),
              })),
            },
          ],
        }),
      },
      {
        id: "chat.composer.context.remove",
        title: "Remove context attachment",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          contextAttachments.length > 0
            ? { state: "enabled" }
            : { state: "disabled", reason: "No context attachments" },
        children: () => ({
          id: "chat-composer-context-remove",
          title: "Remove context attachment",
          searchPlaceholder: "Choose attachment",
          groups: [
            {
              id: "attachments",
              items: contextAttachments.map((attachment) => ({
                id: attachment.id,
                title: attachment.name,
                execute: () => onRemoveContextAttachment(attachment.id),
              })),
            },
          ],
        }),
      },
      {
        id: "chat.composer.context.clear",
        title: "Clear context attachments",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          contextAttachments.length > 0
            ? { state: "enabled" }
            : { state: "disabled", reason: "No context attachments" },
        execute: () => onClearContextAttachments(),
      },
      ...toggles.map(
        (toggle): CommandDefinition => ({
          id: `chat.composer.${toggle.id}.toggle`,
          title: `${toggle.pressed ? "Disable" : "Enable"} ${toggle.label.toLowerCase()}`,
          group: "Chat",
          keywords: toggle.description ? [toggle.description] : undefined,
          scope: { kind: "view", ownerId: "chat" },
          palette: "visible",
          availability: () =>
            inputBlocked
              ? { state: "disabled", reason: "The composer is busy" }
              : toggle.disabled
                ? {
                    state: "disabled",
                    reason:
                      toggle.description ?? `${toggle.label} is unavailable`,
                  }
                : { state: "enabled" },
          execute: () => toggle.onPressedChange(!toggle.pressed),
        }),
      ),
      ...toggles.flatMap((toggle): CommandDefinition[] =>
        toggle.onManage
          ? [
              {
                id: `chat.composer.${toggle.id}.manage`,
                title:
                  toggle.manageLabel ?? `Manage ${toggle.label.toLowerCase()}`,
                group: "Chat",
                scope: { kind: "view", ownerId: "chat" },
                palette: "visible",
                overlayPolicy: "replace-non-modal",
                availability: () =>
                  inputBlocked
                    ? { state: "disabled", reason: "The composer is busy" }
                    : { state: "enabled" },
                execute: () => toggle.onManage?.(),
              },
            ]
          : [],
      ),
      ...actions.map(
        (action): CommandDefinition => ({
          id: `chat.composer.${action.id}`,
          title: action.label,
          group: "Chat",
          scope: { kind: "view", ownerId: "chat" },
          palette: "visible",
          availability: () =>
            inputBlocked
              ? { state: "disabled", reason: "The composer is busy" }
              : action.disabled
                ? {
                    state: "disabled",
                    reason: `${action.label} is unavailable`,
                  }
                : { state: "enabled" },
          execute: () => action.onClick(),
        }),
      ),
      ...actions.flatMap((action) =>
        (action.contextActions ?? []).map(
          (contextAction, index): CommandDefinition => ({
            id: `chat.composer.${action.id}.option.${index}`,
            title: `${contextAction.label} for ${action.id.replaceAll("-", " ")}`,
            group: "Chat",
            scope: { kind: "view", ownerId: "chat" },
            palette: "visible",
            current: () => contextAction.checked ?? false,
            availability: () =>
              inputBlocked
                ? { state: "disabled", reason: "The composer is busy" }
                : action.disabled || contextAction.disabled
                  ? {
                      state: "disabled",
                      reason: `${action.label} is unavailable`,
                    }
                  : { state: "enabled" },
            execute: () => contextAction.onSelect(),
          }),
        ),
      ),
      {
        id: "chat.composer.iterations.select",
        title: "Choose iterations",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          inputBlocked
            ? { state: "disabled", reason: "The composer is busy" }
            : iterationsEnabled
              ? { state: "enabled" }
              : {
                  state: "disabled",
                  reason: iterationsDisabledReason ??
                    (showCancelAlongsideSend
                      ? "Iterations unavailable while editing a message"
                      : "Turn off Interview to repeat this request"),
                },
        children: () => ({
          id: "chat-composer-iterations",
          title: "Iterations",
          searchPlaceholder: "Choose iteration count",
          groups: [
            {
              id: "iterations",
              items: Array.from(
                { length: MAX_REQUEST_ITERATIONS },
                (_, index): CommandPageItem => {
                  const count = index + 1;
                  return {
                    id: String(count),
                    title: String(count),
                    current: count === iterationCount,
                    execute: () => selectIterationCount(count),
                  };
                },
              ),
            },
          ],
        }),
      },
      {
        id: "chat.task.message-action.select",
        title: "Choose running-task message action",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          isExecuting
            ? { state: "enabled" }
            : { state: "disabled", reason: "No task is running" },
        children: () => ({
          id: "chat-running-task-message-action",
          title: "Running-task message action",
          searchPlaceholder: "Choose action",
          numericSelection: true,
          groups: [
            {
              id: "actions",
              items: RUNNING_TASK_MESSAGE_ACTIONS.map(
                (action, index): CommandPageItem => ({
                  id: action.id,
                  title: action.label,
                  current: action.id === selectedRunningAction,
                  availability: isRunningActionAvailable(action.id)
                    ? { state: "enabled" }
                    : { state: "disabled", reason: STEER_UNAVAILABLE_REASON },
                  numericKey: String(
                    index + 1,
                  ) as CommandPageItem["numericKey"],
                  execute: () => onRunningTaskMessageActionChange?.(action.id),
                }),
              ),
            },
          ],
        }),
      },
      {
        id: "chat.queue.open",
        title: "Open queue",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        overlayPolicy: "replace-non-modal",
        availability: () =>
          queuedMessages.length > 0
            ? { state: "enabled" }
            : { state: "disabled", reason: "No queued messages" },
        execute: () => setQueueOpen(true),
      },
      {
        id: "chat.queue.remove",
        title: "Remove queued message",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          queuedMessages.length > 0 && onQueuedMessageRemove
            ? { state: "enabled" }
            : { state: "disabled", reason: "No queued messages" },
        children: () => ({
          id: "chat-queue-remove",
          title: "Remove queued message",
          searchPlaceholder: "Choose message",
          groups: [
            {
              id: "messages",
              items: queuedMessages.map((message, index) => ({
                id: message.id,
                title:
                  message.content.trim().replace(/\s+/gu, " ") ||
                  `Queued message ${index + 1}`,
                execute: () => onQueuedMessageRemove?.(message.id),
              })),
            },
          ],
        }),
      },
      {
        id: "chat.queue.move",
        title: "Move queued message",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          queuedMessages.length > 1 && onQueuedMessageMove
            ? { state: "enabled" }
            : { state: "hidden" },
        children: () => ({
          id: "chat-queue-move",
          title: "Move queued message",
          searchPlaceholder: "Choose message and direction",
          groups: [
            {
              id: "messages",
              items: queuedMessages.flatMap((message, index) => {
                const title =
                  message.content.trim().replace(/\s+/gu, " ") ||
                  `Queued message ${index + 1}`;
                return [
                  {
                    id: `${message.id}:top`,
                    title: `Move to top: ${title}`,
                    availability:
                      index > 0 && onQueuedMessageReorder
                        ? ({ state: "enabled" } as const)
                        : ({ state: "hidden" } as const),
                    execute: () => onQueuedMessageReorder?.(message.id, 0),
                  },
                  {
                    id: `${message.id}:up`,
                    title: `Move up: ${title}`,
                    availability:
                      index > 0
                        ? ({ state: "enabled" } as const)
                        : ({ state: "hidden" } as const),
                    execute: () => onQueuedMessageMove?.(message.id, -1),
                  },
                  {
                    id: `${message.id}:down`,
                    title: `Move down: ${title}`,
                    availability:
                      index < queuedMessages.length - 1
                        ? ({ state: "enabled" } as const)
                        : ({ state: "hidden" } as const),
                    execute: () => onQueuedMessageMove?.(message.id, 1),
                  },
                  {
                    id: `${message.id}:bottom`,
                    title: `Move to bottom: ${title}`,
                    availability:
                      index < queuedMessages.length - 1 && onQueuedMessageReorder
                        ? ({ state: "enabled" } as const)
                        : ({ state: "hidden" } as const),
                    execute: () =>
                      onQueuedMessageReorder?.(
                        message.id,
                        queuedMessages.length - 1,
                      ),
                  },
                ];
              }),
            },
          ],
        }),
      },
      {
        id: "chat.queue.context.add",
        title: "Add context to queued message",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          queuedMessages.length > 0 && onQueuedMessageSelectContextAttachments
            ? { state: "enabled" }
            : { state: "hidden" },
        children: () => ({
          id: "chat-queue-context-add",
          title: "Add context to queued message",
          searchPlaceholder: "Choose message and source",
          groups: [
            {
              id: "messages",
              items: queuedMessages.flatMap((message, index) => {
                const title =
                  message.content.trim().replace(/\s+/gu, " ") ||
                  `Queued message ${index + 1}`;
                return (["files", "folders", "images"] as const).map(
                  (kind) => ({
                    id: `${message.id}:${kind}`,
                    title: `${kind[0]?.toUpperCase()}${kind.slice(1)}: ${title}`,
                    availability:
                      kind === "images" && !imageInputSupported
                        ? ({
                            state: "disabled",
                            reason:
                              imageInputDisabledReason ??
                              "Image input is unavailable",
                          } as const)
                        : ({ state: "enabled" } as const),
                    execute: () =>
                      onQueuedMessageSelectContextAttachments?.(
                        message.id,
                        kind,
                      ),
                  }),
                );
              }),
            },
          ],
        }),
      },
      {
        id: "chat.queue.context.open",
        title: "Open queued-message attachment",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          onOpenContextAttachment &&
          queuedMessages.some((message) => message.attachments.length)
            ? { state: "enabled" }
            : { state: "hidden" },
        children: () => ({
          id: "chat-queue-context-open",
          title: "Open queued-message attachment",
          searchPlaceholder: "Search attachments",
          groups: [
            {
              id: "attachments",
              items: queuedMessages.flatMap((message) =>
                message.attachments.map((attachment) => ({
                  id: `${message.id}:${attachment.id}`,
                  title: attachment.name,
                  execute: () => onOpenContextAttachment?.(attachment),
                })),
              ),
            },
          ],
        }),
      },
      {
        id: "chat.queue.context.clear",
        title: "Clear queued-message context",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          onQueuedMessageClearContextAttachments &&
          queuedMessages.some((message) => message.attachments.length)
            ? { state: "enabled" }
            : { state: "hidden" },
        children: () => ({
          id: "chat-queue-context-clear",
          title: "Clear queued-message context",
          searchPlaceholder: "Choose message",
          groups: [
            {
              id: "messages",
              items: queuedMessages.flatMap((message, index) =>
                message.attachments.length
                  ? [
                      {
                        id: message.id,
                        title:
                          message.content.trim().replace(/\s+/gu, " ") ||
                          `Queued message ${index + 1}`,
                        execute: () =>
                          onQueuedMessageClearContextAttachments?.(message.id),
                      },
                    ]
                  : [],
              ),
            },
          ],
        }),
      },
    ];
  }, [
    actions,
    bufferedDraft.getValue,
    canCancel,
    canSubmit,
    contextAttachments,
    imageInputDisabledReason,
    imageInputSupported,
    inputBlocked,
    isExecuting,
    iterationCount,
    iterationsEnabled,
    iterationsDisabledReason,
    onBrowseMediaAssets,
    onCancel,
    onClearContextAttachments,
    onCreateMediaAsset,
    onOpenContextAttachment,
    onQueuedMessageRemove,
    onQueuedMessageMove,
    onQueuedMessageReorder,
    onQueuedMessageSelectContextAttachments,
    onQueuedMessageClearContextAttachments,
    onRemoveContextAttachment,
    onSelectContextFiles,
    onSelectContextFolders,
    onSelectContextImages,
    onRunningTaskMessageActionChange,
    queuedMessages,
    canSteerRunningTask,
    selectedRunningAction,
    sendDisabledReason,
    sendLabel,
    selectIterationCount,
    showCancelAlongsideSend,
    submit,
    toggles,
    variant,
  ]);
  useOptionalRegisterCommands(composerCommands);
  const queueDialog = queuePanelVisible ? (
    <CompactDialog
      open={queueOpen}
      onOpenChange={setQueueOpen}
      title={
        <>
          <ListOrdered className="h-4 w-4 shrink-0 text-sky-300" />
          Queue
          <span className="rounded-full bg-slate-800 px-2 text-xs leading-5 font-medium text-slate-300">
            {queuedMessages.length}
          </span>
        </>
      }
      description="Edit, reorder, or remove messages waiting to be sent."
      className="sm:max-w-2xl"
    >
      <QueuedMessagesPanel
        messages={queuedMessages}
        imageInputDisabled={!imageInputSupported}
        imageInputDisabledReason={imageInputDisabledReason}
        onOpenAttachment={onOpenContextAttachment}
        onMessageChange={onQueuedMessageChange}
        onMessageMove={onQueuedMessageMove}
        onMessageReorder={onQueuedMessageReorder}
        onMessageRemove={onQueuedMessageRemove}
        onMessageRetry={onQueuedMessageRetry}
        onMessageSelectAttachments={onQueuedMessageSelectContextAttachments}
        onMessagePasteImages={onQueuedMessagePasteContextImages}
        onMessageRemoveAttachment={onQueuedMessageRemoveContextAttachment}
        onMessageClearAttachments={onQueuedMessageClearContextAttachments}
      />
    </CompactDialog>
  ) : null;
  const sendControl = showCancelButton ? (
    <Button
      type="button"
      variant="outline"
      size={variant === "session" ? "icon" : undefined}
      aria-label={variant === "quick" ? "Cancel Quick Chat" : "Cancel task"}
      tooltip="Cancel"
      onClick={onCancel}
      className={styles.cancelButton}
    >
      <StopIcon className={cn(styles.iconClassName, "fill-current")} />
    </Button>
  ) : (
    <Button
      type="submit"
      variant="outline"
      size={variant === "session" ? "icon" : undefined}
      aria-label={sendLabel}
      tooltip={sendDisabledReason ?? sendLabel}
      disabled={inputBlocked || !canSubmit}
      {...SUBMIT_SHORTCUT_ACTION_PROPS}
      className={cn(
        styles.sendButton,
        !inputBlocked && canSubmit && styles.sendButtonActive,
      )}
    >
      <SendHorizonal className={styles.iconClassName} />
    </Button>
  );
  const editCancelControl = showCancelAlongsideSend ? (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label="Cancel edit"
      tooltip="Cancel edit"
      onClick={onCancel}
      className={styles.cancelButton}
    >
      <X className={styles.iconClassName} />
    </Button>
  ) : null;
  const sessionActionControls = showCancelAlongsideSend ? (
    <div
      role="group"
      aria-label="Edit message actions"
      className="app-composer-edit-actions"
    >
      {actionButtons}
      {editCancelControl}
      {sendControl}
    </div>
  ) : (
    <div className="app-composer-actions">
      {actionButtons}
      {variant === "session" ? (
        <Popover open={iterationsOpen} onOpenChange={setIterationsOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={
                iterationCount > 1
                  ? `Iterations: ${iterationCount}`
                  : "Iterations"
              }
              tooltip={
                iterationsEnabled
                  ? `Iterations: ${iterationCount}`
                  : iterationsDisabledReason ??
                    (showCancelAlongsideSend
                      ? "Iterations unavailable while editing a message"
                      : "Turn off Interview to repeat this request")
              }
              disabled={!iterationsEnabled || inputBlocked}
              className={cn(
                styles.iconButton,
                iterationCount > 1 &&
                  "border-sky-500/35 bg-sky-500/10 text-sky-100 hover:bg-sky-500/15",
              )}
            >
              {iterationCount > 1 ? (
                <span
                  aria-hidden="true"
                  className="text-[11px] font-semibold tabular-nums"
                >
                  ×{iterationCount}
                </span>
              ) : (
                <Repeat2 className={styles.iconClassName} />
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="end"
            sideOffset={8}
            className="w-60 rounded-2xl border-slate-800 bg-slate-950/95 p-3 shadow-2xl"
          >
            <label className="grid gap-2 text-xs font-medium text-slate-300">
              <span>Iterations</span>
              <select
                aria-label="Iterations"
                value={iterationCount}
                onChange={(event) =>
                  selectIterationCount(Number(event.target.value))
                }
                className="h-9 w-full rounded-lg border border-slate-800 bg-slate-900 px-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
              >
                {Array.from({ length: MAX_REQUEST_ITERATIONS }, (_, index) => (
                  <option key={index + 1} value={index + 1}>
                    {index + 1}
                  </option>
                ))}
              </select>
            </label>
            <label className="mt-3 grid gap-2 text-xs font-medium text-slate-300">
              <span>Loop mode</span>
              <select
                aria-label="Loop mode"
                value={iterationMode}
                onChange={(event) =>
                  setIterationMode(event.target.value as RequestIterationMode)
                }
                className="h-9 w-full rounded-lg border border-slate-800 bg-slate-900 px-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
              >
                <option value="repeat-prompt">Repeat prompt</option>
                <option value="continue">Continue after first</option>
                <option value="repeat-prompt-and-continue">
                  Repeat prompt + continue
                </option>
              </select>
            </label>
          </PopoverContent>
        </Popover>
      ) : null}
      {sendControl}
    </div>
  );

  if (variant === "quick") {
    return (
      <SubmitShortcut asChild>
        <form
          className="grid gap-2.5 [@media(max-height:620px)]:gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <ContextAttachmentsList
            attachments={contextAttachments}
            onOpen={onOpenContextAttachment}
            onRemove={onRemoveContextAttachment}
            onClearAll={onClearContextAttachments}
            compact={styles.attachmentListCompact}
          />

          <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/60 shadow-inner shadow-black/10 focus-within:border-sky-400/40 focus-within:ring-2 focus-within:ring-sky-500/20">
            {textarea}

            <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/75 px-2.5 py-2">
              {attachmentMenu}

              <div className="order-first min-w-0 flex-1 basis-full sm:order-none sm:basis-0 [&>button]:h-8 [&>button]:w-full [&>button]:max-w-none [&>button]:justify-start">
                {modelPicker}
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {toggleButtons}
                {actionButtons}
                {sendControl}
              </div>
            </div>
          </div>
        </form>
      </SubmitShortcut>
    );
  }

  return (
    <ComposerSurface
      className="app-agent-composer-session"
      busy={inputBlocked}
      disabled={inputBlocked}
      modelPicker={modelPicker}
      workspacePicker={workspacePicker}
      toolbarActions={toolbarActions}
      statusBar={statusBar}
      controls={
        <>
          {toolbarControls}
          {toolbarControls && toggleButtons.length > 0 ? (
            <hr className="m-composer-controls-divider" />
          ) : null}
          {toggleButtons}
        </>
      }
    >
      <ContextAttachmentsList
        attachments={contextAttachments}
        onOpen={onOpenContextAttachment}
        onRemove={onRemoveContextAttachment}
        onClearAll={onClearContextAttachments}
      />

      {inputHeader}

      <SubmitShortcut asChild>
        <form
          className="app-composer-form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {textarea}
          {attachmentMenu}
          {sessionActionControls}
        </form>
      </SubmitShortcut>

      {queueDialog}
    </ComposerSurface>
  );
};
