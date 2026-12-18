import { describe, expect, it } from "vitest";
import type { AgentModelToolSpec } from "@machdoch/model-runtime/types";
import { resolveProviderPromptCacheKey } from "@machdoch/model-runtime/provider-prompt-cache";

const tools: AgentModelToolSpec[] = [
  {
    name: "read_file",
    description: "Read a file",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
];

describe("provider prompt cache key", () => {
  it("creates a stable bounded key from the reusable prefix", () => {
    const first = resolveProviderPromptCacheKey(
      "openai",
      "gpt-5.4",
      "Stable system instructions",
      tools,
    );
    const second = resolveProviderPromptCacheKey(
      "openai",
      "gpt-5.4",
      "Stable system instructions",
      structuredClone(tools),
    );
    const changed = resolveProviderPromptCacheKey(
      "openai",
      "gpt-5.4",
      "Changed system instructions",
      tools,
    );

    expect(first).toBe(second);
    expect(first).not.toBe(changed);
    expect(first?.length).toBeLessThanOrEqual(64);
    expect(
      resolveProviderPromptCacheKey(
        "anthropic",
        "claude-sonnet-4-6",
        "Stable system instructions",
        tools,
      ),
    ).toMatch(/^machdoch-/);
  });

  it("leaves providers with automatic or provider-managed caching untouched", () => {
    for (const provider of [
      "google",
      "codex-cli",
      "claude-cli",
      "copilot-cli",
    ] as const) {
      expect(
        resolveProviderPromptCacheKey(
          provider,
          "fixture-model",
          "Stable system instructions",
          tools,
        ),
      ).toBeUndefined();
    }
  });
});
