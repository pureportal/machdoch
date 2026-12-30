import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentControlEndpoint } from "@machdoch/fleet-protocol/task-thinking";
import { loadRuntimeConfig } from "../config.js";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import type { SessionGoal } from "../../shared/goals.js";
import type {
  AgentLiveState,
  TaskExecutionOptions,
  TaskExecutionResult,
} from "../types.js";
import { checkGoal, type GoalCheckInput } from "./goal-check.js";
import type { GoalTurnExecutor } from "./run-goal.js";

vi.mock("../_helpers/task-file-change-capture.js", () => ({
  startTaskFileChangeCapture: vi.fn(async () => undefined),
}));

const goal: SessionGoal = {
  id: "goal",
  objective: "All auth tests pass",
  mode: "machdoch",
  status: "active",
  turns: 1,
  tokensUsed: 0,
  elapsedMs: 0,
  reason: "",
  createdAt: 1,
  updatedAt: 1,
};

const work: TaskExecutionResult = {
  task: "goal work",
  mode: "machdoch",
  status: "executed",
  summary: "Worked.",
  executedTools: ["shell"],
  outputSections: [],
};

const verdict: TaskExecutionResult = {
  ...work,
  summary: "Everything passes.",
  control: {
    kind: "goal-evaluation",
    decision: "complete",
    requirements: [
      { text: "Auth tests pass", status: "verified", evidence: "ran them" },
    ],
  },
};

const live = (overrides: Partial<AgentLiveState> = {}): AgentLiveState => ({
  provider: "claude-cli",
  transport: "stream-json",
  capabilities: [],
  ...overrides,
});

let directory: string;
let config: RuntimeConfig;

const untilAborted = (options: TaskExecutionOptions): Promise<never> =>
  new Promise((_resolve, reject) =>
    options.signal!.addEventListener("abort", () =>
      reject(options.signal!.reason as Error),
    ),
  );

const check = (
  execute: GoalTurnExecutor,
  input: Partial<GoalCheckInput> = {},
) =>
  checkGoal({
    goal,
    history: [],
    result: work,
    config,
    options: { signal: new AbortController().signal },
    execute,
    timeoutMs: 60_000,
    guidance: [],
    onLive: () => undefined,
    onAttemptCost: () => undefined,
    waitForUsageLimit: async () => true,
    ...input,
  });

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "machdoch-goal-check-test-"));
  vi.stubEnv("MACHDOCH_USER_CONFIG_DIR", directory);
  config = { ...(await loadRuntimeConfig(directory)), provider: "claude-cli" };
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

describe("goal check", () => {
  it("tries once more with the earlier plan after running out of time", async () => {
    const prompts: string[] = [];
    const costs: number[] = [];
    const outcome = await check(
      async (task, _config, options) => {
        prompts.push(task);
        if (prompts.length > 1) return verdict;
        await options.onStateChange?.({
          task,
          mode: "machdoch",
          state: "executing",
          message: "",
          executedTools: [],
          outputSections: [],
          cancellable: true,
          agentLive: live({
            plan: [{ text: "Run the full suite", status: "in_progress" }],
            usage: { costUsd: 0.4 },
          }),
        });
        return untilAborted(options);
      },
      { timeoutMs: 300, onAttemptCost: (cost) => costs.push(cost) },
    );
    expect(outcome).toMatchObject({ kind: "verdict", decision: "complete" });
    expect(prompts[0]).not.toContain("ran out of time");
    expect(prompts[1]).toContain("The previous check ran out of time");
    expect(prompts[1]).toContain("Run the full suite");
    expect(costs).toEqual([0.4, 0]);
  });

  it("gives up after running out of time twice", async () => {
    const execute = vi.fn<GoalTurnExecutor>((_task, _config, options) =>
      untilAborted(options),
    );
    await expect(check(execute, { timeoutMs: 100 })).resolves.toMatchObject({
      kind: "failed",
      reason: expect.stringContaining("ran out of time 2 times"),
    });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("asks for the verdict before the time is up", async () => {
    const startedAt = Date.now();
    let reminders: TaskExecutionOptions["reminders"];
    await check(
      async (_task, _config, options) => {
        reminders = options.reminders;
        return verdict;
      },
      { timeoutMs: 60 * 60_000 },
    );
    expect(reminders).toHaveLength(2);
    const [notice, final] = reminders!;
    expect(notice!.urgent).toBeFalsy();
    expect(final!.urgent).toBe(true);
    expect(notice!.at).toBeLessThan(final!.at);
    expect(final!.at).toBeLessThan(startedAt + 60 * 60_000);
  });

  it("uses the review model and its effort", async () => {
    config.reviewModel = {
      mode: "dedicated",
      provider: "claude-cli",
      model: "claude-haiku-5-5",
      reasoning: "low",
    };
    await check(async (_task, used) => {
      expect(used).toMatchObject({
        model: "claude-haiku-5-5",
        reasoning: "low",
      });
      return verdict;
    });
  });

  it("stops the check when the user sends a message", async () => {
    const endpoints: Array<AgentControlEndpoint | null> = [];
    const shown: AgentLiveState[] = [];
    const outcome = await check(
      async (_task, _config, options) => {
        const endpoint = endpoints.at(-1)!;
        const response = await fetch(`${endpoint.url}/v1/steer`, {
          method: "POST",
          headers: { Authorization: `Bearer ${endpoint.token}` },
          body: JSON.stringify({ text: "Also cover sign-out." }),
        });
        expect(response.status).toBe(200);
        return untilAborted(options);
      },
      {
        live: live(),
        onLive: (state) => shown.push(state),
        options: {
          signal: new AbortController().signal,
          conversationContext: {
            history: [],
            agentFeatures: { liveControl: true },
          },
          onStateChange: (progress) => {
            if (progress.agentControl !== undefined)
              endpoints.push(progress.agentControl);
          },
        },
      },
    );
    expect(outcome).toEqual({
      kind: "steered",
      message: "Also cover sign-out.",
    });
    expect(shown.at(-1)?.steering).toMatchObject([
      { text: "Also cover sign-out.", status: "delivered" },
    ]);
    expect(endpoints.at(-1)).toBeNull();
  });

  it("repeats the check after a plan limit", async () => {
    const resetsAt = Date.now() + 60_000;
    const waitForUsageLimit = vi.fn(async () => true);
    let runs = 0;
    const execute: GoalTurnExecutor = async (task, _config, options) => {
      runs += 1;
      if (runs > 2) return verdict;
      await options.onStateChange?.({
        task,
        mode: "machdoch",
        state: "executing",
        message: "",
        executedTools: [],
        outputSections: [],
        cancellable: true,
        agentLive: live({
          limits: [
            {
              id: "five_hour",
              label: "5 hours",
              usedPercent: 100,
              limited: true,
              resetsAt,
            },
          ],
        }),
      });
      return { ...work, status: "failed", summary: "Limit reached." };
    };
    await expect(check(execute, { waitForUsageLimit })).resolves.toMatchObject({
      kind: "verdict",
    });
    expect(waitForUsageLimit.mock.calls).toEqual([[resetsAt], [resetsAt]]);
  });

  it("does not repeat a check that cannot succeed", async () => {
    const execute = vi.fn<GoalTurnExecutor>(async () => ({
      ...work,
      status: "failed",
      summary: "Sign in again.",
      failure: {
        kind: "authentication",
        message: "Sign in again.",
        retryable: false,
      },
    }));
    await expect(check(execute)).resolves.toMatchObject({
      kind: "failed",
      reason: "Sign in again.",
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("redacts secrets from the work it hands to the checker", async () => {
    let prompt = "";
    await check(
      async (task) => {
        prompt = task;
        return verdict;
      },
      {
        result: {
          ...work,
          outputSections: [
            {
              title: "Shell",
              lines: ["export API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwx"],
            },
          ],
        },
      },
    );
    expect(prompt).not.toContain("abcdefghijklmnopqrstuvwx");
  });
});
