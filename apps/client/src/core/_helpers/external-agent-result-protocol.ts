import type { TaskExecutionControl, TaskResultProtocol } from "../types.js";
import {
  GOAL_CHECKLIST_BLOCK_INSTRUCTIONS,
  parseGoalChecklist,
} from "../goals/goal-checklist.js";
import {
  createTaskResultControlOptions,
  createTaskResultControlSchema,
  parseTaskExecutionControl,
} from "./task-result-protocol.js";

const CONTROL_PREFIX = "<!-- MACHDOCH_CONTROL/1 ";
const CONTROL_SUFFIX = " -->";

const encodeControl = (control: TaskExecutionControl): string =>
  Buffer.from(JSON.stringify(control), "utf8").toString("base64url");

const createControlRecord = (control: TaskExecutionControl): string =>
  `${CONTROL_PREFIX}${encodeControl(control)}${CONTROL_SUFFIX}`;

const getControlLabel = (control: TaskExecutionControl): string =>
  control.kind === "ralph-route" ? control.label : control.decision;

export const createExternalAgentResultProtocolInstructions = (
  protocol: TaskResultProtocol,
): string[] => {
  const options = createTaskResultControlOptions(protocol);
  return [
    ...(protocol.kind === "goal-evaluation"
      ? [GOAL_CHECKLIST_BLOCK_INSTRUCTIONS]
      : []),
    "After the user-facing answer, print exactly one Machdoch control record as the final non-empty line. Do not fence, explain, or repeat the record.",
    "Choose the record whose label matches the actual result:",
    ...options.map(
      (control) =>
        `${getControlLabel(control)}: ${createControlRecord(control)}`,
    ),
  ];
};

export interface ExternalAgentProtocolResult {
  answer: string;
  control: TaskExecutionControl;
}

export const parseExternalAgentProtocolResult = (
  output: string,
  protocol: TaskResultProtocol,
): ExternalAgentProtocolResult | undefined => {
  const lines = output.split(/\r?\n/u);
  while (lines.at(-1)?.trim().length === 0) {
    lines.pop();
  }

  const controlLines = lines.filter((line) =>
    line.trim().startsWith(CONTROL_PREFIX),
  );
  const finalLine = lines.at(-1)?.trim();
  if (
    controlLines.length !== 1 ||
    !finalLine?.startsWith(CONTROL_PREFIX) ||
    !finalLine.endsWith(CONTROL_SUFFIX)
  ) {
    return undefined;
  }

  const encoded = finalLine.slice(
    CONTROL_PREFIX.length,
    -CONTROL_SUFFIX.length,
  );
  let decoded: string;
  try {
    decoded = Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    return undefined;
  }
  if (Buffer.from(decoded, "utf8").toString("base64url") !== encoded) {
    return undefined;
  }

  let value: unknown;
  try {
    value = JSON.parse(decoded);
  } catch {
    return undefined;
  }
  const control = parseTaskExecutionControl(value, protocol);
  if (!control) {
    return undefined;
  }

  lines.pop();
  const answer = lines.join("\n").trim();
  if (control.kind !== "goal-evaluation") return { answer, control };
  const { requirements, summary } = parseGoalChecklist(answer);
  return { answer: summary, control: { ...control, requirements } };
};

/** For providers that validate the final result against a schema themselves. */
export const createStructuredResultSchema = (
  protocol: TaskResultProtocol,
): Record<string, unknown> => ({
  type: "object",
  additionalProperties: false,
  properties: {
    answer: { type: "string", description: "The user-facing answer." },
    control: createTaskResultControlSchema(protocol),
  },
  required: ["answer", "control"],
});

export const parseStructuredResult = (
  output: string,
  protocol: TaskResultProtocol,
): ExternalAgentProtocolResult | undefined => {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { answer, control: rawControl } = value as Record<string, unknown>;
  const control = parseTaskExecutionControl(rawControl, protocol);
  return typeof answer === "string" && control
    ? { answer: answer.trim(), control }
    : undefined;
};
