import type { RuntimeConfig } from "../runtime-contract.generated.js";
import type {
  AgentLiveState,
  TaskExecutionOptions,
  TaskExecutionProgress,
  TaskExecutionResult,
} from "../types.js";
import { resolveGoalLimits } from "./agent-runtime-types.js";
import { combineAgentLive } from "./combine-agent-live.js";
import { isTerminalTaskExecutionState } from "./execution-progress.js";
import {
  describeUsageLimitWait,
  findUsageLimitReset,
  MAX_USAGE_LIMIT_WAITS,
  waitForUsageLimitReset,
} from "./usage-limit-wait.js";

/** Runs a task, and when a plan limit stops it, continues it after the reset. */
export const executeThroughUsageLimits = async (
  task: string,
  config: RuntimeConfig,
  options: TaskExecutionOptions,
  execute: (
    task: string,
    config: RuntimeConfig,
    options: TaskExecutionOptions,
  ) => Promise<TaskExecutionResult>,
): Promise<TaskExecutionResult> => {
  const { usageWaitMs } = resolveGoalLimits(config);
  const deadline = options.maxDurationMs
    ? Date.now() + options.maxDurationMs
    : Number.POSITIVE_INFINITY;
  let earlierLive: AgentLiveState | undefined;
  let live: AgentLiveState | undefined;
  for (let waits = 0; ; waits += 1) {
    let turnLive: AgentLiveState | undefined;
    let ending: TaskExecutionProgress | undefined;
    const result = await execute(
      waits === 0
        ? task
        : `A plan limit stopped this task, and it has reset now. Check what is already done and continue where you stopped. The task:\n\n${task}`,
      config,
      {
        ...options,
        ...(waits > 0
          ? {
              conversationContext: {
                history: [],
                ...options.conversationContext,
                continueProviderSession: true,
              },
            }
          : {}),
        onStateChange: async (progress) => {
          if (progress.agentLive) {
            turnLive = progress.agentLive;
            live = combineAgentLive(earlierLive, progress.agentLive);
          }
          const shown: TaskExecutionProgress = {
            ...progress,
            task,
            ...(progress.agentLive && live ? { agentLive: live } : {}),
          };
          if (isTerminalTaskExecutionState(progress.state)) ending = shown;
          else await options.onStateChange?.(shown);
        },
      },
    );
    const resetsAt =
      result.status === "failed" && result.failure?.retryable !== false
        ? findUsageLimitReset(turnLive)
        : undefined;
    if (
      resetsAt === undefined ||
      waits >= MAX_USAGE_LIMIT_WAITS ||
      resetsAt - Date.now() > usageWaitMs ||
      resetsAt >= deadline
    ) {
      if (ending) await options.onStateChange?.(ending);
      return { ...result, task };
    }
    earlierLive = live;
    const waiting: TaskExecutionProgress = {
      task,
      mode: config.mode,
      state: "executing",
      message: describeUsageLimitWait(resetsAt),
      executedTools: result.executedTools,
      outputSections: [],
      cancellable: true,
    };
    await options.onStateChange?.({
      ...waiting,
      ...(live ? { agentLive: { ...live, capabilities: [] } } : {}),
      agentControl: null,
    });
    // Hosts only show the message of updates that carry no live state.
    await options.onStateChange?.(waiting);
    await waitForUsageLimitReset(
      resetsAt,
      options.signal,
      options.onStreamActivity,
    );
  }
};
