import type { AiMessage } from "@pureportal/ai";

const FULL_SHARE = 0.8;
const KEPT_SHARE = 0.5;
const BYTES_PER_TOKEN = 3;
const TOKENS_PER_IMAGE = 2_000;
const REMOVED_TOOL_RESULT =
  "[Removed to save space. Call the tool again if you still need this result.]";

const estimateTokens = (message: AiMessage): number => {
  const { images, ...rest } =
    message.role === "assistant" ? { ...message, images: [] } : message;
  return (
    Buffer.byteLength(JSON.stringify(rest), "utf8") / BYTES_PER_TOKEN +
    (images?.length ?? 0) * TOKENS_PER_IMAGE
  );
};

const shortenMessage = (message: AiMessage): AiMessage => {
  if (message.role === "user") return message;
  if (message.role === "tool") {
    const { images: _removed, ...rest } = message;
    return { ...rest, content: REMOVED_TOOL_RESULT };
  }
  if (!message.replay) return message;
  return {
    ...message,
    replay: {
      ...message.replay,
      items: message.replay.items.map((item) => {
        const { reasoning_content: _removed, ...rest } = item as Record<
          string,
          unknown
        >;
        return rest;
      }),
    },
  };
};

const withoutReplay = (message: AiMessage): AiMessage => {
  if (message.role !== "assistant" || !message.replay) return message;
  const { replay: _removed, ...rest } = message;
  return rest;
};

/**
 * Removes the oldest tool results once a conversation fills most of the
 * context window. Set `replayNeedsWholeHistory` for providers that reject
 * replayed reasoning after an earlier message changed.
 */
export const limitChatHistory = (
  history: readonly AiMessage[],
  added: readonly AiMessage[],
  {
    usedTokens,
    contextTokens,
    replayNeedsWholeHistory,
  }: {
    usedTokens: number;
    contextTokens: number;
    replayNeedsWholeHistory: boolean;
  },
): AiMessage[] => {
  const total =
    usedTokens +
    added.reduce((sum, message) => sum + estimateTokens(message), 0);
  if (total <= contextTokens * FULL_SHARE) return [...history, ...added];
  let excess = total - contextTokens * KEPT_SHARE;
  const latest = history.length - 1;
  let changed = false;
  const shortened = history.map((message, index) => {
    if (excess <= 0 || index >= latest) return message;
    const replacement = shortenMessage(message);
    const saved = estimateTokens(message) - estimateTokens(replacement);
    if (saved <= 0) return message;
    excess -= saved;
    changed = true;
    return replacement;
  });
  return [
    ...(changed && replayNeedsWholeHistory
      ? shortened.map(withoutReplay)
      : shortened),
    ...added,
  ];
};
