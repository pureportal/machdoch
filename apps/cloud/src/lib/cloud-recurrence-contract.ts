import { z } from "zod";
import {
  recurrenceInputSchema,
  type RecurrenceInput,
} from "@machdoch/recurrence";

const [once, interval, fixedDelay, calendar, cron, rrule] =
  recurrenceInputSchema.options;
const gap = z
  .enum(["skip", "shift_forward"])
  .default("skip")
  .describe("What happens to a time that falls into a daylight saving gap.");

export const apiRecurrenceSchema = z.discriminatedUnion("kind", [
  once,
  interval,
  fixedDelay,
  calendar.extend({ gap }),
  cron.extend({ gap }),
  rrule.extend({ gap }),
]);
export type ApiRecurrence = z.input<typeof apiRecurrenceSchema>;

export function recurrenceFromApi(recurrence: ApiRecurrence): RecurrenceInput {
  switch (recurrence.kind) {
    case "calendar":
    case "cron":
    case "rrule":
      return {
        ...recurrence,
        gap: recurrence.gap === "shift_forward" ? "shift-forward" : "skip",
      };
    default:
      return recurrence;
  }
}

export function recurrenceToApi(recurrence: RecurrenceInput): ApiRecurrence {
  switch (recurrence.kind) {
    case "calendar":
    case "cron":
    case "rrule":
      return {
        ...recurrence,
        gap: recurrence.gap === "shift-forward" ? "shift_forward" : "skip",
      };
    default:
      return recurrence;
  }
}

export interface RecurrencePreviewRequest {
  recurrence: unknown;
  fromActivation?: boolean | undefined;
  after?: string | undefined;
  count: number;
}
