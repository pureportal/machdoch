import { setTimeout as delay } from "node:timers/promises";
import { AiError, type AiRequest, type AiResult } from "@pureportal/ai";

const MAX_ATTEMPTS = 3;

const isLostAnswer = (error: unknown): error is AiError =>
  error instanceof AiError &&
  (error.code === "unreachable" ||
    (error.uncertain &&
      (error.code === "invalid_output" || error.code === "provider_error")));

/**
 * Asks again when the connection or the answer broke off. No tool has run at
 * that point, so repeating the request is safe.
 */
export async function retryLostAnswer(
  request: Pick<AiRequest, "onEvent" | "signal">,
  delayMs: number,
  ask: () => Promise<AiResult>,
): Promise<AiResult> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isLostAnswer(error)) throw error;
      const waitMs = delayMs * attempt;
      request.onEvent?.({
        type: "retry",
        attempt,
        delayMs: waitMs,
        code: error.code,
      });
      await delay(waitMs, undefined, { signal: request.signal });
    }
  }
}
