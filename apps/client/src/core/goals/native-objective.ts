const SHORTENED_NOTE =
  "This goal is shortened. The complete goal, messages and next step are in the conversation context.";

const cut = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`;

/**
 * The condition a provider's own goal loop works toward. Text over its limit
 * is cut, and the note points to the conversation, which holds all of it.
 */
export const createNativeObjective = ({
  objective,
  guidance,
  nextStep,
  limit,
}: {
  objective: string;
  guidance: readonly string[];
  nextStep?: string | undefined;
  limit: number;
}): string => {
  const messages =
    guidance.length > 0
      ? `Messages from the user since, which override the goal where they change it:\n${guidance.map((entry) => `- ${entry}`).join("\n")}`
      : "";
  const step = nextStep ? `Next step from the last check: ${nextStep}` : "";
  const complete = [objective, messages, step].filter(Boolean).join("\n\n");
  if (complete.length <= limit) return complete;
  const extraLimit = Math.floor(limit / 4);
  const extras = [
    cut(messages, extraLimit),
    cut(step, extraLimit),
    SHORTENED_NOTE,
  ]
    .filter(Boolean)
    .join("\n\n");
  return `${cut(objective, limit - extras.length - 2)}\n\n${extras}`;
};
