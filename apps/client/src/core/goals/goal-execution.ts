import { randomUUID } from "node:crypto";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import type { TaskExecutionOptions, TaskExecutionResult } from "../types.js";
import { reportsGoalCost } from "@machdoch/fleet-protocol/runtime-options";
import { getAvailableGoalModes } from "../../shared/goals.js";
import { parseGoalCommand, withGoalLimits } from "./goal-command.js";
import {
  clearGoalRecord,
  getGoalPath,
  pauseGoalIfInterrupted,
  readGoalRecord,
  updateGoalRecord,
} from "./goal-store.js";
import { executeThroughUsageLimits } from "../_helpers/execute-through-usage-limits.js";
import { commandResult, describeGoal } from "./goal-result.js";
import { executeGoalRun, type GoalTurnExecutor } from "./run-goal.js";
import { withCooperativeFileLock } from "../_helpers/with-cooperative-file-lock.helper.js";

const COST_LIMIT_UNAVAILABLE =
  "Only Claude CLI reports cost. Select it, or set a goal without --cost.";

export const executeWithSessionGoal = async (
  task: string,
  config: RuntimeConfig,
  options: TaskExecutionOptions,
  execute: GoalTurnExecutor,
): Promise<TaskExecutionResult> => {
  if (options.executionRole === "generator" || options.deterministicAction)
    return execute(task, config, options);
  if (options.resultProtocol || options.executionRole === "validator")
    return executeThroughUsageLimits(task, config, options, execute);
  const explicitCommand = parseGoalCommand(task);
  let command = explicitCommand;
  const requestedObjective = options.conversationContext?.goalObjective;
  if (requestedObjective !== undefined) {
    const { goalObjective, ...conversationContext } =
      options.conversationContext!;
    command ??= parseGoalCommand(`/goal -- ${goalObjective}`);
    options = { ...options, conversationContext };
  }
  const sessionId = options.conversationContext?.sessionId;
  if (!command)
    return executeThroughUsageLimits(task, config, options, execute);
  const path = getGoalPath(config.workspaceRoot, sessionId ?? "command-line");
  const selectedMode = options.conversationContext?.goalMode;
  if (command?.kind === "clear") {
    const record = await clearGoalRecord(
      path,
      selectedMode &&
        getAvailableGoalModes(config.provider).includes(selectedMode)
        ? selectedMode
        : undefined,
    );
    return commandResult(
      task,
      config,
      "Goal cleared.",
      record.goal,
      record.mode,
    );
  }
  let record = await readGoalRecord(path);
  if (
    record.goal?.status === "active" &&
    (command?.kind === "status" || command?.kind === "mode")
  ) {
    record = await pauseGoalIfInterrupted(path, options.signal);
  }
  if (
    selectedMode &&
    command?.kind !== "mode" &&
    selectedMode !== record.mode &&
    getAvailableGoalModes(config.provider).includes(selectedMode)
  ) {
    record = await updateGoalRecord(path, (current) => ({
      ...current,
      mode: selectedMode,
    }));
  }
  if (command?.kind === "mode") {
    if (!getAvailableGoalModes(config.provider).includes(command.mode)) {
      throw new Error(
        "Native goals are unavailable for this provider. Choose Machdoch mode.",
      );
    }
    record = await updateGoalRecord(path, (current) => ({
      ...current,
      mode: command.mode,
    }));
    return commandResult(
      task,
      config,
      `Goal mode: ${command.mode === "machdoch" ? "Machdoch" : "Native"}.`,
      record.goal,
      record.mode,
    );
  }
  if (command?.kind === "status") {
    return commandResult(
      task,
      config,
      describeGoal(record.goal),
      record.goal,
      record.mode,
    );
  }
  if (command?.kind === "pause") {
    record = await updateGoalRecord(path, (current) => ({
      ...current,
      goal:
        current.goal && current.goal.status !== "complete"
          ? {
              ...current.goal,
              status: "paused",
              updatedAt: Date.now(),
              reason: "Paused by user.",
            }
          : current.goal,
    }));
    return commandResult(
      task,
      config,
      describeGoal(record.goal),
      record.goal,
      record.mode,
    );
  }
  return withCooperativeFileLock(
    `${path}.run`,
    async () => {
      record = await readGoalRecord(path);
      const matchingGoal =
        !explicitCommand &&
        requestedObjective !== undefined &&
        command?.kind === "set" &&
        record.goal?.objective === command.objective &&
        record.goal.mode === (selectedMode ?? record.mode);
      if (matchingGoal && record.goal?.status === "complete")
        return executeThroughUsageLimits(task, config, options, execute);
      const runCommand = matchingGoal ? { kind: "resume" as const } : command;
      if (runCommand?.kind === "set") {
        const { kind: _kind, objective, ...limits } = runCommand;
        if (options.conversationContext?.chatType === "pose")
          throw new Error("Goals require an agent chat.");
        const mode = options.conversationContext?.goalMode ?? record.mode;
        if (!getAvailableGoalModes(config.provider).includes(mode))
          throw new Error(
            "Native goals are unavailable for this provider. Choose Machdoch mode.",
          );
        if (limits.costBudgetUsd && !reportsGoalCost(config.provider)) {
          throw new Error(COST_LIMIT_UNAVAILABLE);
        }
        record = await updateGoalRecord(path, (current) => {
          if (
            current.goal &&
            ["active", "paused", "blocked"].includes(current.goal.status) &&
            current.goal.objective === objective &&
            current.goal.mode === mode &&
            current.goal.tokenBudget === limits.tokenBudget &&
            current.goal.turnBudget === limits.turnBudget &&
            current.goal.timeBudgetMs === limits.timeBudgetMs &&
            current.goal.costBudgetUsd === limits.costBudgetUsd
          ) {
            return {
              ...current,
              mode,
              goal: {
                ...current.goal,
                status: "active",
                reason: "",
                updatedAt: Date.now(),
              },
            };
          }
          const timestamp = Date.now();
          return {
            version: 1,
            mode,
            goal: {
              id: randomUUID(),
              objective,
              mode,
              status: "active",
              turns: 0,
              tokensUsed: 0,
              elapsedMs: 0,
              reason: "",
              createdAt: timestamp,
              updatedAt: timestamp,
              ...limits,
            },
          };
        });
      }
      if (runCommand?.kind === "resume") {
        const { kind: _kind, ...limits } = runCommand;
        record = await updateGoalRecord(path, (current) => {
          if (!current.goal)
            throw new Error("No goal set. Use /goal <objective>.");
          if (
            !getAvailableGoalModes(config.provider).includes(current.goal.mode)
          )
            throw new Error(
              "This goal uses an unavailable native provider. Select its provider or clear the goal.",
            );
          const goal = withGoalLimits(current.goal, limits);
          if (goal.costBudgetUsd && !reportsGoalCost(config.provider))
            throw new Error(COST_LIMIT_UNAVAILABLE);
          if (current.goal.status === "complete")
            throw new Error("This goal is complete. Set a new goal.");
          if (
            current.goal.status === "budget-limited" &&
            Object.keys(limits).length === 0
          )
            throw new Error(
              "This goal reached its limit. Resume it with a larger limit, for example /goal resume --turns 20.",
            );
          return {
            ...current,
            goal: {
              ...goal,
              status: "active",
              reason: "",
              updatedAt: Date.now(),
            },
          };
        });
      }
      return executeGoalRun(
        task,
        config,
        options,
        execute,
        path,
        record,
        !explicitCommand,
      );
    },
    {
      timeoutMs: 1_000,
      ...(options.signal ? { signal: options.signal } : {}),
      ownerDescription: "session goal runner",
    },
  );
};
