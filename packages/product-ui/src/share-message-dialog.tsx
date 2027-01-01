import type { ProductSession } from "@machdoch/fleet-protocol";
import type { SessionMessagePage } from "@machdoch/fleet-protocol/session-data";
import { useEffect, useMemo, useState } from "react";
import { MessageRow } from "./message-row";
import { ProductModal } from "./product-modal";
import type { ProductCommandHandler } from "./product-runtime";
import type { SessionDataSource } from "./session-data";

const messageLabelLength = 90;

export interface MessageShareRequest {
  sourceSessionId: string;
  messageId: string | null;
}

type SessionMessage = SessionMessagePage["messages"][number];

const isShareable = (message: SessionMessage): boolean =>
  message.content.trim().length > 0 &&
  (message.role === "user" || message.source?.kind !== "preview");

const messageLabel = (message: SessionMessage): string => {
  const text = message.content.replace(/\s+/gu, " ").trim();
  const excerpt =
    text.length > messageLabelLength
      ? `${text.slice(0, messageLabelLength - 1)}…`
      : text;
  return `${message.role === "user" ? "You" : "Agent"}: ${excerpt}`;
};

const defaultMessageId = (messages: SessionMessage[]): string | null =>
  messages.findLast((message) => message.role !== "user")?.id ??
  messages.at(-1)?.id ??
  null;

export function ShareMessageDialog({
  request,
  sessions,
  activeSessionId,
  dataSource,
  pending,
  onCommand,
  onClose,
}: {
  request: MessageShareRequest;
  sessions: ProductSession[];
  activeSessionId: string | undefined;
  dataSource: SessionDataSource;
  pending: boolean;
  onCommand: ProductCommandHandler;
  onClose: () => void;
}): React.ReactElement {
  const [messages, setMessages] = useState<SessionMessage[] | null>(null);
  const [messageId, setMessageId] = useState(request.messageId);
  const [targetSessionId, setTargetSessionId] = useState(
    activeSessionId !== request.sourceSessionId ? (activeSessionId ?? "") : "",
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    dataSource.messages(request.sourceSessionId).then(
      (loaded) => {
        if (!current) return;
        const shareable = loaded.filter(isShareable);
        setMessages(shareable);
        setMessageId(
          (selected) =>
            (shareable.some((message) => message.id === selected)
              ? selected
              : null) ?? defaultMessageId(shareable),
        );
      },
      (cause: unknown) => {
        if (current)
          setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [dataSource, request.sourceSessionId]);

  const targets = useMemo(
    () =>
      sessions
        .filter(
          (session) =>
            session.id !== request.sourceSessionId &&
            session.archivedAt === undefined &&
            session.specialKind !== "quick-voice",
        )
        .toSorted((left, right) => right.updatedAt - left.updatedAt),
    [request.sourceSessionId, sessions],
  );
  const selectedMessage = messages?.find((message) => message.id === messageId);
  const canSend =
    !pending &&
    !sending &&
    selectedMessage !== undefined &&
    targets.some((session) => session.id === targetSessionId);

  const send = async (): Promise<void> => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    const sent = await onCommand({
      kind: "share-message",
      sessionId: request.sourceSessionId,
      messageId: selectedMessage.id,
      targetSessionId,
    });
    setSending(false);
    if (sent) onClose();
    else setError("The message could not be sent. Try again.");
  };

  return (
    <ProductModal title="Send to chat" dismissible={!sending} onClose={onClose}>
      <form
        className="m-product-share-form"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label>
          Message
          <select
            value={messageId ?? ""}
            disabled={messages === null || sending}
            onChange={(event) => setMessageId(event.target.value)}
          >
            {messages?.toReversed().map((message) => (
              <option key={message.id} value={message.id}>
                {messageLabel(message)}
              </option>
            ))}
          </select>
        </label>
        <p className="m-product-share-preview">
          {selectedMessage?.content.trim()}
        </p>
        <label>
          Chat
          <select
            value={targetSessionId}
            disabled={sending}
            onChange={(event) => setTargetSessionId(event.target.value)}
          >
            <option value="" disabled>
              Choose a chat
            </option>
            {targets.map((session) => (
              <option key={session.id} value={session.id}>
                {session.title}
              </option>
            ))}
          </select>
        </label>
        <div className="m-product-card-actions">
          <button type="button" disabled={sending} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!canSend}>
            Send
          </button>
          <MessageRow fill lines={2}>
            {error}
          </MessageRow>
        </div>
      </form>
    </ProductModal>
  );
}
