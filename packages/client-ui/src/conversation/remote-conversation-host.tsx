import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProductMessage } from "@machdoch/fleet-protocol";
import { taskTimeoutSchema } from "@machdoch/fleet-protocol/task-thinking";
import type { FleetMediaTransport } from "@machdoch/media-studio/fleet-transport.js";
import {
  type FleetOperationTransport,
  type RemoteConversationProps,
  useBrowserAppearance,
} from "@machdoch/product-ui";
import type { ChatSessionContextAttachment } from "../composer/model";
import { useRemoteFilePreview } from "../file-preview/use-remote-file-preview";
import { formatQuestionAnswers } from "./agent-live-run-details";
import type { ConversationAlertProps } from "./conversation-alert";
import { ConversationEmptyState } from "./conversation-empty-state";
import { ConversationFrame } from "./conversation-frame";
import { ConversationViewport } from "./conversation-viewport";
import {
  MessageContextMenu,
  type MessageContextMenuTarget,
} from "./message-context-menu";
import {
  RemoteConversationMessage,
  type RemoteMessageHandlers,
} from "./remote-conversation-message";
import { RemoteDirectoryPreview } from "./remote-directory-preview";
import { RemoteMessageEditor } from "./remote-message-editor";
import { useMessageNavigation } from "./use-message-navigation";
import { useNewestMessageScroll } from "./use-newest-message-scroll";
import {
  isRetryableRemoteMessage,
  useRemoteConversationCommands,
} from "./use-remote-conversation-commands";
import { useRemoteConversationHistory } from "./use-remote-conversation-history";
import { useStableHandlers } from "./use-stable-handlers";
import { normalizeLocalPath } from "./workspace-markdown-links";

const NO_EXPANDED_PROMPTS: ReadonlySet<string> = new Set();

export function RemoteConversationHost({
  session,
  messages: snapshotMessages,
  pending,
  onCommand,
  workspaceTransport,
  mediaTransport,
  historyAvailable,
  onShareMessage,
}: RemoteConversationProps & {
  workspaceTransport: FleetOperationTransport;
  mediaTransport: FleetMediaTransport;
}): React.ReactElement {
  const appearance = useBrowserAppearance();
  const running = session.status === "running";
  const history = useRemoteConversationHistory({
    sessionId: session.id,
    messages: snapshotMessages,
    running,
    enabled: historyAvailable,
    transport: workspaceTransport,
  });
  const messages = history.messages;
  const navigation = useMessageNavigation({
    messages,
    renderedMessageCount: messages.length,
  });
  const scroll = useNewestMessageScroll({
    resetKey: session.id,
    contentKey: messages,
  });
  const preview = useRemoteFilePreview({
    sessionId: session.id,
    workspace: session.workspace,
    workspaceTransport,
    mediaTransport,
  });
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [expandedPromptIds, setExpandedPromptIds] =
    useState(NO_EXPANDED_PROMPTS);
  const [menu, setMenu] =
    useState<MessageContextMenuTarget<ProductMessage> | null>(null);
  const [folder, setFolder] = useState<Extract<
    ChatSessionContextAttachment,
    { source: "path" }
  > | null>(null);
  const editorSubmit = useRef<(() => void) | null>(null);
  const registerEditor = useCallback((submit: (() => void) | null) => {
    editorSubmit.current = submit;
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);

  const openLocalFile = (
    path: string,
    line?: number,
    external?: boolean,
  ): void =>
    preview.open(
      {
        source: "path",
        id: path,
        path,
        name: path.split(/[\\/]/u).pop() ?? path,
        kind: "file",
      },
      line,
      external,
    );
  const sendMessage = async (prompt: string): Promise<void> => {
    const sent = await onCommand({
      kind: "submit-message",
      sessionId: session.id,
      prompt,
      promptEnhancementMode: "off",
      interviewEnabled: false,
    });
    if (!sent) throw new Error("The message could not be sent. Try again.");
  };
  const startEditing = (message: ProductMessage): void => {
    setEditingMessageId(message.id);
  };
  const cancelEditing = (): void => {
    setEditingMessageId(null);
    setEditContent("");
  };
  const handlers = useStableHandlers<RemoteMessageHandlers>({
    retry: (message) => {
      if (message.actions.canReplay)
        void onCommand({
          kind: "replay-message",
          sessionId: session.id,
          messageId: message.id,
        });
      else if (message.taskId)
        void onCommand({ kind: "retry", taskId: message.taskId });
    },
    continueTask: (message) => {
      if (message.taskId)
        void onCommand({ kind: "continue", taskId: message.taskId });
    },
    speak: (message) => {
      void onCommand({
        kind: "speak-message",
        sessionId: session.id,
        messageId: message.id,
      });
    },
    stopSpeaking: () => {
      void onCommand({ kind: "stop-speaking" });
    },
    startEditing,
    toggleOriginalPrompt: (messageId) =>
      setExpandedPromptIds((current) => {
        const next = new Set(current);
        if (!next.delete(messageId)) next.add(messageId);
        return next;
      }),
    cancelPromptEnhancement: (taskId) => {
      void onCommand({ kind: "cancel-prompt-enhancement", taskId });
    },
    resetTimeout: async (message, idleTimeoutMinutes) => {
      const timeout = taskTimeoutSchema.parse(
        await workspaceTransport.invoke("reset_desktop_task_timeout", {
          taskId: message.taskId,
          ...(idleTimeoutMinutes === undefined ? {} : { idleTimeoutMinutes }),
        }),
      );
      history.updateTimeout(message.id, timeout);
    },
    sendMessage,
    answerQuestion: async (message, answers) => {
      const question = history.thinking.get(message.id)?.agentLive?.question;
      if (question) await sendMessage(formatQuestionAnswers(question, answers));
    },
    pickSuggestion: (prompt) => {
      void onCommand({ kind: "update-draft", sessionId: session.id, prompt });
    },
    openContextMenu: (event, message) => {
      if (!message.content && !message.actions.canSaveAsContextPack) return;
      event.preventDefault();
      event.stopPropagation();
      setMenu({
        message: { ...message, content: message.rawContent ?? message.content },
        content: message.content,
        bubble: event.currentTarget,
        canSaveAsContextPack: message.actions.canSaveAsContextPack,
        left: event.clientX,
        top: event.clientY,
      });
    },
    openWorkspaceFile: (message, relativePath, line, external) => {
      if (!message.workspace) return;
      const root = normalizeLocalPath(message.workspace).replace(/\/+$/u, "");
      openLocalFile(`${root}/${relativePath}`, line, external);
    },
    openLocalFile,
    openAttachment: (attachment) => {
      if (attachment.source === "path" && attachment.kind === "directory")
        setFolder(attachment);
      else preview.open(attachment);
    },
  });

  useEffect(() => {
    setMenu(null);
    setFolder(null);
    setExpandedPromptIds(NO_EXPANDED_PROMPTS);
    cancelEditing();
  }, [session.id, session.workspace]);
  useEffect(() => {
    if (menu && !messages.some(({ id }) => id === menu.message.id))
      setMenu(null);
  }, [menu, messages]);
  useEffect(() => {
    if (editingMessageId && !messages.some(({ id }) => id === editingMessageId))
      cancelEditing();
  }, [messages, editingMessageId]);

  useRemoteConversationCommands({
    visibleMessages: messages,
    navigationState: navigation.state,
    selectedNavigationMessageId: navigation.selectedMessageId,
    isSessionRunning: pending || !history.ready || history.loading || running,
    activeEditingMessageId: null,
    editingMessageId,
    editContent,
    onRetryTask: handlers.retry,
    onRetryMessage: handlers.retry,
    onStartEditMessage: startEditing,
    onContinueTask: handlers.continueTask,
    onSaveMessageAsContextPack: (message) => {
      void onCommand({
        kind: "save-message-context-pack",
        sessionId: session.id,
        messageId: message.id,
      });
    },
    onOpenAttachment: handlers.openAttachment,
    workspaceRoot: session.workspace,
    voicePlayback: {
      supported: messages.some((message) => message.actions.canSpeak),
      speakingMessageId:
        messages.find((message) => message.actions.isSpeaking)?.id ?? null,
      onSpeakMessage: handlers.speak,
      onStopSpeaking: handlers.stopSpeaking,
    },
    navigateToMessage: navigation.navigateToMessage,
    startEditing,
    submitEditedMessage: () => editorSubmit.current?.(),
    cancelEditing,
    toggleOriginalPrompt: handlers.toggleOriginalPrompt,
    hasEarlierMessages: history.hasEarlier,
    loadEarlierMessages: () => {
      void history.loadEarlier();
    },
  });

  const { latestRunMessageId, latestRetryableMessageId } = useMemo(
    () => ({
      latestRunMessageId: messages.findLast(({ id }) =>
        history.thinking.has(id),
      )?.id,
      latestRetryableMessageId: messages.findLast(isRetryableRemoteMessage)?.id,
    }),
    [messages, history.thinking],
  );
  const canRestartTasks = history.ready && !running;
  const alerts: ConversationAlertProps[] = [
    ...(history.error
      ? [
          {
            message: history.error,
            action: { label: "Reload", onSelect: () => void history.reload() },
          },
        ]
      : []),
    ...(preview.error
      ? [{ message: preview.error, onDismiss: preview.dismissError }]
      : []),
  ];

  return (
    <>
      <ConversationViewport
        showScrollToTopButton={scroll.showScrollToTopButton}
        onScrollToTop={scroll.scrollToTop}
        showScrollToNewestButton={scroll.showScrollToNewestButton}
        onScrollToNewest={scroll.scrollToNewest}
      >
        {messages.length === 0 && history.ready && alerts.length === 0 ? (
          <ConversationEmptyState />
        ) : (
          <ConversationFrame
            alerts={alerts}
            navigationState={navigation.state}
            onNavigate={navigation.navigateToMessage}
            earlierMessages={
              history.hasEarlier
                ? {
                    disabled: history.loading,
                    onLoad: () => void history.loadEarlier(),
                  }
                : undefined
            }
            leadingMessageId={messages[0]?.id}
            bottomRef={scroll.bottomRef}
          >
            {messages.map((message) => {
              const editing = message.id === editingMessageId;
              return (
                <RemoteConversationMessage
                  key={message.id}
                  message={message}
                  sessionId={session.id}
                  sessionWorkspace={session.workspace}
                  thinking={history.thinking.get(message.id)}
                  execution={history.executions.get(message.id)}
                  running={running}
                  disabled={pending}
                  canRetry={
                    canRestartTasks && isRetryableRemoteMessage(message)
                  }
                  canContinue={
                    canRestartTasks &&
                    message.id === latestRetryableMessageId &&
                    message.actions.canContinue &&
                    message.taskId !== undefined
                  }
                  showSuggestions={
                    !running &&
                    editingMessageId === null &&
                    message.id === latestRunMessageId
                  }
                  showChangedFiles={appearance.settings.showChangedFiles}
                  current={message.id === navigation.state.currentMessage?.id}
                  highlighted={message.id === navigation.highlightedMessageId}
                  dimmed={editingMessageId !== null && !editing}
                  originalPromptExpanded={expandedPromptIds.has(message.id)}
                  editor={
                    editing ? (
                      <RemoteMessageEditor
                        message={message}
                        sessionId={session.id}
                        pending={pending}
                        onCommand={onCommand}
                        onClose={cancelEditing}
                        onValueChange={setEditContent}
                        registerSubmit={registerEditor}
                      />
                    ) : null
                  }
                  transport={workspaceTransport}
                  handlers={handlers}
                  onElementChange={navigation.registerMessageElement}
                />
              );
            })}
          </ConversationFrame>
        )}
      </ConversationViewport>
      {menu ? (
        <MessageContextMenu
          key={`${menu.message.id}:${menu.left}:${menu.top}`}
          target={menu}
          onClose={closeMenu}
          onShare={onShareMessage ? ({ id }) => onShareMessage(id) : undefined}
          onSaveAsContextPack={async (message) => {
            if (
              !(await onCommand({
                kind: "save-message-context-pack",
                sessionId: session.id,
                messageId: message.id,
              }))
            )
              throw new Error(
                "The context pack could not be saved. Try again.",
              );
          }}
        />
      ) : null}
      {folder ? (
        <RemoteDirectoryPreview
          key={`${session.id}:${folder.path}`}
          folder={folder}
          transport={workspaceTransport}
          onOpenFile={preview.open}
          onClose={() => setFolder(null)}
        />
      ) : null}
      {preview.dialog}
    </>
  );
}
