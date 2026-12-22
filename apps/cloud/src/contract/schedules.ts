import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId } from "../lib/cloud-contract";
import { apiRecurrenceSchema } from "../lib/cloud-recurrence-contract";
import {
  scheduleActionSchema,
  scheduleInputSchema,
  scheduleMissedPolicies,
} from "../lib/cloud-schedule-contract";
import { queryFlag, teamId, untrustedFields } from "./shared";

const TAG = "Schedules";
const AREA = "automation";
const browserOnly =
  "Schedules act with their owner's authority, so they are created, edited and resumed in the browser.";

const scheduleId = cloudId.describe(
  "Schedule ID. Find schedules with list_schedules.",
);

const [createIssueAction, runTaskAction] = scheduleActionSchema.options;
const [issueSubject, projectSubject] =
  runTaskAction.shape.run.shape.subject.options;

const scheduleAction = z.discriminatedUnion("kind", [
  createIssueAction.extend({
    issue: untrustedFields(createIssueAction.shape.issue, [
      "description",
      "acceptanceCriteria",
    ]),
  }),
  runTaskAction.extend({
    run: runTaskAction.shape.run.extend({
      subject: z.discriminatedUnion("kind", [
        issueSubject,
        untrustedFields(projectSubject, ["objective", "acceptanceCriteria"]),
      ]),
    }),
  }),
]);

export const schedule = z.object({
  id,
  name: z.string(),
  teamId: id,
  ownerId: id,
  ownerName: z.string(),
  revision: z.number().int(),
  enabled: z.boolean(),
  archived: z.boolean(),
  action: scheduleAction,
  recurrence: apiRecurrenceSchema,
  missed: z.enum(scheduleMissedPolicies),
  catchUpLimit: z.number().int(),
  lookbackHours: z.number().int(),
  nextAt: z.iso.datetime().nullable(),
  error: z.string().nullable(),
  providerRevision: z.number().int().nullable(),
  admittedRuns: z.number().int(),
  usedTokens: z.number().int(),
  reservedTokens: z.number().int(),
  waitingRunId: id.nullable(),
  definitionKey: z.string(),
  createdAt: z.iso.datetime(),
});

export const scheduleOccurrence = z.object({
  revision: z.number().int(),
  at: z.iso.datetime(),
  outcome: z.enum(["created", "skipped", "admitted", "overlap"]),
  issueId: id.nullable(),
  identifier: z.string().nullable(),
  runId: id.nullable(),
  runState: z.string().nullable(),
  reason: z.string().nullable(),
  completedAt: z.iso.datetime().nullable(),
  usedTokens: z.number().int(),
  reservedTokens: z.number().int(),
});

const scheduleInput = scheduleInputSchema.extend({
  recurrence: apiRecurrenceSchema,
});

const transition = (
  name: "pause" | "resume" | "archive" | "restore",
  summary: string,
  description: string,
  extra: { mcp?: "excluded"; reason?: string; access?: "session" } = {},
) =>
  operation({
    method: "POST",
    path: `/schedules/{scheduleId}/${name}`,
    operationId: `${name}_schedule`,
    summary,
    description,
    tag: TAG,
    area: AREA,
    ...extra,
  })
    .input(z.object({ scheduleId }))
    .output(schedule);

export const schedulesContract = {
  list: operation({
    method: "GET",
    path: "/schedules",
    operationId: "list_schedules",
    summary: "List schedules",
    description:
      "Lists recurring schedules that create issues or start AI tasks, newest first.",
    tag: TAG,
    area: AREA,
    synonyms: ["recurring issues", "cron", "timers"],
  })
    .input(
      z.object({
        teamId: teamId.optional(),
        archived: queryFlag
          .optional()
          .describe("true lists archived schedules instead."),
        ...cursorQuery,
      }),
    )
    .output(page(schedule)),
  get: operation({
    method: "GET",
    path: "/schedules/{scheduleId}",
    operationId: "get_schedule",
    summary: "Get a schedule",
    description: "Returns one schedule with its rule, action and budget use.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ scheduleId }))
    .output(schedule),
  listOccurrences: operation({
    method: "GET",
    path: "/schedules/{scheduleId}/occurrences",
    operationId: "list_schedule_occurrences",
    summary: "List a schedule's occurrences",
    description:
      "Lists what a schedule did at each date, newest first: the issue it created, the task it started or why it skipped.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ scheduleId, ...cursorQuery }))
    .output(page(scheduleOccurrence)),
  create: operation({
    method: "POST",
    path: "/schedules",
    operationId: "create_schedule",
    summary: "Create a schedule",
    description: "Creates a paused schedule.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(scheduleInput)
    .output(schedule),
  update: operation({
    method: "PATCH",
    path: "/schedules/{scheduleId}",
    operationId: "update_schedule",
    summary: "Edit a schedule",
    description:
      "Changes a paused schedule. Its team cannot change. Fields you leave out keep their value.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(
      scheduleInput
        .omit({ teamId: true })
        .partial()
        .extend({ scheduleId }),
    )
    .output(schedule),
  pause: transition(
    "pause",
    "Pause a schedule",
    "Stops future occurrences. Work already started continues.",
  ),
  resume: transition(
    "resume",
    "Resume a schedule",
    "Starts the schedule again from its next date.",
    { mcp: "excluded", reason: browserOnly, access: "session" },
  ),
  archive: transition(
    "archive",
    "Archive a schedule",
    "Hides a schedule and stops future occurrences. Work already started continues.",
  ),
  restore: transition(
    "restore",
    "Restore a schedule",
    "Brings an archived schedule back as a paused draft.",
  ),
  preview: operation({
    method: "POST",
    path: "/recurrence-previews",
    operationId: "preview_recurrence",
    summary: "Preview a recurrence rule",
    description: "Returns the next dates a recurrence rule produces.",
    tag: TAG,
    area: AREA,
    scope: "mcp:read",
  })
    .input(
      z.object({
        recurrence: apiRecurrenceSchema,
        fromActivation: z
          .boolean()
          .optional()
          .describe(
            "Start a fixed delay from now when its start is in the past.",
          ),
        after: z.iso.datetime().optional(),
        count: z.number().int().min(1).max(20).default(5),
      }),
    )
    .output(
      z.object({
        occurrences: z.array(
          z.object({
            at: z.iso.datetime(),
            local: z.string(),
            offset: z.string(),
            shifted: z.boolean(),
          }),
        ),
        exhausted: z.boolean(),
        waitingForCompletion: z.boolean(),
      }),
    ),
};
