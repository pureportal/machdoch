import type { AgentModelToolSpec } from "./types.ts";
import type { ConfiguredModelProvider } from "./provider-model-registry.ts";
import { getProviderCapabilityProfile } from "./model-capabilities.ts";
import { sha256, stableJson } from "./digests.ts";

export const resolveProviderPromptCacheKey = (
  provider: ConfiguredModelProvider,
  model: string,
  systemPrompt: string,
  tools: readonly AgentModelToolSpec[],
): string | undefined => {
  const capability = getProviderCapabilityProfile(provider)?.promptCaching;
  if (capability !== "automatic-keyed" && capability !== "explicit")
    return undefined;
  return `machdoch-${sha256(stableJson({ model, systemPrompt, tools })).slice(0, 48)}`;
};
