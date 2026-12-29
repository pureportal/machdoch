import { useCallback, useMemo, useState } from "react";
import {
  getSessionTitle,
  type ChatSessionMessage,
  type ChatSessionMessageReference,
  type ChatSessionRecord,
} from "../../chat-session.model";
import {
  canReceiveSharedMessage,
  createSharedMessagePrompt,
  getDefaultSharedMessageId,
  getShareableMessages,
  type MessageShareDraft,
} from "./message-sharing";

export interface MessageShareRequest {
  sourceSessionId: string;
  messageId: string;
  targetSessionId: string;
}

interface MessageSharingOptions {
  sessions: readonly ChatSessionRecord[];
  activeSessionId: string;
  onActivateSession: (sessionId: string) => void;
  onSubmitMessage: (input: {
    sessionId: string;
    prompt: string;
    reference: ChatSessionMessageReference;
  }) => boolean;
}

export function useMessageSharing({
  sessions,
  activeSessionId,
  onActivateSession,
  onSubmitMessage,
}: MessageSharingOptions) {
  const [draft, setDraft] = useState<MessageShareDraft | null>(null);
  const [navigationRequest, setNavigationRequest] =
    useState<ChatSessionMessageReference | null>(null);
  const sortedSessions = useMemo(
    () => [...sessions].sort((left, right) => right.updatedAt - left.updatedAt),
    [sessions],
  );
  const findSession = (sessionId: string) =>
    sessions.find((session) => session.id === sessionId);

  const shareMessage = (message: ChatSessionMessage): void =>
    setDraft({
      sourceSessionId: activeSessionId,
      messageId: message.id,
      targetSessionId: null,
    });

  const shareSessionMessage = (sessionId: string): void => {
    const source = findSession(sessionId);
    const active = findSession(activeSessionId);
    if (!source) return;
    setDraft({
      sourceSessionId: source.id,
      messageId: getDefaultSharedMessageId(source),
      targetSessionId:
        active && active.id !== source.id && canReceiveSharedMessage(active)
          ? active.id
          : null,
    });
  };

  const sendMessage = (request: MessageShareRequest): boolean => {
    const source = findSession(request.sourceSessionId);
    const target = findSession(request.targetSessionId);
    const message = source
      ? getShareableMessages(source).find(
          (entry) => entry.id === request.messageId,
        )
      : undefined;
    if (
      !source ||
      !message ||
      !target ||
      target.id === source.id ||
      !canReceiveSharedMessage(target)
    )
      return false;
    return onSubmitMessage({
      sessionId: target.id,
      prompt: createSharedMessagePrompt(getSessionTitle(source), message),
      reference: { sessionId: source.id, messageId: message.id },
    });
  };

  const sendDraft = (current: MessageShareDraft): void => {
    if (
      current.messageId &&
      current.targetSessionId &&
      sendMessage({
        sourceSessionId: current.sourceSessionId,
        messageId: current.messageId,
        targetSessionId: current.targetSessionId,
      })
    )
      setDraft(null);
  };

  const getReferenceTitle = (
    reference: ChatSessionMessageReference,
  ): string | null => {
    const source = findSession(reference.sessionId);
    return source?.messages.some(
      (message) => message.id === reference.messageId,
    )
      ? getSessionTitle(source)
      : null;
  };

  const openReference = (reference: ChatSessionMessageReference): void => {
    onActivateSession(reference.sessionId);
    setNavigationRequest(reference);
  };

  const clearNavigationRequest = useCallback(
    () => setNavigationRequest(null),
    [],
  );

  return {
    shareMessage,
    shareSessionMessage,
    sendMessage,
    getReferenceTitle,
    openReference,
    navigationRequestMessageId:
      navigationRequest?.sessionId === activeSessionId
        ? navigationRequest.messageId
        : null,
    clearNavigationRequest,
    dialog: {
      draft,
      sessions: sortedSessions,
      onDraftChange: setDraft,
      onClose: () => setDraft(null),
      onSend: sendDraft,
    },
  };
}
