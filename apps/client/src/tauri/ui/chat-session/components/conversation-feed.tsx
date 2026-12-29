import { McpAppResults } from "@machdoch/client-ui/mcp-apps/results";
import { invokeWorkspaceTools } from "../../workspace-management/workspace-platform";
import { MessageEditor } from "@machdoch/client-ui/conversation/message-editor";
import { Pencil, RotateCcw } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useOptionalRegisterCommands } from "@machdoch/media-studio/tauri/ui/commands/command-context.js";
import { getOriginalPromptContent } from "@machdoch/product-ui";
import { createConversationCommands } from "@machdoch/client-ui/conversation/commands";
import { getRetryableAgentMessageIds } from "@machdoch/client-ui/conversation/retryable-messages";
import {
  isPromptEnhancementPlaceholderMessage,
  type ChatSessionMessage,
  type ChatSessionMessageReference,
} from "../../chat-session.model";
import {
  type ChatSessionContextAttachment,
  formatRequestIterationLabel,
} from "@machdoch/client-ui/composer/model";
import { ConversationEmptyState } from "@machdoch/client-ui/conversation/conversation-empty-state";
import { ConversationFrame } from "@machdoch/client-ui/conversation/conversation-frame";
import {
  MessageActionBar,
  MessageActionButton,
  MessageBubble,
  MessageBubbleActions,
  MessageContainer,
  MessageMenuButton,
  MessageRow,
} from "@machdoch/client-ui/conversation/message-row";
import { MessageRecoveryActions } from "@machdoch/client-ui/conversation/message-recovery-actions";
import { MessageSpeechActions } from "@machdoch/client-ui/conversation/message-speech-actions";
import {
  OriginalPromptPanel,
  OriginalPromptToggle,
} from "@machdoch/client-ui/conversation/original-prompt";
import { useMessageNavigation } from "@machdoch/client-ui/conversation/use-message-navigation";
import { TaskTimeoutControls } from "@machdoch/client-ui/conversation/task-timeout-controls";
import { resetDesktopTaskTimeout } from "../../runtime";
import { DESKTOP_SETTING_BOUNDS } from "../../../../core/runtime-contract.generated.js";
import { isTauri } from "@tauri-apps/api/core";
import {
  clampAiContextMessageLimit,
  DEFAULT_AI_CONTEXT_MESSAGE_LIMIT,
  getAiContextCutoffMessageId,
} from "../_helpers/ai-context-window";
import {
  createExecutionThinkingTrace,
  getExecutionMessageRenderKey,
  getRenderedMessageContent,
  getFinalSpeechAnswer,
} from "../_helpers/execution-message.tsx";
import {
  getRenderedMessageLimitForTarget,
  isNavigableConversationMessage,
} from "@machdoch/client-ui/conversation/message-navigation";
import { isRecoveredTaskCrashMessage } from "../_helpers/session-task-continuation";
import { getMessageWorkspaceRoot } from "../_helpers/message-workspace";
import {
  resolveMarkdownImageSource,
  type MarkdownImageSourceResolver,
} from "../_helpers/markdown-image-source";
import { MessageAttachmentsList } from "@machdoch/client-ui/composer/context-attachments";
import { MessageViewLocation } from "@machdoch/client-ui/conversation/message-view-location";
import { MessageReferenceLink } from "@machdoch/client-ui/conversation/message-reference-link";
import { ExecutionInsightRow } from "@machdoch/client-ui/conversation/execution-insight-row";
import { FollowUpSuggestions } from "@machdoch/client-ui/conversation/follow-up-suggestions";
import { AgentLiveRunExtras, RunExecutionPanel } from "./agent-live-run-extras";
import { getTaskFileChangeFiles, getTaskFileChangeHunks } from "../../runtime";
import { MarkdownContent } from "@machdoch/client-ui/conversation/markdown-content";
import { PromptEnhancementPending } from "./prompt-enhancement-pending";
import {
  MessageContextMenu,
  type MessageContextMenuTarget,
} from "@machdoch/client-ui/conversation/message-context-menu";

const taskFileChangeReader = {
  getFiles: getTaskFileChangeFiles,
  getHunks: getTaskFileChangeHunks,
};

export interface ConversationFeedProps {
  visibleMessages: ChatSessionMessage[];
  hideEmptyState?: boolean;
  showChangedFiles?: boolean;
  poseScenePreview?: ReactNode;
  promptEnhancementPreview?: {
    id: string;
    content: string;
    originalContent?: string;
    contextAttachments: ChatSessionContextAttachment[];
  } | null;
  workspaceRoot?: string | null;
  aiContextMessageLimit?: number;
  isSessionRunning?: boolean;
  bottomRef: Ref<HTMLDivElement>;
  onRetryTask: (message: ChatSessionMessage) => void;
  onRetryMessage?: (message: ChatSessionMessage) => boolean;
  onEditMessage?: (message: ChatSessionMessage, content: string) => boolean;
  onStartEditMessage?: (message: ChatSessionMessage) => void;
  activeEditingMessageId?: string | null;
  editingPromptEnhancement?: {
    messageId: string;
  } | null;
  onCancelPromptEnhancement?: () => void;
  onContinueTask: (message: ChatSessionMessage) => void;
  /** Puts a suggested follow-up into the composer. */
  onPickSuggestion?: (suggestion: string) => void;
  /** Sends a suggested follow-up as the next message. */
  onSendSuggestion?: (suggestion: string) => void;
  onSaveMessageAsContextPack?: (message: ChatSessionMessage) => void;
  onShareMessage?: (message: ChatSessionMessage) => void;
  getMessageReferenceTitle?: (
    reference: ChatSessionMessageReference,
  ) => string | null;
  onOpenMessageReference?: (reference: ChatSessionMessageReference) => void;
  navigationRequestMessageId?: string | null;
  onNavigationRequestHandled?: () => void;
  onOpenWorkspaceFile: (
    relativePath: string,
    line?: number,
    workspaceRoot?: string | null,
    external?: boolean,
  ) => void;
  onOpenLocalFile?: (path: string, line?: number, external?: boolean) => void;
  onOpenAttachment?: (
    attachment: ChatSessionContextAttachment,
    workspaceRoot?: string | null,
  ) => void;
  voicePlayback: {
    supported: boolean;
    errorText?: string | null;
    onDismissError?: () => void;
    speakingMessageId: string | null;
    onSpeakMessage: (message: ChatSessionMessage) => void;
    onOpenInStudio?: (message: ChatSessionMessage) => void;
    onSaveSpeech?: (message: ChatSessionMessage) => void;
    onStopSpeaking: () => void;
  };
}

const INITIAL_RENDERED_MESSAGE_LIMIT = 80;
const RENDERED_MESSAGE_PAGE_SIZE = 80;

interface ConversationMessageRowProps {
  showChangedFiles: boolean;
  aiContextMessageLimit: number;
  canContinueMessage: boolean;
  canRetryMessage: boolean;
  editContent: string;
  isEditing: boolean;
  isActiveEditing: boolean;
  isDimmedForEditing: boolean;
  isPromptEnhancing: boolean;
  isAiContextStart: boolean;
  isNavigationHighlighted: boolean;
  isNavigationTarget: boolean;
  isOriginalPromptExpanded: boolean;
  isSpeakingMessage: boolean;
  message: ChatSessionMessage;
  referenceTitle: string | null;
  onOpenReference: (reference: ChatSessionMessageReference) => void;
  onContinueTask: (message: ChatSessionMessage) => void;
  onCancelEditing: () => void;
  onCancelPromptEnhancement?: () => void;
  onEditContentChange: (content: string) => void;
  onEditMessage?: (message: ChatSessionMessage) => void;
  onOpenAttachment?: (
    attachment: ChatSessionContextAttachment,
    workspaceRoot?: string | null,
  ) => void;
  onOpenMessageContextMenu: (
    event: MouseEvent<HTMLDivElement>,
    message: ChatSessionMessage,
    content: string,
    canSaveAsContextPack: boolean,
  ) => void;
  onOpenWorkspaceFile: (
    relativePath: string,
    line?: number,
    workspaceRoot?: string | null,
    external?: boolean,
  ) => void;
  onOpenLocalFile?: (path: string, line?: number, external?: boolean) => void;
  resolveImageSource: MarkdownImageSourceResolver;
  onMessageElementChange: (
    messageId: string,
    element: HTMLDivElement | null,
  ) => void;
  onRetryTask: (message: ChatSessionMessage) => void;
  onRetryMessage?: (message: ChatSessionMessage) => void;
  onSaveMessageAsContextPack?: (message: ChatSessionMessage) => void;
  onSpeakMessage: (message: ChatSessionMessage) => void;
  onOpenInStudio?: (message: ChatSessionMessage) => void;
  onSaveSpeech?: (message: ChatSessionMessage) => void;
  onStopSpeaking: () => void;
  onToggleOriginalPrompt: (messageId: string) => void;
  /** Set only on the latest answer while no task runs. */
  onPickSuggestion?: (suggestion: string) => void;
  onSendSuggestion?: (suggestion: string) => void;
  voicePlaybackSupported: boolean;
  workspaceRoot?: string | null;
}

const ConversationMessageRow = memo(function ConversationMessageRow({
  showChangedFiles,
  aiContextMessageLimit,
  canContinueMessage,
  canRetryMessage,
  editContent,
  isActiveEditing,
  isDimmedForEditing,
  isEditing,
  isAiContextStart,
  isNavigationHighlighted,
  isNavigationTarget,
  isOriginalPromptExpanded,
  isPromptEnhancing,
  isSpeakingMessage,
  message,
  referenceTitle,
  onOpenReference,
  onCancelEditing,
  onCancelPromptEnhancement,
  onContinueTask,
  onEditContentChange,
  onEditMessage,
  onOpenAttachment,
  onOpenMessageContextMenu,
  onOpenWorkspaceFile,
  onOpenLocalFile,
  resolveImageSource,
  onMessageElementChange,
  onRetryTask,
  onRetryMessage,
  onSaveMessageAsContextPack,
  onSpeakMessage,
  onOpenInStudio,
  onSaveSpeech,
  onStopSpeaking,
  onToggleOriginalPrompt,
  onPickSuggestion,
  onSendSuggestion,
  voicePlaybackSupported,
  workspaceRoot,
}: ConversationMessageRowProps): JSX.Element | null {
  if (!isNavigableConversationMessage(message)) {
    return null;
  }

  const isPromptEnhancementPlaceholder =
    isPromptEnhancementPlaceholderMessage(message);

  const renderedContent = getRenderedMessageContent(message);
  const originalPromptContent =
    message.role === "user"
      ? getOriginalPromptContent(
          renderedContent,
          message.promptEnhancement?.originalContent,
        )
      : null;
  const originalPromptPanelId = `original-prompt-${message.id}`;
  const thinkingTrace =
    message.source?.kind === "execution"
      ? (message.source.thinking ??
        createExecutionThinkingTrace(message.source.execution))
      : message.source?.kind === "thinking"
        ? message.source.thinking
        : null;
  const shouldRenderBubble =
    message.role === "user" || renderedContent.trim().length > 0;
  const showSpeechActions =
    getFinalSpeechAnswer(message, "") !== null &&
    Boolean(voicePlaybackSupported || onOpenInStudio || onSaveSpeech);
  const showCrashRecoveryActions = isRecoveredTaskCrashMessage(message);
  const messageAttachments =
    message.role === "user" ? (message.contextAttachments ?? []) : [];
  const messageReference =
    message.role === "user" ? message.reference : undefined;
  const canSaveMessageAsContextPack =
    message.role === "user" && Boolean(onSaveMessageAsContextPack);
  const canEditMessage =
    message.role === "user" && !message.taskAction && Boolean(onEditMessage);
  const showInlineRetry =
    message.role === "agent" &&
    canRetryMessage &&
    shouldRenderBubble &&
    !showCrashRecoveryActions &&
    message.source?.kind !== "execution";
  const retryMessage = (): void => {
    if (onRetryMessage) {
      onRetryMessage(message);
      return;
    }

    onRetryTask(message);
  };
  const openWorkspaceFile = (
    relativePath: string,
    line?: number,
    external?: boolean,
  ): void => {
    onOpenWorkspaceFile(relativePath, line, workspaceRoot, external);
  };
  const openAttachment = onOpenAttachment
    ? (attachment: ChatSessionContextAttachment): void => {
        onOpenAttachment(attachment, workspaceRoot);
      }
    : undefined;

  return (
    <MessageContainer
      messageId={message.id}
      role={message.role}
      current={isNavigationTarget}
      highlighted={isNavigationHighlighted}
      dimmed={isDimmedForEditing}
      onElementChange={onMessageElementChange}
    >
      {isAiContextStart ? (
        <div
          role="separator"
          aria-label={`AI context starts here. Last ${aiContextMessageLimit} messages are included.`}
          className="app-ai-context-separator flex items-center gap-3 px-2 py-1 text-xs font-medium text-slate-500"
        >
          <div className="h-px flex-1 bg-slate-800" />
          <span className="shrink-0 rounded-full border border-sky-500/20 bg-sky-500/10 px-3 py-1 text-sky-200">
            AI context starts here - last {aiContextMessageLimit} messages
          </span>
          <div className="h-px flex-1 bg-slate-800" />
        </div>
      ) : null}

      {message.role === "user" &&
      message.executionAttempt &&
      message.executionAttempt.retryNumber > 0 ? (
        <div
          role="status"
          className="flex items-center gap-2 px-2 text-xs text-amber-300"
        >
          <RotateCcw aria-hidden="true" className="size-3.5" />
          <span>
            Retry {message.executionAttempt.retryNumber} of{" "}
            {message.executionAttempt.retryLimit} · Previous execution failed
          </span>
        </div>
      ) : (
        <MessageRow role={message.role}>
          {thinkingTrace ? (
            <div className="app-thinking-wrapper w-full min-w-0 max-w-full pt-1 lg:max-w-4xl">
              <RunExecutionPanel
                trace={thinkingTrace}
                taskId={message.taskId}
                onSendMessage={onSendSuggestion}
                timeoutControls={
                  isTauri() &&
                  message.taskId &&
                  thinkingTrace.timeout?.idleTimeoutMs ? (
                    <TaskTimeoutControls
                      idleTimeoutMs={thinkingTrace.timeout.idleTimeoutMs}
                      bounds={DESKTOP_SETTING_BOUNDS.chatIdleTimeoutMinutes}
                      onReset={(minutes) =>
                        resetDesktopTaskTimeout(message.taskId!, minutes)
                      }
                    />
                  ) : null
                }
              />
            </div>
          ) : null}

          {thinkingTrace?.agentLive ? (
            <AgentLiveRunExtras
              trace={thinkingTrace}
              live={thinkingTrace.agentLive}
              taskId={message.taskId}
            />
          ) : null}

          {thinkingTrace && (
            <McpAppResults
              thinking={thinkingTrace}
              workspaceRoot={workspaceRoot}
              invoke={(root, input) =>
                invokeWorkspaceTools("run_mcp_app_command", {
                  workspaceRoot: root,
                  input,
                })
              }
            />
          )}
          {message.role === "user" && message.iteration ? (
            <span className="px-1 text-xs font-medium text-sky-200">
              {formatRequestIterationLabel(message.iteration)}
            </span>
          ) : null}

          {shouldRenderBubble ? (
            <MessageBubble
              role={message.role}
              editing={isEditing}
              editTarget={isActiveEditing}
              originalPromptToggle={
                originalPromptContent && !isEditing ? (
                  <OriginalPromptToggle
                    expanded={isOriginalPromptExpanded}
                    panelId={originalPromptPanelId}
                    onToggle={() => onToggleOriginalPrompt(message.id)}
                  />
                ) : null
              }
              actions={
                message.role === "agent" ? (
                  <MessageBubbleActions touchOnly={!showSpeechActions}>
                    {showSpeechActions ? (
                      <MessageSpeechActions
                        playbackSupported={voicePlaybackSupported}
                        speaking={isSpeakingMessage}
                        onSpeak={() => onSpeakMessage(message)}
                        onStopSpeaking={onStopSpeaking}
                        onOpenInStudio={
                          onOpenInStudio
                            ? () => onOpenInStudio(message)
                            : undefined
                        }
                        onSave={
                          onSaveSpeech ? () => onSaveSpeech(message) : undefined
                        }
                      />
                    ) : null}
                    <MessageMenuButton />
                  </MessageBubbleActions>
                ) : null
              }
              onContextMenu={
                isEditing
                  ? undefined
                  : (event) =>
                      onOpenMessageContextMenu(
                        event,
                        message,
                        renderedContent,
                        canSaveMessageAsContextPack,
                      )
              }
            >
              {isActiveEditing && !isEditing ? (
                <span className="mb-2 inline-flex rounded-full border border-sky-300/30 bg-sky-400/10 px-2 py-0.5 text-[11px] font-medium text-sky-100">
                  Editing
                </span>
              ) : null}

              {isEditing ? (
                <MessageEditor
                  value={editContent}
                  onChange={onEditContentChange}
                  onCancel={onCancelEditing}
                  onSubmit={() => onEditMessage?.(message)}
                />
              ) : (
                <MarkdownContent
                  content={renderedContent}
                  workspaceRoot={workspaceRoot}
                  onOpenWorkspaceFile={openWorkspaceFile}
                  onOpenLocalFile={onOpenLocalFile}
                  resolveImageSource={resolveImageSource}
                  className={
                    message.role === "user"
                      ? "app-user-message-text"
                      : undefined
                  }
                />
              )}

              {isPromptEnhancementPlaceholder || isPromptEnhancing ? (
                <PromptEnhancementPending
                  onCancel={onCancelPromptEnhancement}
                  className="mt-3"
                />
              ) : null}
            </MessageBubble>
          ) : null}

          {originalPromptContent && isOriginalPromptExpanded && !isEditing ? (
            <OriginalPromptPanel id={originalPromptPanelId}>
              <MarkdownContent
                content={originalPromptContent}
                workspaceRoot={workspaceRoot}
                onOpenWorkspaceFile={openWorkspaceFile}
                onOpenLocalFile={onOpenLocalFile}
                resolveImageSource={resolveImageSource}
              />
            </OriginalPromptPanel>
          ) : null}

          {messageAttachments.length > 0 ? (
            <MessageAttachmentsList
              attachments={messageAttachments}
              onOpen={openAttachment}
              align={message.role === "user" ? "end" : "start"}
            />
          ) : null}

          {message.role === "user" && message.viewLocation ? (
            <MessageViewLocation location={message.viewLocation} />
          ) : null}

          {messageReference && referenceTitle ? (
            <MessageReferenceLink
              title={referenceTitle}
              onOpen={() => onOpenReference(messageReference)}
            />
          ) : null}

          {message.role === "user" && !isEditing ? (
            <MessageActionBar touchOnly={!canEditMessage}>
              {canEditMessage ? (
                <MessageActionButton
                  icon={Pencil}
                  label="Edit"
                  onClick={() => onEditMessage?.(message)}
                />
              ) : null}
              <MessageMenuButton />
            </MessageActionBar>
          ) : null}

          {showInlineRetry ? (
            <MessageActionBar touchOnly={false}>
              <MessageActionButton
                icon={RotateCcw}
                label="Retry"
                onClick={retryMessage}
              />
            </MessageActionBar>
          ) : null}

          {message.source?.kind === "execution" ? (
            <ExecutionInsightRow
              showChangedFiles={showChangedFiles}
              fileChangeReader={taskFileChangeReader}
              execution={message.source.execution}
              onRetryTask={canRetryMessage ? retryMessage : undefined}
              onContinueTask={
                canContinueMessage ? () => onContinueTask(message) : undefined
              }
              onOpenWorkspaceFile={openWorkspaceFile}
            />
          ) : null}

          {onPickSuggestion && message.source?.kind === "execution" ? (
            <FollowUpSuggestions
              suggestions={thinkingTrace?.agentLive?.suggestions ?? []}
              onPick={onPickSuggestion}
              {...(onSendSuggestion ? { onSend: onSendSuggestion } : {})}
            />
          ) : null}

          {showCrashRecoveryActions ? (
            <MessageRecoveryActions
              onRetry={retryMessage}
              onContinue={
                canContinueMessage ? () => onContinueTask(message) : undefined
              }
            />
          ) : null}
        </MessageRow>
      )}
    </MessageContainer>
  );
});

export const ConversationFeed = ({
  visibleMessages,
  hideEmptyState = false,
  showChangedFiles = true,
  poseScenePreview,
  promptEnhancementPreview = null,
  workspaceRoot,
  aiContextMessageLimit = DEFAULT_AI_CONTEXT_MESSAGE_LIMIT,
  isSessionRunning = false,
  bottomRef,
  onRetryTask,
  onRetryMessage,
  onEditMessage,
  onStartEditMessage,
  activeEditingMessageId = null,
  editingPromptEnhancement = null,
  onCancelPromptEnhancement,
  onContinueTask,
  onPickSuggestion,
  onSendSuggestion,
  onSaveMessageAsContextPack,
  onShareMessage,
  getMessageReferenceTitle,
  onOpenMessageReference,
  navigationRequestMessageId = null,
  onNavigationRequestHandled,
  onOpenWorkspaceFile,
  onOpenLocalFile,
  onOpenAttachment,
  voicePlayback,
}: ConversationFeedProps): JSX.Element => {
  const [messageContextMenu, setMessageContextMenu] =
    useState<MessageContextMenuTarget<ChatSessionMessage> | null>(null);
  const closeMessageContextMenu = useCallback(
    () => setMessageContextMenu(null),
    [],
  );
  const [expandedOriginalPromptIds, setExpandedOriginalPromptIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [renderedMessageLimit, setRenderedMessageLimit] = useState(
    INITIAL_RENDERED_MESSAGE_LIMIT,
  );
  const openCallbacksRef = useRef({
    onOpenWorkspaceFile,
    onOpenLocalFile,
    onOpenAttachment,
    onOpenMessageReference,
  });
  useLayoutEffect(() => {
    openCallbacksRef.current = {
      onOpenWorkspaceFile,
      onOpenLocalFile,
      onOpenAttachment,
      onOpenMessageReference,
    };
  }, [
    onOpenWorkspaceFile,
    onOpenLocalFile,
    onOpenAttachment,
    onOpenMessageReference,
  ]);
  const openMessageReference = useCallback(
    (reference: ChatSessionMessageReference) => {
      openCallbacksRef.current.onOpenMessageReference?.(reference);
    },
    [],
  );
  const openLocalFile = useCallback(
    (path: string, line?: number, external?: boolean) => {
      openCallbacksRef.current.onOpenLocalFile?.(path, line, external);
    },
    [],
  );
  const openWorkspaceFile = useCallback(
    (
      relativePath: string,
      line?: number,
      messageWorkspaceRoot?: string | null,
      external?: boolean,
    ) => {
      openCallbacksRef.current.onOpenWorkspaceFile(
        relativePath,
        line,
        messageWorkspaceRoot,
        external,
      );
    },
    [],
  );
  const openAttachment = useCallback(
    (
      attachment: ChatSessionContextAttachment,
      messageWorkspaceRoot?: string | null,
    ) => {
      openCallbacksRef.current.onOpenAttachment?.(
        attachment,
        messageWorkspaceRoot,
      );
    },
    [],
  );
  const imageSourceResolversRef = useRef(
    new Map<string, MarkdownImageSourceResolver>(),
  );
  const getImageSourceResolver = useCallback(
    (messageWorkspaceRoot: string | null | undefined) => {
      const key = messageWorkspaceRoot ?? "";
      const cachedResolver = imageSourceResolversRef.current.get(key);
      if (cachedResolver) return cachedResolver;
      const resolver: MarkdownImageSourceResolver = (href) =>
        resolveMarkdownImageSource(href, messageWorkspaceRoot);
      imageSourceResolversRef.current.set(key, resolver);
      return resolver;
    },
    [],
  );
  const revealMessage = useCallback(
    (message: ChatSessionMessage): void =>
      setRenderedMessageLimit((currentLimit) =>
        getRenderedMessageLimitForTarget(
          visibleMessages,
          message.id,
          currentLimit,
        ),
      ),
    [visibleMessages],
  );
  const {
    state: navigationState,
    selectedMessageId: selectedNavigationMessageId,
    highlightedMessageId: highlightedNavigationMessageId,
    navigateToMessage,
    registerMessageElement,
  } = useMessageNavigation({
    messages: visibleMessages,
    renderedMessageCount: renderedMessageLimit,
    onBeforeNavigate: revealMessage,
  });
  useEffect(() => {
    if (!navigationRequestMessageId) return;
    const target = visibleMessages.find(
      (message) => message.id === navigationRequestMessageId,
    );
    if (target) navigateToMessage(target);
    onNavigationRequestHandled?.();
  }, [
    navigateToMessage,
    navigationRequestMessageId,
    onNavigationRequestHandled,
    visibleMessages,
  ]);
  const retryConversationMessage = useCallback(
    (message: ChatSessionMessage): void => {
      void onRetryMessage?.(message);
    },
    [onRetryMessage],
  );

  const toggleOriginalPrompt = useCallback((messageId: string): void => {
    setExpandedOriginalPromptIds((current) => {
      const next = new Set(current);

      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }

      return next;
    });
  }, []);

  const cancelEditing = useCallback((): void => {
    setEditingMessageId(null);
    setEditContent("");
  }, []);

  const startEditing = useCallback(
    (message: ChatSessionMessage): void => {
      if (onStartEditMessage) {
        onStartEditMessage(message);
        return;
      }

      setEditingMessageId(message.id);
      setEditContent(getRenderedMessageContent(message));
    },
    [onStartEditMessage],
  );

  const submitEditedMessage = useCallback(
    (message: ChatSessionMessage): void => {
      if (!onEditMessage?.(message, editContent)) {
        return;
      }

      cancelEditing();
    },
    [cancelEditing, editContent, onEditMessage],
  );

  useEffect(() => {
    if (
      editingMessageId &&
      (isSessionRunning ||
        !visibleMessages.some((message) => message.id === editingMessageId))
    ) {
      cancelEditing();
    }
  }, [cancelEditing, editingMessageId, isSessionRunning, visibleMessages]);

  const openMessageContextMenu = useCallback(
    (
      event: MouseEvent<HTMLDivElement>,
      message: ChatSessionMessage,
      content: string,
      canSaveAsContextPack: boolean,
    ): void => {
      event.preventDefault();
      event.stopPropagation();

      if (!content && !message.content && !canSaveAsContextPack) {
        setMessageContextMenu(null);
        return;
      }

      setMessageContextMenu({
        message,
        content,
        bubble: event.currentTarget,
        canSaveAsContextPack,
        left: event.clientX,
        top: event.clientY,
      });
    },
    [],
  );

  const conversationCommandStateRef = useRef({
    visibleMessages,
    hasEarlierMessages: visibleMessages.length > renderedMessageLimit,
    loadEarlierMessages: () =>
      setRenderedMessageLimit((limit) =>
        Math.min(visibleMessages.length, limit + RENDERED_MESSAGE_PAGE_SIZE),
      ),
    navigationState,
    selectedNavigationMessageId,
    isSessionRunning,
    activeEditingMessageId,
    editingMessageId,
    editContent,
    onRetryTask,
    onRetryMessage,
    onEditMessage,
    onStartEditMessage,
    onContinueTask,
    onSaveMessageAsContextPack,
    onOpenAttachment,
    workspaceRoot,
    voicePlayback,
    navigateToMessage,
    startEditing,
    submitEditedMessage,
    cancelEditing,
    toggleOriginalPrompt,
  });
  conversationCommandStateRef.current = {
    visibleMessages,
    hasEarlierMessages: visibleMessages.length > renderedMessageLimit,
    loadEarlierMessages: () =>
      setRenderedMessageLimit((limit) =>
        Math.min(visibleMessages.length, limit + RENDERED_MESSAGE_PAGE_SIZE),
      ),
    navigationState,
    selectedNavigationMessageId,
    isSessionRunning,
    activeEditingMessageId,
    editingMessageId,
    editContent,
    onRetryTask,
    onRetryMessage,
    onEditMessage,
    onStartEditMessage,
    onContinueTask,
    onSaveMessageAsContextPack,
    onOpenAttachment,
    workspaceRoot,
    voicePlayback,
    navigateToMessage,
    startEditing,
    submitEditedMessage,
    cancelEditing,
    toggleOriginalPrompt,
  };
  const conversationCommands = useMemo(
    () =>
      createConversationCommands({
        state: () => conversationCommandStateRef.current,
        getContent: getRenderedMessageContent,
        getRetryableMessageIds: getRetryableAgentMessageIds,
        canContinue: (message: ChatSessionMessage) =>
          message.source?.kind === "execution" ||
          isRecoveredTaskCrashMessage(message),
        canEdit: (message: ChatSessionMessage) =>
          message.role === "user" && !message.taskAction,
        canSaveAsContextPack: (message: ChatSessionMessage) =>
          message.role === "user",
        canSpeak: (message: ChatSessionMessage) => message.role === "agent",
        getOriginalPrompt: (message: ChatSessionMessage) =>
          getOriginalPromptContent(
            getRenderedMessageContent(message),
            message.promptEnhancement?.originalContent,
          ),
        getAttachments: (message: ChatSessionMessage) =>
          message.contextAttachments ?? [],
        getWorkspace: getMessageWorkspaceRoot,
      }),
    [],
  );
  useOptionalRegisterCommands(conversationCommands);

  if (visibleMessages.length === 0 && !promptEnhancementPreview) {
    if (hideEmptyState) {
      return (
        <div className="app-conversation-feed mx-auto flex w-full max-w-6xl min-w-0 flex-col px-4 pt-8 lg:px-6">
          {poseScenePreview}
          <div ref={bottomRef} className="h-2 shrink-0" />
        </div>
      );
    }
    return <ConversationEmptyState />;
  }

  const normalizedAiContextMessageLimit = clampAiContextMessageLimit(
    aiContextMessageLimit,
  );
  const cutoffMessageId = getAiContextCutoffMessageId(
    visibleMessages,
    normalizedAiContextMessageLimit,
  );
  const promptEnhancementPreviewOriginalContent = promptEnhancementPreview
    ? getOriginalPromptContent(
        promptEnhancementPreview.content,
        promptEnhancementPreview.originalContent,
      )
    : null;
  const promptEnhancementPreviewExpanded = promptEnhancementPreview
    ? expandedOriginalPromptIds.has(promptEnhancementPreview.id)
    : false;
  const promptEnhancementPreviewPanelId = promptEnhancementPreview
    ? `original-prompt-${promptEnhancementPreview.id}`
    : "";
  const renderedMessages = visibleMessages.slice(-renderedMessageLimit);
  const activeEditingId = activeEditingMessageId ?? editingMessageId;
  const hasActiveMessageEdit = activeEditingId !== null;
  const hiddenMessageCount = visibleMessages.length - renderedMessages.length;
  const retryableAgentMessageIds = getRetryableAgentMessageIds(visibleMessages);
  const latestRetryableAgentMessageId =
    Array.from(retryableAgentMessageIds).at(-1) ?? null;
  const activeNavigationMessageId = navigationState.currentMessage?.id ?? null;

  return (
    <ConversationFrame
      alerts={
        voicePlayback.errorText
          ? [
              {
                message: voicePlayback.errorText,
                onDismiss: voicePlayback.onDismissError,
              },
            ]
          : []
      }
      navigationState={navigationState}
      onNavigate={navigateToMessage}
      earlierMessages={
        hiddenMessageCount > 0
          ? {
              count: hiddenMessageCount,
              onLoad: () =>
                setRenderedMessageLimit((current) =>
                  Math.min(
                    visibleMessages.length,
                    current + RENDERED_MESSAGE_PAGE_SIZE,
                  ),
                ),
            }
          : undefined
      }
      leadingMessageId={renderedMessages[0]?.id}
      bottomRef={bottomRef}
    >
      {renderedMessages.map((message) => {
        const messageWorkspaceRoot = getMessageWorkspaceRoot(
          message,
          visibleMessages,
          workspaceRoot,
        );

        return (
          <ConversationMessageRow
            showChangedFiles={showChangedFiles}
            key={getExecutionMessageRenderKey(message)}
            message={message}
            aiContextMessageLimit={normalizedAiContextMessageLimit}
            canContinueMessage={
              !isSessionRunning && message.id === latestRetryableAgentMessageId
            }
            canRetryMessage={
              !isSessionRunning && retryableAgentMessageIds.has(message.id)
            }
            editContent={editingMessageId === message.id ? editContent : ""}
            isEditing={editingMessageId === message.id}
            isActiveEditing={activeEditingId === message.id}
            isDimmedForEditing={
              hasActiveMessageEdit && activeEditingId !== message.id
            }
            isPromptEnhancing={
              editingPromptEnhancement?.messageId === message.id
            }
            isAiContextStart={cutoffMessageId === message.id}
            isNavigationHighlighted={
              highlightedNavigationMessageId === message.id
            }
            isNavigationTarget={activeNavigationMessageId === message.id}
            isOriginalPromptExpanded={expandedOriginalPromptIds.has(message.id)}
            isSpeakingMessage={voicePlayback.speakingMessageId === message.id}
            referenceTitle={
              message.reference && getMessageReferenceTitle
                ? getMessageReferenceTitle(message.reference)
                : null
            }
            onOpenReference={openMessageReference}
            voicePlaybackSupported={voicePlayback.supported}
            workspaceRoot={messageWorkspaceRoot}
            onRetryTask={onRetryTask}
            onRetryMessage={
              onRetryMessage ? retryConversationMessage : undefined
            }
            onEditMessage={
              (onEditMessage || onStartEditMessage) &&
              !isSessionRunning &&
              !activeEditingMessageId
                ? editingMessageId === message.id
                  ? submitEditedMessage
                  : !editingMessageId
                    ? startEditing
                    : undefined
                : undefined
            }
            onEditContentChange={setEditContent}
            onCancelEditing={cancelEditing}
            onCancelPromptEnhancement={onCancelPromptEnhancement}
            onContinueTask={onContinueTask}
            onSaveMessageAsContextPack={onSaveMessageAsContextPack}
            onOpenWorkspaceFile={openWorkspaceFile}
            onOpenLocalFile={onOpenLocalFile ? openLocalFile : undefined}
            resolveImageSource={getImageSourceResolver(messageWorkspaceRoot)}
            onMessageElementChange={registerMessageElement}
            onOpenAttachment={onOpenAttachment ? openAttachment : undefined}
            onSpeakMessage={voicePlayback.onSpeakMessage}
            onOpenInStudio={voicePlayback.onOpenInStudio}
            onSaveSpeech={voicePlayback.onSaveSpeech}
            onStopSpeaking={voicePlayback.onStopSpeaking}
            onOpenMessageContextMenu={openMessageContextMenu}
            onToggleOriginalPrompt={toggleOriginalPrompt}
            {...(!isSessionRunning &&
            !hasActiveMessageEdit &&
            message.id === latestRetryableAgentMessageId &&
            onPickSuggestion
              ? {
                  onPickSuggestion,
                  ...(onSendSuggestion ? { onSendSuggestion } : {}),
                }
              : {})}
          />
        );
      })}
      {promptEnhancementPreview ? (
        <MessageRow key={promptEnhancementPreview.id} role="user">
          <MessageBubble
            role="user"
            originalPromptToggle={
              promptEnhancementPreviewOriginalContent ? (
                <OriginalPromptToggle
                  expanded={promptEnhancementPreviewExpanded}
                  panelId={promptEnhancementPreviewPanelId}
                  onToggle={() =>
                    toggleOriginalPrompt(promptEnhancementPreview.id)
                  }
                />
              ) : null
            }
          >
            <MarkdownContent
              content={promptEnhancementPreview.content}
              workspaceRoot={workspaceRoot}
              onOpenWorkspaceFile={(path, line, external) =>
                onOpenWorkspaceFile(path, line, workspaceRoot, external)
              }
              onOpenLocalFile={onOpenLocalFile}
              resolveImageSource={getImageSourceResolver(workspaceRoot)}
              className="app-user-message-text"
            />
          </MessageBubble>

          {promptEnhancementPreviewOriginalContent &&
          promptEnhancementPreviewExpanded ? (
            <OriginalPromptPanel id={promptEnhancementPreviewPanelId}>
              <MarkdownContent
                content={promptEnhancementPreviewOriginalContent}
                workspaceRoot={workspaceRoot}
                onOpenWorkspaceFile={(path, line, external) =>
                  onOpenWorkspaceFile(path, line, workspaceRoot, external)
                }
                onOpenLocalFile={onOpenLocalFile}
                resolveImageSource={getImageSourceResolver(workspaceRoot)}
              />
            </OriginalPromptPanel>
          ) : null}

          {promptEnhancementPreview.contextAttachments.length > 0 ? (
            <MessageAttachmentsList
              attachments={promptEnhancementPreview.contextAttachments}
              onOpen={onOpenAttachment}
              align="end"
            />
          ) : null}
        </MessageRow>
      ) : null}
      {messageContextMenu ? (
        <MessageContextMenu
          key={`${messageContextMenu.message.id}:${messageContextMenu.left}:${messageContextMenu.top}`}
          target={messageContextMenu}
          onClose={closeMessageContextMenu}
          onSaveAsContextPack={onSaveMessageAsContextPack}
          onShare={onShareMessage}
        />
      ) : null}
      {poseScenePreview}
    </ConversationFrame>
  );
};
