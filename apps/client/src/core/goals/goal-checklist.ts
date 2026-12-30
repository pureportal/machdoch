import {
  GOAL_REQUIREMENT_STATUSES,
  type GoalRequirement,
  type GoalRequirementStatus,
} from "../../shared/goals.js";

const MAX_REQUIREMENTS = 100;
const MAX_TEXT_CHARS = 500;
const MAX_EVIDENCE_CHARS = 1_000;
const CHECKLIST_BLOCK = /<goal_checklist>([\s\S]*?)<\/goal_checklist>/u;

export const GOAL_CHECKLIST_BLOCK_INSTRUCTIONS =
  'Write the checklist in the answer, before the control record, as <goal_checklist>[{"text":"requirement","status":"verified|missing|failed","evidence":"what you checked and saw"}]</goal_checklist>.';

export const GOAL_REQUIREMENTS_SCHEMA = {
  type: "array",
  description: "Checklist of every requirement of the goal.",
  items: {
    type: "object",
    additionalProperties: false,
    properties: {
      text: { type: "string", description: "The requirement." },
      status: { type: "string", enum: [...GOAL_REQUIREMENT_STATUSES] },
      evidence: { type: "string", description: "What you checked and saw." },
    },
    required: ["text", "status", "evidence"],
  },
} as const;

const toRequirement = (value: unknown): GoalRequirement | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const { text, status, evidence } = value as Record<string, unknown>;
  if (
    typeof text !== "string" ||
    !text.trim() ||
    !GOAL_REQUIREMENT_STATUSES.includes(status as GoalRequirementStatus)
  )
    return undefined;
  return {
    text: text.trim().slice(0, MAX_TEXT_CHARS),
    status: status as GoalRequirementStatus,
    evidence:
      typeof evidence === "string"
        ? evidence.trim().slice(0, MAX_EVIDENCE_CHARS)
        : "",
  };
};

export const readGoalRequirements = (value: unknown): GoalRequirement[] =>
  Array.isArray(value)
    ? value
        .slice(0, MAX_REQUIREMENTS)
        .flatMap((entry) => toRequirement(entry) ?? [])
    : [];

/** Splits a check's answer into its checklist and the text around it. */
export const parseGoalChecklist = (
  answer: string,
): { requirements: GoalRequirement[]; summary: string } => {
  const match = CHECKLIST_BLOCK.exec(answer);
  if (!match) return { requirements: [], summary: answer.trim() };
  const summary = answer.replace(match[0], "").trim();
  try {
    return {
      requirements: readGoalRequirements(JSON.parse(match[1] ?? "")),
      summary,
    };
  } catch {
    return { requirements: [], summary };
  }
};

export const countVerifiedRequirements = (
  requirements: readonly GoalRequirement[],
): number =>
  requirements.filter((requirement) => requirement.status === "verified")
    .length;

/** What the next pass needs: the check's summary and each open requirement. */
export const createGoalNextStep = (
  summary: string,
  requirements: readonly GoalRequirement[],
): string =>
  [
    summary,
    ...requirements
      .filter((requirement) => requirement.status !== "verified")
      .map(
        (requirement) =>
          `- ${requirement.status}: ${requirement.text}${requirement.evidence ? ` (${requirement.evidence})` : ""}`,
      ),
  ]
    .filter(Boolean)
    .join("\n");
