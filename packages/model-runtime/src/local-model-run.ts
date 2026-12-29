import {
  AiError,
  run,
  type AiMessage,
  type AiRequest,
  type AiResult,
} from "@pureportal/ai";
import type { LocalModelConnection } from "./connections.ts";

const REQUEST_TIMEOUT_MS = 60 * 60_000;
const MAX_ATTEMPTS = 3;

const isLostServer = (error: unknown): error is AiError =>
  error instanceof AiError &&
  (error.code === "unreachable" ||
    (error.code === "invalid_output" && error.uncertain));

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

export async function runLocalModel(
  connection: LocalModelConnection,
  request: AiRequest,
): Promise<AiResult> {
  for (let attempt = 1; ; attempt++) {
    const endpoint = await connection.openEndpoint(request.signal);
    let reasoning = "";
    try {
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
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isLostServer(error)) throw error;
      request.onEvent?.({
        type: "retry",
        attempt,
        delayMs: 0,
        code: error.code,
      });
    }
  }
}
