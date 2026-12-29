import { Pencil, Play, RotateCcw } from "lucide-react";
import { memo, type JSX, type MouseEvent, type ReactNode } from "react";
import type { ProductMessage } from "@machdoch/fleet-protocol";
import type { TaskExecutionInsight } from "@machdoch/fleet-protocol/task-execution-insight";
import type { TaskThinkingTrace } from "@machdoch/fleet-protocol/task-thinking";
import {
  getOriginalPromptContent,
  PromptEnhancementIndicator,
  type FleetOperationTransport,
} from "@machdoch/product-ui";
import { MessageAttachmentsList } from "../composer/context-attachments";
import type { ChatSessionContextAttachment } from "../composer/model";
import { toContextAttachment } from "../composer/remote-attachments";
import { McpAppResults } from "../mcp-apps/results";
import { AgentLiveRunDetails } from "./agent-live-run-details";
import { FollowUpSuggestions } from "./follow-up-suggestions";
import { MarkdownContent } from "./markdown-content";
import { MessageRecoveryActions } from "./message-recovery-actions";
import {
  MessageActionBar,
  MessageActionButton,
  MessageBubble,
  MessageBubbleActions,
  MessageContainer,
  MessageMenuButton,
  MessageRow,
} from "./message-row";
import { MessageSpeechActions } from "./message-speech-actions";
import { OriginalPromptPanel, OriginalPromptToggle } from "./original-prompt";
import { RemoteExecutionInsight } from "./remote-execution-insight";
import { TaskThinkingPanel } from "./task-thinking-panel";
import { TaskTimeoutControls } from "./task-timeout-controls";

export interface RemoteMessageHandlers {
  retry: (message: ProductMessage) => void;
  continueTask: (message: ProductMessage) => void;
  speak: (message: ProductMessage) => void;
  stopSpeaking: () => void;
  startEditing: (message: ProductMessage) => void;
  toggleOriginalPrompt: (messageId: string) => void;
  cancelPromptEnhancement: (taskId: string) => void;
  resetTimeout: (
    message: ProductMessage,
    idleTimeoutMinutes?: number,
  ) => Promise<void>;
  sendMessage: (prompt: string) => Promise<void>;
  answerQuestion: (
    message: ProductMessage,
    answers: Record<string, string>,
  ) => Promise<void>;
  pickSuggestion: (prompt: string) => void;
  openContextMenu: (
    event: MouseEvent<HTMLDivElement>,
    message: ProductMessage,
  ) => void;
  openWorkspaceFile: (
    message: ProductMessage,
    relativePath: string,
    line?: number,
    external?: boolean,
  ) => void;
  openLocalFile: (path: string, line?: number, external?: boolean) => void;
  openAttachment: (attachment: ChatSessionContextAttachment) => void;
}

export interface RemoteConversationMessageProps {
  message: ProductMessage;
  sessionId: string;
  sessionWorkspace: string | undefined;
  thinking: TaskThinkingTrace | undefined;
  execution: TaskExecutionInsight | undefined;
  running: boolean;
  disabled: boolean;
  canRetry: boolean;
  canContinue: boolean;
  showSuggestions: boolean;
  showChangedFiles: boolean;
  current: boolean;
  highlighted: boolean;
  dimmed: boolean;
  originalPromptExpanded: boolean;
  editor: ReactNode;
  transport: FleetOperationTransport;
  handlers: RemoteMessageHandlers;
  onElementChange: (messageId: string, element: HTMLDivElement | null) => void;
}

export const RemoteConversationMessage = memo(
  function RemoteConversationMessage({
    message,
    sessionId,
    sessionWorkspace,
    thinking,
    execution,
    running,
    disabled,
    canRetry,
    canContinue,
    showSuggestions,
    showChangedFiles,
    current,
    highlighted,
    dimmed,
    originalPromptExpanded,
    editor,
    transport,
    handlers,
    onElementChange,
  }: RemoteConversationMessageProps): JSX.Element {
    const role = message.role === "user" ? "user" : "agent";
    const enhancingPrompt = message.presentation === "prompt-enhancement";
    const originalPrompt =
      role === "user"
        ? getOriginalPromptContent(message.content, message.originalPrompt)
        : null;
    const originalPromptPanelId = `original-prompt-${message.id}`;
    const crashed =
      message.source?.kind === "interrupted-task" &&
      message.source.status === "crashed";
    const canEdit = message.actions.canEdit === true && !running;
    const showSpeechActions =
      message.actions.canSpeak || message.actions.isSpeaking;
    const hasBubble = message.content.trim().length > 0 || enhancingPrompt;
    const retry = canRetry ? () => handlers.retry(message) : undefined;
    const continueTask = canContinue
      ? () => handlers.continueTask(message)
      : undefined;
    const renderMarkdown = (content: string, className?: string) => (
      <MarkdownContent
        content={content}
        className={className}
        workspaceRoot={message.workspace ?? null}
        onOpenWorkspaceFile={(path, line, external) =>
          handlers.openWorkspaceFile(message, path, line, external)
        }
        onOpenLocalFile={handlers.openLocalFile}
      />
    );

    return (
      <MessageContainer
        messageId={message.id}
        role={role}
        current={current}
        highlighted={highlighted}
        dimmed={dimmed}
        onElementChange={onElementChange}
      >
        <MessageRow role={role}>
          {thinking ? (
            <div className="app-thinking-wrapper w-full min-w-0 max-w-full pt-1 lg:max-w-4xl">
              <TaskThinkingPanel
                thinking={thinking}
                onResendSteer={(text) => {
                  void handlers.sendMessage(text);
                }}
                timeoutControls={
                  message.taskId && thinking.timeout?.idleTimeoutMs ? (
                    <TaskTimeoutControls
                      idleTimeoutMs={thinking.timeout.idleTimeoutMs}
                      bounds={{ min: 1, max: 1440 }}
                      onReset={(minutes) =>
                        handlers.resetTimeout(message, minutes)
                      }
                    />
                  ) : null
                }
              />
            </div>
          ) : null}

          {thinking?.agentLive ? (
            <AgentLiveRunDetails
              live={thinking.agentLive}
              running={running && thinking.status === "running"}
              onAnswer={(_questionId, answers) =>
                handlers.answerQuestion(message, answers)
              }
            />
          ) : null}

          {thinking || message.mcpAppIds?.length ? (
            <McpAppResults
              thinking={thinking}
              appIds={message.mcpAppIds}
              workspaceRoot={message.workspace ?? sessionWorkspace}
              invoke={(workspaceRoot, input) =>
                transport.invoke("run_mcp_app_command", {
                  workspaceRoot,
                  input,
                })
              }
            />
          ) : null}

          {hasBubble ? (
            <MessageBubble
              role={role}
              editing={Boolean(editor)}
              editTarget={Boolean(editor)}
              originalPromptToggle={
                originalPrompt && !editor ? (
                  <OriginalPromptToggle
                    expanded={originalPromptExpanded}
                    panelId={originalPromptPanelId}
                    onToggle={() => handlers.toggleOriginalPrompt(message.id)}
                  />
                ) : null
              }
              actions={
                role === "agent" && !enhancingPrompt ? (
                  <MessageBubbleActions touchOnly={!showSpeechActions}>
                    {showSpeechActions ? (
                      <MessageSpeechActions
                        playbackSupported
                        speaking={message.actions.isSpeaking}
                        disabled={disabled}
                        onSpeak={() => handlers.speak(message)}
                        onStopSpeaking={handlers.stopSpeaking}
                      />
                    ) : null}
                    <MessageMenuButton />
                  </MessageBubbleActions>
                ) : null
              }
              onContextMenu={
                editor
                  ? undefined
                  : (event) => handlers.openContextMenu(event, message)
              }
            >
              {editor ??
                (message.content
                  ? renderMarkdown(
                      message.content,
                      role === "user" ? "app-user-message-text" : undefined,
                    )
                  : null)}
              {enhancingPrompt ? (
                <PromptEnhancementIndicator
                  disabled={disabled}
                  {...(message.content ? { className: "mt-3" } : {})}
                  {...(message.taskId
                    ? {
                        onCancel: () =>
                          handlers.cancelPromptEnhancement(message.taskId!),
                      }
                    : {})}
                />
              ) : null}
            </MessageBubble>
          ) : null}

          {originalPrompt && originalPromptExpanded && !editor ? (
            <OriginalPromptPanel id={originalPromptPanelId}>
              {renderMarkdown(originalPrompt)}
            </OriginalPromptPanel>
          ) : null}

          {message.attachments.length > 0 ? (
            <MessageAttachmentsList
              attachments={message.attachments.map(toContextAttachment)}
              align={role === "user" ? "end" : "start"}
              onOpen={handlers.openAttachment}
            />
          ) : null}

          {role === "user" && hasBubble && !editor && !enhancingPrompt ? (
            <MessageActionBar touchOnly={!canEdit}>
              {canEdit ? (
                <MessageActionButton
                  icon={Pencil}
                  label="Edit"
                  disabled={disabled}
                  onClick={() => handlers.startEditing(message)}
                />
              ) : null}
              <MessageMenuButton />
            </MessageActionBar>
          ) : null}

          {execution ? (
            <RemoteExecutionInsight
              sessionId={sessionId}
              messageId={message.id}
              execution={execution}
              transport={transport}
              showChangedFiles={showChangedFiles}
              actionsDisabled={disabled}
              onRetryTask={retry}
              onContinueTask={continueTask}
              onOpenWorkspaceFile={(path) =>
                handlers.openWorkspaceFile(message, path)
              }
            />
          ) : null}

          {showSuggestions ? (
            <FollowUpSuggestions
              suggestions={thinking?.agentLive?.suggestions ?? []}
              disabled={disabled}
              onPick={handlers.pickSuggestion}
              onSend={(prompt) => {
                void handlers.sendMessage(prompt);
              }}
            />
          ) : null}

          {crashed && retry ? (
            <MessageRecoveryActions
              disabled={disabled}
              onRetry={retry}
              onContinue={continueTask}
            />
          ) : null}

          {!crashed && !execution && (retry ?? continueTask) ? (
            <MessageActionBar touchOnly={false}>
              {retry ? (
                <MessageActionButton
                  icon={RotateCcw}
                  label="Retry"
                  disabled={disabled}
                  onClick={retry}
                />
              ) : null}
              {continueTask ? (
                <MessageActionButton
                  icon={Play}
                  label="Continue"
                  disabled={disabled}
                  onClick={continueTask}
                />
              ) : null}
            </MessageActionBar>
          ) : null}
        </MessageRow>
      </MessageContainer>
    );
  },
);
