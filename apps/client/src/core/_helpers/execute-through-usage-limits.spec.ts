import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRuntimeConfig } from "../config.js";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import type {
  AgentLiveState,
  TaskExecutionOptions,
  TaskExecutionProgress,
  TaskExecutionResult,
} from "../types.js";
import { executeThroughUsageLimits } from "./execute-through-usage-limits.js";

const HOUR = 60 * 60_000;

let directory: string;
let config: RuntimeConfig;

const result = (
  overrides: Partial<TaskExecutionResult> = {},
): TaskExecutionResult => ({
  task: "Fix auth",
  mode: "machdoch",
  status: "executed",
  summary: "Done.",
  executedTools: [],
  outputSections: [],
  ...overrides,
});

const limited = (resetsAt: number): AgentLiveState => ({
  provider: "claude-cli",
  transport: "stream-json",
  capabilities: ["steer"],
  limits: [
    {
      id: "five_hour",
      label: "5 hours",
      usedPercent: 100,
      limited: true,
      resetsAt,
    },
  ],
});

const failWithLimit = async (
  options: TaskExecutionOptions,
  resetsAt: number,
): Promise<TaskExecutionResult> => {
  const progress = {
    task: "Fix auth",
    mode: "machdoch" as const,
    message: "",
    executedTools: [],
    outputSections: [],
  };
  await options.onStateChange?.({
    ...progress,
    state: "executing",
    cancellable: true,
    agentLive: limited(resetsAt),
  });
  await options.onStateChange?.({
    ...progress,
    state: "blocked",
    message: "Limit reached.",
    cancellable: false,
  });
  return result({ status: "failed", summary: "Limit reached." });
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "machdoch-usage-limit-test-"));
  vi.stubEnv("MACHDOCH_USER_CONFIG_DIR", directory);
  config = { ...(await loadRuntimeConfig(directory)), provider: "claude-cli" };
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

describe("plan limits", () => {
  it("waits for the reset and continues the task in the same conversation", async () => {
    const resetsAt = Date.now() + HOUR;
    const updates: TaskExecutionProgress[] = [];
    const runs: Array<{ task: string; options: TaskExecutionOptions }> = [];
    const pending = executeThroughUsageLimits(
      "Fix auth",
      config,
      {
        conversationContext: { sessionId: "chat", history: [] },
        onStateChange: (progress) => {
          updates.push(progress);
        },
      },
      async (task, _config, options) => {
        runs.push({ task, options });
        return runs.length === 1 ? failWithLimit(options, resetsAt) : result();
      },
    );
    await vi.advanceTimersByTimeAsync(HOUR - 1_000);
    expect(runs).toHaveLength(1);
    const notice = updates.find((update) =>
      update.message.startsWith("Plan limit reached. Continuing at"),
    );
    expect(notice).toBeDefined();
    expect(
      updates.some(
        (update) =>
          update.message === notice!.message &&
          !update.agentLive &&
          update.agentControl === undefined,
      ),
    ).toBe(true);
    expect(updates.some((update) => update.state === "blocked")).toBe(false);

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await expect(pending).resolves.toMatchObject({
      status: "executed",
      task: "Fix auth",
    });
    expect(runs[1]!.task).toContain("Fix auth");
    expect(runs[1]!.options.conversationContext).toMatchObject({
      sessionId: "chat",
      continueProviderSession: true,
    });
  });

  it("ends the task when the reset is further away than the configured wait", async () => {
    config.agentLimits = {
      executorTurns: null,
      autopilotExecutorIterations: null,
      usageLimitWaitMinutes: 30,
    };
    const updates: TaskExecutionProgress[] = [];
    await expect(
      executeThroughUsageLimits(
        "Fix auth",
        config,
        {
          onStateChange: (progress) => {
            updates.push(progress);
          },
        },
        (_task, _config, options) => failWithLimit(options, Date.now() + HOUR),
      ),
    ).resolves.toMatchObject({ status: "failed" });
    expect(updates.at(-1)?.state).toBe("blocked");
  });

  it("stops waiting when the user cancels", async () => {
    const controller = new AbortController();
    const execute = vi.fn(
      async (
        _task: string,
        _config: RuntimeConfig,
        options: TaskExecutionOptions,
      ) =>
        options.signal?.aborted
          ? result({ status: "cancelled", summary: "Cancelled." })
          : failWithLimit(options, Date.now() + HOUR),
    );
    const pending = executeThroughUsageLimits(
      "Fix auth",
      config,
      { signal: controller.signal },
      execute,
    );
    await vi.advanceTimersByTimeAsync(60_000);
    controller.abort();
    await expect(pending).resolves.toMatchObject({ status: "cancelled" });
  });
});
