import { id } from "@pureportal/api";
import { defineTool } from "@pureportal/server";
import * as z from "zod";
import {
  deliveryStates,
  type DeliveryState,
} from "@machdoch/fleet-protocol/cloud-delivery";
import {
  runStates,
  terminalRunStates,
  type RunState,
} from "@machdoch/fleet-protocol/cloud-execution";
import {
  cloudId,
  issuePriorities,
  issueStates,
} from "../../lib/cloud-contract";
import { teamId, UNTRUSTED } from "../../contract/shared";
import { entityLinks } from "./entities";
import { BOARD_URI, ISSUE_CARD_URI, RUN_PROGRESS_URI } from "./views";

const BOARD_LIMIT = 100;
const RUN_STAGES = [
  "queued",
  "preparing",
  "running",
  "validating",
  "publishing",
] as const;
const BOARD_CATEGORIES = new Set([
  "backlog",
  "ready",
  "active",
  "blocked",
  "review",
  "complete",
]);
const PRIORITY_ORDER = ["urgent", "high", "normal", "low", "none"];

type IssueState = (typeof issueStates)[number];
type IssuePriority = (typeof issuePriorities)[number];

interface Issue {
  id: string;
  webUrl: string;
  title: string;
  teamId: string;
  identifier: string;
  statusName: string;
  state: IssueState;
  priority: IssuePriority;
  dueOn: string | null;
  aiAssigned: boolean;
}

interface IssueSummary extends Issue {
  status: { id: string };
}

interface Run {
  id: string;
  issueId: string | null;
  title: string;
  state: RunState;
  cancelRequested: boolean;
  createdAt: string;
  deadlineAt: string;
  deliverySummary: {
    state: DeliveryState;
    pullRequestNumber: number | null;
  } | null;
  timeline: { title: string }[];
}

interface Workflow {
  statuses: {
    id: string;
    name: string;
    category: IssueState;
    archived: boolean;
    revision: number;
  }[];
}

const issueCard = z.object({
  id,
  identifier: z.string(),
  title: z.string(),
  webUrl: z.url(),
  statusName: z.string(),
  state: z.enum(issueStates),
  priority: z.enum(issuePriorities),
  dueOn: z.iso.date().nullable(),
  latestRun: z.object({ id, state: z.enum(runStates) }).nullable(),
});

const runProgress = z.object({
  id,
  title: z.string().describe(UNTRUSTED),
  webUrl: z.url(),
  issueIdentifier: z.string().nullable(),
  state: z.enum(runStates),
  active: z.boolean(),
  stage: z
    .int()
    .min(0)
    .max(RUN_STAGES.length)
    .nullable()
    .describe(
      "Completed stages of queued, preparing, running, validating and publishing; null once the task stopped without finishing",
    ),
  cancelRequested: z.boolean(),
  createdAt: z.iso.datetime(),
  deadlineAt: z.iso.datetime(),
  activity: z.string().nullable().describe(UNTRUSTED),
  delivery: z
    .object({
      state: z.enum(deliveryStates),
      pullRequestNumber: z.int().nullable(),
    })
    .nullable(),
});

const boardIssue = z.object({
  id,
  identifier: z.string(),
  title: z.string(),
  webUrl: z.url(),
  priority: z.enum(issuePriorities),
  dueOn: z.iso.date().nullable(),
  aiAssigned: z.boolean(),
});

const board = z.object({
  teamId: id,
  teamName: z.string(),
  webUrl: z.url(),
  columns: z.array(
    z.object({
      statusId: id,
      revision: z.int(),
      name: z.string(),
      category: z.enum(issueStates),
      issues: z.array(boardIssue),
    }),
  ),
  truncated: z
    .boolean()
    .describe(`More than ${BOARD_LIMIT} issues matched; the rest are left out`),
});

export type IssueCardView = z.infer<typeof issueCard>;
export type RunProgressView = z.infer<typeof runProgress>;
export type BoardView = z.infer<typeof board>;

function runStage(state: RunState): number | null {
  if (state === "succeeded") return RUN_STAGES.length;
  if (state === "waiting") return RUN_STAGES.indexOf("running");
  if (state === "reconciling") return RUN_STAGES.indexOf("publishing");
  const index = RUN_STAGES.indexOf(state as (typeof RUN_STAGES)[number]);
  return index === -1 ? null : index;
}

export function cloudViewTools(origin: string) {
  const showIssue = defineTool({
    name: "show_issue",
    title: "Show issue",
    description:
      "Shows one issue as a card with its status, priority, due date and latest agent task, where the user can mark it done. Use get_issue for its description and acceptance criteria.",
    area: "issues",
    synonyms: ["issue card"],
    input: z.strictObject({
      issueId: z
        .string()
        .min(1)
        .max(64)
        .describe("Issue ID or identifier such as PLAT-12."),
    }),
    output: issueCard,
    readOnly: true,
    idempotent: true,
    viewUri: ISSUE_CARD_URI,
    async handler(input, context) {
      const issue = await context.call<Issue>("get_issue", {
        issueId: input.issueId,
      });
      const runs = await context.call<{ items: Run[] }>("list_runs", {
        issueId: issue.id,
        limit: 1,
      });
      const latest = runs.items[0];
      return {
        id: issue.id,
        identifier: issue.identifier,
        title: issue.title,
        webUrl: issue.webUrl,
        statusName: issue.statusName,
        state: issue.state,
        priority: issue.priority,
        dueOn: issue.dueOn,
        latestRun: latest ? { id: latest.id, state: latest.state } : null,
      };
    },
    summary: (card) =>
      `${card.identifier} ${card.title}: ${card.statusName}, ${card.priority} priority, ${card.dueOn ? `due ${card.dueOn}` : "no due date"}, ${card.latestRun ? `latest agent task ${card.latestRun.state.replaceAll("_", " ")}` : "no agent task"}. ${card.webUrl}`,
  });

  const showRun = defineTool({
    name: "show_run",
    title: "Show task progress",
    description:
      "Shows an agent task as a card that updates while it runs: its stage, latest activity, deadline and pull request, where the user can cancel it. Use get_run for its timeline, reviews and changed files.",
    area: "execution",
    synonyms: ["agent run progress", "task status"],
    input: z.strictObject({
      runId: cloudId.describe("Task ID. Find tasks with list_runs."),
    }),
    output: runProgress,
    readOnly: true,
    idempotent: true,
    viewUri: RUN_PROGRESS_URI,
    async handler(input, context) {
      const run = await context.call<Run>("get_run", { runId: input.runId });
      const issue = run.issueId
        ? await context.call<Issue>("get_issue", { issueId: run.issueId })
        : null;
      return {
        id: run.id,
        title: run.title,
        webUrl: entityLinks(origin, "task", run.id).webUrl,
        issueIdentifier: issue?.identifier ?? null,
        state: run.state,
        active: !(terminalRunStates as readonly RunState[]).includes(run.state),
        stage: runStage(run.state),
        cancelRequested: run.cancelRequested,
        createdAt: run.createdAt,
        deadlineAt: run.deadlineAt,
        activity: run.timeline.at(-1)?.title ?? null,
        delivery: run.deliverySummary,
      };
    },
    summary: (run) =>
      [
        `Agent task${run.issueIdentifier ? ` for ${run.issueIdentifier}` : ""} is ${run.state.replaceAll("_", " ")}`,
        run.stage === null
          ? ""
          : ` (${run.stage} of ${RUN_STAGES.length} stages done)`,
        `, started ${run.createdAt}, deadline ${run.deadlineAt}.`,
        run.cancelRequested ? " Cancellation requested." : "",
        run.delivery
          ? ` Delivery ${run.delivery.state.replaceAll("_", " ")}${run.delivery.pullRequestNumber === null ? "" : `, pull request #${run.delivery.pullRequestNumber}`}.`
          : "",
        ` ${run.webUrl}`,
      ].join(""),
  });

  const showBoard = defineTool({
    name: "show_board",
    title: "Show board",
    description: `Shows a team's issues as a board with one column per workflow status, where the user can move issues between columns. Shows the ${BOARD_LIMIT} most recently updated issues without triage and canceled ones. Use search_issues to filter or page through issues yourself.`,
    area: "issues",
    synonyms: ["kanban", "issue board", "columns"],
    input: z.strictObject({ teamId }),
    output: board,
    readOnly: true,
    idempotent: true,
    viewUri: BOARD_URI,
    async handler(input, context) {
      const [team, workflow, issues] = await Promise.all([
        context.call<{ title: string; webUrl: string }>("get_team", {
          teamId: input.teamId,
        }),
        context.call<Workflow>("get_team_workflow", { teamId: input.teamId }),
        context.call<{ items: IssueSummary[]; nextCursor: string | null }>(
          "search_issues",
          { teamId: input.teamId, archived: "false", limit: BOARD_LIMIT },
        ),
      ]);
      const priority = (issue: IssueSummary) =>
        PRIORITY_ORDER.indexOf(issue.priority);
      return {
        teamId: input.teamId,
        teamName: team.title,
        webUrl: team.webUrl,
        columns: workflow.statuses
          .filter(
            (status) =>
              !status.archived && BOARD_CATEGORIES.has(status.category),
          )
          .map((status) => ({
            statusId: status.id,
            revision: status.revision,
            name: status.name,
            category: status.category,
            issues: issues.items
              .filter((issue) => issue.status.id === status.id)
              .sort((left, right) => priority(left) - priority(right))
              .map((issue) => ({
                id: issue.id,
                identifier: issue.identifier,
                title: issue.title,
                webUrl: issue.webUrl,
                priority: issue.priority,
                dueOn: issue.dueOn,
                aiAssigned: issue.aiAssigned,
              })),
          })),
        truncated: issues.nextCursor !== null,
      };
    },
    summary: (view) =>
      [
        `${view.teamName} board: `,
        view.columns
          .map(
            (column) =>
              `${column.name} (${column.issues.length})${column.issues.length > 0 ? `: ${column.issues.map((issue) => `${issue.identifier} ${issue.title}`).join(", ")}` : ""}`,
          )
          .join("; "),
        view.truncated
          ? `. Only the ${BOARD_LIMIT} most recently updated issues are shown.`
          : ".",
      ].join(""),
  });

  return [showIssue, showRun, showBoard];
}
