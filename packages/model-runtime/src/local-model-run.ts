import {
  run,
  type AiMessage,
  type AiRequest,
  type AiResult,
} from "@pureportal/ai";
import type { LocalModelConnection } from "./connections.ts";
import { retryLostAnswer } from "./retry-lost-answer.ts";

const REQUEST_TIMEOUT_MS = 60 * 60_000;

function withReasoning(messages: AiMessage[], reasoning: string): AiMessage[] {
  if (!reasoning) return messages;
  return messages.map((message) =>
    message.role === "assistant" && message.replay
      ? {
          ...message,
          replay: {
            ...message.replay,
            items: message.replay.items.map((item) => ({
              ...(item as Record<string, unknown>),
              reasoning_content: reasoning,
            })),
          },
        }
      : message,
  );
}

export function runLocalModel(
  connection: LocalModelConnection,
  request: AiRequest,
): Promise<AiResult> {
  return retryLostAnswer(request, 0, async () => {
    const endpoint = await connection.openEndpoint(request.signal);
    let reasoning = "";
    const result = await run({
      ...request,
      connection: { ...endpoint, allowPrivateNetwork: true },
      timeoutMs: REQUEST_TIMEOUT_MS,
      silenceMs: REQUEST_TIMEOUT_MS,
      onEvent: (event) => {
        if (event.type === "reasoning") reasoning += event.delta;
        request.onEvent?.(event);
      },
    });
    return { ...result, messages: withReasoning(result.messages, reasoning) };
  });
}
