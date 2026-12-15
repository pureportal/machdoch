import {
  cursorQuery,
  entity,
  id,
  operation,
  page,
  timestamp,
} from "@pureportal/api";
import * as z from "zod";
import { issuePriorities, issueStates } from "../lib/cloud-contract";
import { issueId, teamId, untrustedText } from "./shared";

const TAG = "Issues";
const AREA = "issues";

const priority = z.enum(issuePriorities);
const state = z.enum(issueStates);
const date = z.iso.date();
const issueTitle = z.string().trim().min(1).max(300);
const identifier = z.string().max(20);

const issueFields = {
  teamId: id,
  identifier,
  statusId: id,
  statusName: z.string().max(80),
  state,
  priority,
  projectId: id.nullable(),
  milestoneId: id.nullable(),
  cycleId: id.nullable(),
  assigneeId: id.nullable(),
  aiAssigned: z.boolean(),
  estimate: z.string().max(16).nullable(),
  estimatePoints: z.number().nullable(),
  dueOn: date.nullable(),
  archived: z.boolean(),
};

export const issueSummary = entity(issueFields);

export const issue = entity({
  ...issueFields,
  description: untrustedText(30_000),
  acceptanceCriteria: untrustedText(20_000),
});

const editableFields = {
  description: z.string().max(30_000),
  acceptanceCriteria: z.string().max(20_000),
  statusId: id.describe(
    "Workflow status ID. Find a team's statuses with get_team_workflow.",
  ),
  priority,
  projectId: id.nullable(),
  milestoneId: id.nullable(),
  cycleId: id.nullable(),
  assigneeId: id.nullable(),
  aiAssigned: z.boolean(),
  estimate: z.string().max(16).nullable(),
  dueOn: date.nullable(),
};

export const issueHistoryEntry = z.object({
  revision: z.number().int().min(1),
  actorName: z.string().max(200),
  automated: z.boolean(),
  at: timestamp,
  title: z.string().max(300),
  statusName: z.string().max(80),
  state,
  priority,
  assigneeId: id.nullable(),
  estimate: z.string().max(16).nullable(),
  dueOn: date.nullable(),
  archived: z.boolean(),
});

export const issuesContract = {
  search: operation({
    method: "GET",
    path: "/issues",
    operationId: "search_issues",
    summary: "Search issues",
    description:
      "Lists issues the user can see, most recently updated first. Filter by team, project, cycle, label, status, state, assignee or words in the title, identifier and description.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["tickets", "tasks", "bugs", "backlog", "find issue"],
  })
    .input(
      z.object({
        teamId: teamId.optional(),
        projectId: id.optional(),
        cycleId: id.optional(),
        labelId: id.optional(),
        statusId: id.optional(),
        state: state.optional(),
        assignedToMe: z.coerce.boolean().optional(),
        archived: z.coerce.boolean().default(false),
        query: z.string().max(200).optional(),
        ...cursorQuery,
      }),
    )
    .output(page(issueSummary)),
  get: operation({
    method: "GET",
    path: "/issues/{issueId}",
    operationId: "get_issue",
    summary: "Get an issue",
    description:
      "Reads one issue with its description and acceptance criteria. Accepts the issue ID or its identifier, such as PLAT-12.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
  })
    .input(
      z.object({
        issueId: z
          .string()
          .min(1)
          .max(64)
          .describe("Issue ID or identifier such as PLAT-12."),
      }),
    )
    .output(issue),
  create: operation({
    method: "POST",
    path: "/issues",
    operationId: "create_issue",
    summary: "Create an issue",
    description:
      "Creates an issue in a team. Without statusId it starts in the team's default status.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    successStatus: 201,
    synonyms: ["new ticket", "report bug", "add task"],
  })
    .input(
      z.object({
        teamId,
        title: issueTitle,
        ...z.object(editableFields).partial().shape,
      }),
    )
    .output(issue),
  update: operation({
    method: "PATCH",
    path: "/issues/{issueId}",
    operationId: "update_issue",
    summary: "Update an issue",
    description:
      "Changes an issue's title, description, status, priority, assignee, estimate, project, cycle, milestone, due date or archive state. Fields left out keep their value.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["close issue", "assign", "move to done", "reprioritize"],
  })
    .input(
      z.object({
        issueId,
        title: issueTitle.optional(),
        archived: z.boolean().optional(),
        ...z.object(editableFields).partial().shape,
      }),
    )
    .output(issue),
  history: operation({
    method: "GET",
    path: "/issues/{issueId}/history",
    operationId: "get_issue_history",
    summary: "Get an issue's history",
    description: "Lists the recorded versions of an issue, newest first: who changed it and its title, status, priority, assignee, estimate and due date after each change.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ issueId, ...cursorQuery }))
    .output(page(issueHistoryEntry)),
};
