import type { AgentLiveQuestion } from "@machdoch/fleet-protocol/task-thinking";
import type {
  ElicitRequestFormParams,
  ElicitResult,
} from "@modelcontextprotocol/client";

export const DECLINE_ANSWER = "Decline";

type QuestionItem = AgentLiveQuestion["items"][number];
type FieldSchema =
  ElicitRequestFormParams["requestedSchema"]["properties"][string];

const MAX_QUESTION_CHARS = 2_000;
const MAX_FIELD_OPTIONS = 11;

const fieldChoices = (
  field: FieldSchema,
): Array<{ label: string; value: string }> => {
  if (field.type === "boolean") {
    return [
      { label: "Yes", value: "true" },
      { label: "No", value: "false" },
    ];
  }
  if ("oneOf" in field && Array.isArray(field.oneOf)) {
    return field.oneOf.map((option) => ({
      label: option.title,
      value: option.const,
    }));
  }
  if ("enum" in field && Array.isArray(field.enum)) {
    const names = "enumNames" in field ? field.enumNames : undefined;
    return field.enum.map((value, index) => ({
      label: names?.[index] ?? value,
      value,
    }));
  }
  return [];
};

const fieldLabel = (name: string, field: FieldSchema): string =>
  [field.title ?? name, field.description].filter(Boolean).join(": ");

const ACCEPT_ANSWER = "Accept";

export const elicitationQuestionItems = (
  request: ElicitRequestFormParams,
): QuestionItem[] => {
  const fields = Object.entries(request.requestedSchema.properties);
  if (fields.length === 0) {
    return [
      {
        id: "answer",
        question: request.message.slice(0, MAX_QUESTION_CHARS),
        options: [{ label: ACCEPT_ANSWER }, { label: DECLINE_ANSWER }],
        allowOther: false,
      },
    ];
  }
  return fields.slice(0, 8).map(([name, field], index) => {
    const choices = fieldChoices(field).slice(0, MAX_FIELD_OPTIONS);
    const label = fieldLabel(name, field);
    return {
      id: name,
      question: (index === 0 ? `${request.message}\n\n${label}` : label).slice(
        0,
        MAX_QUESTION_CHARS,
      ),
      options: [
        ...choices.map((choice) => ({ label: choice.label })),
        { label: DECLINE_ANSWER },
      ],
      allowOther: choices.length === 0,
    };
  });
};

const parseAnswer = (field: FieldSchema, answer: string): unknown => {
  const choice = fieldChoices(field).find(
    (candidate) => candidate.label === answer,
  )?.value;
  const value = choice ?? answer;
  if (field.type === "boolean") {
    return value === "true" ? true : value === "false" ? false : value;
  }
  if (field.type === "number" || field.type === "integer") {
    const number = Number(value);
    return Number.isFinite(number) ? number : value;
  }
  if (field.type === "array") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return value;
};

export const elicitationResult = (
  request: ElicitRequestFormParams,
  answers: Record<string, string>,
): ElicitResult => {
  if (
    Object.values(answers).some((answer) => answer.trim() === DECLINE_ANSWER)
  ) {
    return { action: "decline" };
  }
  const entries = Object.entries(request.requestedSchema.properties);
  return {
    action: "accept",
    content: Object.fromEntries(
      entries.flatMap(([name, field]) => {
        const answer = answers[name]?.trim();
        return answer ? [[name, parseAnswer(field, answer)]] : [];
      }),
    ) as NonNullable<ElicitResult["content"]>,
  };
};

export const confirmationRequest = (
  message: string,
): ElicitRequestFormParams => ({
  mode: "form",
  message,
  requestedSchema: {
    type: "object",
    properties: { confirm: { type: "boolean", title: "Confirm" } },
    required: ["confirm"],
  },
});

export const isConfirmed = (result: ElicitResult): boolean =>
  result.action === "accept" && result.content?.confirm === true;
