import type { AgentModelStreamUsage } from "./types.ts";

const count = (
  usage: Record<string, unknown>,
  key: string,
): number | undefined => {
  const value = usage[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
};

export const normalizeAnthropicUsage = (
  usage: unknown,
): AgentModelStreamUsage | undefined => {
  if (typeof usage !== "object" || usage === null || Array.isArray(usage))
    return undefined;
  const fields = usage as Record<string, unknown>;
  const cacheCreationTokens = count(fields, "cache_creation_input_tokens");
  const cacheReadTokens = count(fields, "cache_read_input_tokens");
  const uncachedInputTokens = count(fields, "input_tokens");
  const outputTokens = count(fields, "output_tokens");
  const inputTokens =
    uncachedInputTokens === undefined &&
    cacheCreationTokens === undefined &&
    cacheReadTokens === undefined
      ? undefined
      : (uncachedInputTokens ?? 0) +
        (cacheCreationTokens ?? 0) +
        (cacheReadTokens ?? 0);
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(inputTokens !== undefined && outputTokens !== undefined
      ? { totalTokens: inputTokens + outputTokens }
      : {}),
    ...(cacheReadTokens !== undefined
      ? {
          cachedInputTokens: cacheReadTokens,
          cacheReadInputTokens: cacheReadTokens,
        }
      : {}),
    ...(cacheCreationTokens !== undefined
      ? { cacheWriteInputTokens: cacheCreationTokens }
      : {}),
    raw: usage,
  };
};
