import { randomUUID } from "node:crypto";
import type {
  AgentControlEndpoint,
  AgentLiveCapability,
} from "@machdoch/fleet-protocol/task-thinking";
import type { GoalRequirement, SessionGoal } from "../../shared/goals.js";
import { isAgentCliProvider } from "../_helpers/agent-cli-providers.js";
import {
  startAgentTaskControlServer,
  type AgentTaskControlServer,
} from "../_helpers/agent-task-control-server.js";
import { requestRunCancellation } from "../_helpers/run-cancellation.js";
import { findUsageLimitReset } from "../_helpers/usage-limit-wait.js";
import { adaptFrozenInstructionSet } from "../instruction-system/resolver.js";
import type { FrozenInstructionSet } from "../instruction-system/types.js";
import { resolveReviewModelRuntimeConfig } from "../review-model.js";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import type {
  AgentLiveState,
  ConversationHistoryEntry,
  TaskExecutionControl,
  TaskExecutionOptions,
  TaskExecutionResult,
} from "../types.js";
import { evaluateGoal } from "./goal-evaluation.js";
import type { GoalTurnExecutor } from "./run-goal.js";

const MAX_ATTEMPTS = 2;
const MAX_STEERS = 20;
const MAX_STEER_CHARS = 4_000;

type GoalDecision = Extract<
  TaskExecutionControl,
  { kind: "goal-evaluation" }
>["decision"];

export type GoalCheckOutcome =
  | {
      kind: "verdict";
      decision: GoalDecision;
      summary: string;
      requirements: GoalRequirement[];
    }
  | {
      kind: "failed";
      reason: string;
      failure?: TaskExecutionResult["failure"];
    }
  | { kind: "steered"; message: string }
  | { kind: "stopped" };

export interface GoalCheckInput {
  goal: SessionGoal;
  history: ConversationHistoryEntry[];
  result: TaskExecutionResult;
  config: RuntimeConfig;
  options: TaskExecutionOptions & { signal: AbortSignal };
  execute: GoalTurnExecutor;
  timeoutMs: number;
  previousRequirements?: readonly GoalRequirement[] | undefined;
  guidance: readonly string[];
  live?: AgentLiveState | undefined;
  /** Receives the live state again when the user sends a message during the check. */
  onLive(live: AgentLiveState): void;
  onAttemptCost(costUsd: number): void;
  /** Resolves to false when the goal should not wait. */
  waitForUsageLimit(resetsAt: number): Promise<boolean>;
}

const adaptInstructions = async (
  instructions: FrozenInstructionSet | undefined,
  config: RuntimeConfig,
): Promise<FrozenInstructionSet | undefined> => {
  if (!instructions || config.provider === "unconfigured") return instructions;
  const surface = isAgentCliProvider(config.provider) ? "cli" : "api";
  return config.provider === instructions.providerId &&
    surface === instructions.surface &&
    config.model === instructions.model
    ? instructions
    : adaptFrozenInstructionSet(instructions, {
        workspaceRoot: config.workspaceRoot,
        providerId: config.provider,
        surface,
        model: config.model,
      });
};

/** Runs independent checks until one gives a verdict or the goal has to stop. */
export const checkGoal = async ({
  goal,
  history,
  result,
  config,
  options,
  execute,
  timeoutMs,
  previousRequirements,
  guidance,
  live,
  onLive,
  onAttemptCost,
  waitForUsageLimit,
}: GoalCheckInput): Promise<GoalCheckOutcome> => {
  const checkConfig = resolveReviewModelRuntimeConfig(config);
  const resolvedInstructions =
    checkConfig === config
      ? options.resolvedInstructions
      : await adaptInstructions(options.resolvedInstructions, checkConfig);
  const steered = new AbortController();
  const messages: string[] = [];
  let shownLive = live;
  const publish = async (
    capabilities: AgentLiveCapability[],
    agentControl?: AgentControlEndpoint | null,
  ): Promise<void> => {
    await options.onStateChange?.({
      task: result.task,
      mode: config.mode,
      state: "executing",
      message: "Checking goal.",
      executedTools: result.executedTools,
      outputSections: [],
      cancellable: true,
      goal,
      ...(shownLive ? { agentLive: { ...shownLive, capabilities } } : {}),
      ...(agentControl !== undefined ? { agentControl } : {}),
    });
  };
  const steer = (text: string): void => {
    messages.push(text);
    if (shownLive) {
      shownLive = {
        ...shownLive,
        steering: [
          ...(shownLive.steering ?? []),
          {
            id: randomUUID(),
            text: text.slice(0, MAX_STEER_CHARS),
            status: "delivered" as const,
          },
        ].slice(-MAX_STEERS),
      };
      onLive(shownLive);
    }
    steered.abort(new Error("The user sent a message."));
  };
  let control: AgentTaskControlServer | undefined;
  if (options.conversationContext?.agentFeatures?.liveControl && live) {
    control = await startAgentTaskControlServer({
      steer,
      interrupt: () => {
        requestRunCancellation(options.signal, "Execution cancelled by user.");
      },
    });
    await publish(["steer", "interrupt"], control.endpoint);
  }
  const checkOptions: TaskExecutionOptions = {
    ...options,
    signal: AbortSignal.any([options.signal, steered.signal]),
    ...(resolvedInstructions ? { resolvedInstructions } : {}),
  };
  let attempts = 0;
  let checkLive: AgentLiveState | undefined;
  let timedOutCheck: Pick<AgentLiveState, "plan"> | undefined;
  try {
    while (true) {
      attempts += 1;
      checkLive = undefined;
      const evaluation = await evaluateGoal(
        goal,
        history,
        result,
        checkConfig,
        checkOptions,
        execute,
        {
          timeoutMs,
          guidance,
          ...(previousRequirements ? { previousRequirements } : {}),
          ...(live ? { live } : {}),
          onLive: (latest) => {
            checkLive = latest;
          },
          timedOutCheck,
        },
      ).finally(() => onAttemptCost(checkLive?.usage?.costUsd ?? 0));
      if (options.signal.aborted) return { kind: "stopped" };
      if (!evaluation) {
        if (attempts < MAX_ATTEMPTS) {
          timedOutCheck = checkLive ?? {};
          continue;
        }
        return {
          kind: "failed",
          reason: `The check ran out of time ${attempts} times. Resume to try again, or raise Goal check minutes in Settings › Agent.`,
        };
      }
      const verdict = evaluation.control;
      if (
        verdict?.kind === "goal-evaluation" &&
        ["executed", "planned"].includes(evaluation.status)
      ) {
        return {
          kind: "verdict",
          decision: verdict.decision,
          summary: evaluation.response?.markdown.trim() || evaluation.summary,
          requirements: verdict.requirements,
        };
      }
      const reason = evaluation.reason ?? evaluation.summary;
      if (evaluation.failure?.retryable === false) {
        return { kind: "failed", reason, failure: evaluation.failure };
      }
      const resetsAt = findUsageLimitReset(checkLive);
      if (resetsAt !== undefined) {
        if (!(await waitForUsageLimit(resetsAt))) return { kind: "stopped" };
        attempts -= 1;
        continue;
      }
      if (attempts >= MAX_ATTEMPTS) return { kind: "failed", reason };
    }
  } catch (error) {
    if (options.signal.aborted || !steered.signal.aborted) throw error;
    return { kind: "steered", message: messages.join("\n\n") };
  } finally {
    if (control) {
      await publish([], null);
      await control.close();
    }
  }
};
