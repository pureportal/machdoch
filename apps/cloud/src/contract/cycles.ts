import {
  calendarDate,
  cursorQuery,
  entity,
  id,
  operation,
  page,
  timeZone,
} from "@pureportal/api";
import * as z from "zod";
import { issueStates } from "../lib/cloud-contract";
import { teamId } from "./shared";

const TAG = "Cycles";
const AREA = "cycles";

const cycleId = id.describe("Cycle ID. Find cycles with list_cycles.");
const cycleStatuses = ["planned", "active", "closed"] as const;

export const cycle = entity({
  teamId: id,
  startsOn: calendarDate,
  endsOn: calendarDate,
  timeZone,
  capacity: z.number().nullable(),
  status: z.enum(cycleStatuses),
  revision: z.number().int().positive(),
});

const totals = z.object({
  issues: z.number().int(),
  points: z.number(),
  completed: z.number().int(),
  completedPoints: z.number(),
  unestimated: z.number().int(),
});

const cycleIssue = z.object({
  id,
  identifier: z.string(),
  title: z.string(),
  state: z.enum(issueStates),
  estimatePoints: z.number().nullable(),
});

export const cycleDetail = cycle.extend({
  issues: z.array(cycleIssue),
  commitment: z
    .array(cycleIssue)
    .describe("Issues and estimates when the cycle started."),
  totals,
  committedTotals: totals.describe(
    "Scope when the cycle started. Zero until it starts.",
  ),
  carriedIssueIds: z.array(id),
});

export const cyclesContract = {
  list: operation({
    method: "GET",
    path: "/cycles",
    operationId: "list_cycles",
    summary: "List cycles",
    description:
      "Lists the cycles (sprints) in teams you can see, newest first. Filter by team or status.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["sprints", "iterations"],
  })
    .input(
      z.object({
        teamId: teamId.optional(),
        status: z.enum(cycleStatuses).optional(),
        ...cursorQuery,
      }),
    )
    .output(page(cycle)),
  get: operation({
    method: "GET",
    path: "/cycles/{cycleId}",
    operationId: "get_cycle",
    summary: "Get a cycle",
    description:
      "Returns a cycle with its issues and totals. A closed cycle shows its issues as they were when it closed.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["sprint progress"],
  })
    .input(z.object({ cycleId }))
    .output(cycleDetail),
  create: operation({
    method: "POST",
    path: "/cycles",
    operationId: "create_cycle",
    summary: "Create a cycle",
    description:
      "Plans a cycle for a team. Add issues to it with update_issue or update_issues.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["plan sprint", "new sprint"],
  })
    .input(
      z
        .object({
          teamId,
          title: z.string().trim().min(1).max(120),
          startsOn: calendarDate,
          endsOn: calendarDate,
          timeZone,
          capacity: z
            .number()
            .min(0)
            .max(1_000_000)
            .nullable()
            .default(null)
            .describe("Points the team expects to complete."),
        })
        .refine((value) => value.endsOn > value.startsOn, {
          path: ["endsOn"],
          message: "End date must follow start date.",
        }),
    )
    .output(cycle),
  burnup: operation({
    method: "GET",
    path: "/cycles/{cycleId}/burnup",
    operationId: "get_cycle_burnup",
    summary: "Get a cycle's burn-up",
    description:
      "Returns scope and completed points for each day of a cycle up to today.",
    tag: TAG,
    area: AREA,
    synonyms: ["burndown", "velocity"],
  })
    .input(z.object({ cycleId }))
    .output(
      z.object({
        cycleId: id,
        points: z.array(
          z.object({
            date: calendarDate,
            scope: z.number(),
            completed: z.number(),
            scopeIssues: z.number().int(),
            completedIssues: z.number().int(),
          }),
        ),
      }),
    ),
  start: operation({
    method: "POST",
    path: "/cycles/{cycleId}/start",
    operationId: "start_cycle",
    summary: "Start a cycle",
    description:
      "Starts a planned cycle. Its current issues and estimates become the commitment that progress is measured against.",
    tag: TAG,
    area: AREA,
    synonyms: ["begin sprint"],
  })
    .input(z.object({ cycleId }))
    .output(cycle),
  close: operation({
    method: "POST",
    path: "/cycles/{cycleId}/close",
    operationId: "close_cycle",
    summary: "Complete a cycle",
    description:
      "Closes an active cycle and freezes its issues. Unfinished issues move to carryoverCycleId, or leave the cycle when it is null.",
    tag: TAG,
    area: AREA,
    synonyms: ["finish sprint", "end sprint"],
  })
    .input(
      z.object({
        cycleId,
        carryoverCycleId: id.nullable().default(null),
      }),
    )
    .output(cycle),
};
