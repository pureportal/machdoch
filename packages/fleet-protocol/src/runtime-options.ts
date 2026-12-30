import { z } from "zod";

export const modelProviderSchema = z.enum([
  "openai",
  "anthropic",
  "google",
  "langdock",
  "codex-cli",
  "claude-cli",
  "copilot-cli",
  "local",
]);
export const runModeSchema = z.enum(["ask", "machdoch"]);
export const reasoningModeSchema = z.enum([
  "default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "aeon",
]);
export const promptEnhancementModeSchema = z.enum(["off", "simple", "web-search"]);

export const MAX_GOAL_OBJECTIVE_CHARS = 8_000;

/** Only Claude Code tells what a run cost, so only its goals can have a cost limit. */
export const reportsGoalCost = (provider: string): boolean =>
  provider === "claude-cli";

export type RuntimeProvider = z.infer<typeof modelProviderSchema>;
export type RunMode = z.infer<typeof runModeSchema>;
export type ReasoningMode = z.infer<typeof reasoningModeSchema>;
export type PromptEnhancementMode = z.infer<typeof promptEnhancementModeSchema>;
