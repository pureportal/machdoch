import type { ProductGoal } from "@machdoch/fleet-protocol";
import { useEffect, useState, type ReactElement } from "react";

const LIMIT_FIELDS = [
  { name: "turns", label: "Turns", step: 1 },
  { name: "minutes", label: "Minutes", step: 1 },
  { name: "tokens", label: "Tokens", step: 1 },
  { name: "cost", label: "Cost ($)", step: 0.01 },
] as const;

type LimitName = (typeof LIMIT_FIELDS)[number]["name"];
type LimitValues = Record<LimitName, string>;

const MINUTE_MS = 60_000;
const compactNumber = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});

const readLimits = (goal: ProductGoal | null | undefined): LimitValues => ({
  turns: goal?.turnBudget?.toString() ?? "",
  minutes: goal?.timeBudgetMs
    ? Math.round(goal.timeBudgetMs / MINUTE_MS).toString()
    : "",
  tokens: goal?.tokenBudget?.toString() ?? "",
  cost: goal?.costBudgetUsd?.toString() ?? "",
});

export interface GoalLimits {
  values: LimitValues;
  setValue: (name: LimitName, value: string) => void;
  /** Options for `/goal`, covering every limit. */
  startOptions: string;
  /** Options for `/goal resume`, covering the changed limits. */
  resumeOptions: string;
}

/** Edits the limits of `goal`, or of a new goal when there is none. */
export function useGoalLimits(
  goal: ProductGoal | null | undefined,
): GoalLimits {
  const saved = readLimits(goal);
  const savedKey = `${goal?.id ?? ""}:${Object.values(saved).join(":")}`;
  const [edits, setEdits] = useState<Partial<LimitValues>>({});
  useEffect(() => setEdits({}), [savedKey]);
  const values = { ...saved, ...edits };
  const names = LIMIT_FIELDS.map((field) => field.name);
  return {
    values,
    setValue: (name, value) =>
      setEdits((current) => ({ ...current, [name]: value })),
    startOptions: names
      .filter((name) => values[name])
      .map((name) => `--${name} ${values[name]} `)
      .join(""),
    resumeOptions: names
      .filter((name) => values[name] !== saved[name])
      .map((name) => ` --${name} ${values[name] || "0"}`)
      .join(""),
  };
}

export function GoalLimitFields({
  limits,
  costLimit,
  open,
  available,
  disabled,
  onOpenChange,
}: {
  limits: GoalLimits;
  costLimit: boolean;
  open: boolean;
  available: boolean;
  disabled: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactElement {
  return (
    <details
      className="m-goal-limits"
      open={open}
      style={{ visibility: available ? "visible" : "hidden" }}
      onToggle={(event) => onOpenChange(event.currentTarget.open)}
    >
      <summary>Limits</summary>
      <div>
        {LIMIT_FIELDS.filter(({ name }) => costLimit || name !== "cost").map(
          ({ name, label, step }) => (
            <label key={name}>
              {label}
              <input
                type="number"
                min={step}
                step={step}
                placeholder="None"
                value={limits.values[name]}
                disabled={disabled}
                onChange={(event) => limits.setValue(name, event.target.value)}
              />
            </label>
          ),
        )}
      </div>
    </details>
  );
}

const ofLimit = (used: string, limit: string | undefined): string =>
  limit ? `${used} of ${limit}` : used;

export const describeGoalProgress = (goal: ProductGoal): string => {
  const { turnBudget, timeBudgetMs, tokenBudget, costBudgetUsd } = goal;
  const costUsd = goal.costUsd ?? 0;
  const turns = ofLimit(goal.turns.toString(), turnBudget?.toString());
  const tokens = ofLimit(
    compactNumber.format(goal.tokensUsed),
    tokenBudget ? compactNumber.format(tokenBudget) : undefined,
  );
  const parts = [
    `${turns} ${(turnBudget ?? goal.turns) === 1 ? "turn" : "turns"}`,
  ];
  if (timeBudgetMs) {
    parts.push(
      `${Math.floor(goal.elapsedMs / MINUTE_MS)} of ${Math.round(timeBudgetMs / MINUTE_MS)} min`,
    );
  }
  parts.push(`${tokens} tokens`);
  if (costUsd > 0 || costBudgetUsd) {
    parts.push(
      ofLimit(
        `$${costUsd.toFixed(2)}`,
        costBudgetUsd ? `$${costBudgetUsd.toFixed(2)}` : undefined,
      ),
    );
  }
  if (goal.totalRequirements) {
    parts.push(
      `${goal.verifiedRequirements ?? 0} of ${goal.totalRequirements} verified`,
    );
  }
  return parts.join(" · ");
};
