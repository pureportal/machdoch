import { MAX_GOAL_OBJECTIVE_CHARS } from "@machdoch/fleet-protocol/runtime-options";
import type { GoalMode, SessionGoal } from "../../shared/goals.js";

const LIMIT_KEYS = {
  tokens: "tokenBudget",
  turns: "turnBudget",
  minutes: "timeBudgetMs",
  cost: "costBudgetUsd",
} as const;

export type GoalLimits = Partial<
  Record<(typeof LIMIT_KEYS)[keyof typeof LIMIT_KEYS], number>
>;

export type GoalCommand =
  | { kind: "status" | "pause" | "clear" }
  | ({ kind: "resume" } & GoalLimits)
  | { kind: "mode"; mode: GoalMode }
  | ({ kind: "set"; objective: string } & GoalLimits);

const readLimits = (
  text: string,
  usage: string,
): { limits: GoalLimits; rest: string } => {
  const limits: GoalLimits = {};
  let rest = text;
  while (rest.startsWith("--") && !/^--(?:\s|$)/u.test(rest)) {
    const option =
      /^--(?:(tokens|turns|minutes)\s+(\d+)|(cost)\s+(\d+(?:\.\d+)?))(?:\s+|$)/u.exec(
        rest,
      );
    if (!option) throw new Error(usage);
    const name = (option[1] ?? option[3]) as keyof typeof LIMIT_KEYS;
    const key = LIMIT_KEYS[name];
    const amount = Number(option[2] ?? option[4]);
    const limit = name === "minutes" ? amount * 60_000 : amount;
    if (limits[key] !== undefined || limit > Number.MAX_SAFE_INTEGER) {
      throw new Error("Goal limits must appear once and stay in range.");
    }
    limits[key] = limit;
    rest = rest.slice(option[0].length).trim();
  }
  return { limits, rest };
};

export const parseGoalCommand = (task: string): GoalCommand | undefined => {
  const match = /^\/goal(?:\s+([\s\S]*))?$/u.exec(task.trim());
  if (!match) return undefined;
  const text = (match[1] ?? "").trim();
  if (!text) return { kind: "status" };
  if (text === "pause" || text === "clear") return { kind: text };
  if (/^mode(?:\s|$)/u.test(text)) {
    const mode = text.slice(4).trim();
    if (mode !== "machdoch" && mode !== "native") {
      throw new Error("Use /goal mode machdoch or /goal mode native.");
    }
    return { kind: "mode", mode };
  }
  if (/^resume(?:\s+--|$)/u.test(text)) {
    const usage =
      "Use /goal resume [--tokens N] [--turns N] [--minutes N] [--cost USD]. 0 removes a limit.";
    const { limits, rest } = readLimits(text.slice(6).trim(), usage);
    if (rest) throw new Error(usage);
    return { kind: "resume", ...limits };
  }
  const { limits, rest } = readLimits(
    text,
    "Use /goal [--tokens N] [--turns N] [--minutes N] [--cost USD] <objective>.",
  );
  if (Object.values(limits).includes(0)) {
    throw new Error("Goal limits must be positive.");
  }
  const objective = rest.replace(/^--(?:\s+|$)/u, "");
  if (!objective || objective.length > MAX_GOAL_OBJECTIVE_CHARS) {
    throw new Error("Enter a goal between 1 and 8,000 characters.");
  }
  return { kind: "set", objective, ...limits };
};

/** Applies the given limits to a goal. Zero removes a limit. */
export const withGoalLimits = (
  goal: SessionGoal,
  limits: GoalLimits,
): SessionGoal => {
  const next = { ...goal, ...limits };
  for (const key of Object.values(LIMIT_KEYS)) {
    if (!next[key]) delete next[key];
  }
  return next;
};
