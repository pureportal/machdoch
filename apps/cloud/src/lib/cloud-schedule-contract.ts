import { z } from "zod";
import type { RecurrenceInput } from "@machdoch/recurrence";
import { cloudId, issueInputSchema, revision } from "./cloud-contract";
import {
  recurrenceFromApi,
  recurrenceToApi,
  type ApiRecurrence,
} from "./cloud-recurrence-contract";
import { runInputSchema } from "@machdoch/fleet-protocol/cloud-execution";

export const scheduleIssueSchema = issueInputSchema.omit({
  cycleId: true,
  dueOn: true,
});
export type ScheduleIssue = z.output<typeof scheduleIssueSchema>;
export const scheduleActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("create-issue"),
    issue: scheduleIssueSchema,
  }),
  z.strictObject({
    kind: z.literal("run-task"),
    run: runInputSchema,
    profileRevision: revision,
    maxRuns: z.number().int().min(1).max(1000),
    maxTokens: z.number().int().min(1).max(1_000_000_000),
    expiresAt: z.iso.datetime({ offset: true }),
  }),
]);
export type ScheduleAction = z.output<typeof scheduleActionSchema>;

export const scheduleMissedPolicies = ["skip", "latest", "bounded_all"] as const;
export const scheduleInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  teamId: cloudId,
  action: scheduleActionSchema,
  recurrence: z
    .unknown()
    .refine((value) => value !== undefined, "Choose a schedule."),
  missed: z.enum(scheduleMissedPolicies),
  catchUpLimit: z.number().int().min(1).max(20),
  lookbackHours: z.number().int().min(1).max(168),
});
export interface ScheduleFilters {
  teamId?: string | undefined;
  archived?: boolean | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
}
export type ScheduleInput = z.output<typeof scheduleInputSchema>;
export interface CloudSchedule {
  id: string;
  name: string;
  teamId: string;
  ownerId: string;
  ownerName: string;
  revision: number;
  enabled: boolean;
  action: ScheduleAction;
  providerRevision: number | null;
  admittedRuns: number;
  usedTokens: number;
  reservedTokens: number;
  archived: boolean;
  waitingRunId: string | null;
  recurrence: RecurrenceInput;
  definitionKey: string;
  missed: ScheduleInput["missed"];
  catchUpLimit: number;
  lookbackHours: number;
  nextAt: number | null;
  error: string | null;
  createdAt: string;
}
export interface ScheduleOccurrence {
  revision: number;
  at: number;
  issueId: string | null;
  identifier: string | null;
  runId: string | null;
  runState: string | null;
  reason: string | null;
  outcome: "created" | "skipped" | "admitted" | "overlap";
  accountedThrough: number;
  completedAt: number | null;
  usedTokens: number;
  reservedTokens: number;
}

export type ApiSchedule = Omit<CloudSchedule, "recurrence" | "nextAt"> & {
  recurrence: ApiRecurrence;
  nextAt: string | null;
};

export function scheduleToApi(schedule: CloudSchedule): ApiSchedule {
  return {
    ...schedule,
    recurrence: recurrenceToApi(schedule.recurrence),
    nextAt:
      schedule.nextAt === null ? null : new Date(schedule.nextAt).toISOString(),
  };
}

export function scheduleFromApi(schedule: ApiSchedule): CloudSchedule {
  return {
    ...schedule,
    recurrence: recurrenceFromApi(schedule.recurrence),
    nextAt: schedule.nextAt === null ? null : Date.parse(schedule.nextAt),
  };
}
