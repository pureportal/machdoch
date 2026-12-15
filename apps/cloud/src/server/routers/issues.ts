import { implement } from "@orpc/server";
import {
  ApiError,
  decodeCursor,
  encodeCursor,
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import * as z from "zod";
import { issuesContract } from "../../contract/issues";
import {
  issueInputSchema,
  type CloudActor,
  type CloudIssue,
} from "../../lib/cloud-contract";
import type { IssueFilterCondition } from "../../lib/issue-filter-model";
import { issueIdentifierFormat } from "../../lib/reference-links";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { issueSummaryView, issueView } from "../views/issues";

const offsetCursor = z.object({ offset: z.number().int().min(0) });

function condition(
  field: IssueFilterCondition["field"],
  value: string,
): IssueFilterCondition {
  return { field, negated: false, values: [value] };
}

export function issuesRouter(runtime: CloudRuntime) {
  const api = implement(issuesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);

  async function readIssue(actor: CloudActor, reference: string) {
    if (!issueIdentifierFormat.test(reference))
      return runtime.planning.getIssue(actor, reference);
    const found = await runtime.planning.findIssue(actor, reference);
    if (!found)
      throw new ApiError(
        "not_found",
        "No issue with this identifier. Find issues with search_issues.",
      );
    return found;
  }

  async function statusReference(
    actor: CloudActor,
    teamId: string,
    statusId: string,
  ) {
    const workflow = await runtime.workflows.get(actor, teamId);
    const status = workflow.statuses.find((entry) => entry.id === statusId);
    if (!status)
      throw new ApiError(
        "invalid_input",
        "Choose a status of the issue's team. Find statuses with get_team_workflow.",
      );
    return { id: status.id, revision: status.revision };
  }

  function respond(context: ApiContext, issue: CloudIssue) {
    setEtag(context, revisionEtag(issue.revision));
    return issueView(runtime.origin, issue);
  }

  return implement(issuesContract)
    .$context<ApiContext>()
    .router({
      search: api.search.handler(async ({ input, context }) => {
        const offset = decodeCursor(input.cursor, offsetCursor)?.offset ?? 0;
        const issues = await runtime.planning.listIssueSummaries(
          cloudActorOf(context),
          {
            offset,
            archived: input.archived,
            ...(input.teamId ? { teamId: input.teamId } : {}),
            ...(input.query ? { query: input.query } : {}),
            ...(input.state ? { states: [input.state] } : {}),
            ...(input.assignedToMe ? { assignedToActor: true } : {}),
            conditions: [
              ...(input.projectId
                ? [condition("project", input.projectId)]
                : []),
              ...(input.cycleId
                ? [condition("cycle", input.cycleId)]
                : []),
              ...(input.labelId
                ? [condition("label", input.labelId)]
                : []),
              ...(input.statusId
                ? [condition("status", input.statusId)]
                : []),
            ],
          },
          input.limit + 1,
        );
        return {
          items: issues
            .slice(0, input.limit)
            .map((issue) => issueSummaryView(runtime.origin, issue)),
          nextCursor:
            issues.length > input.limit
              ? encodeCursor({ offset: offset + input.limit })
              : null,
        };
      }),
      get: api.get.handler(async ({ input, context }) =>
        respond(context, await readIssue(cloudActorOf(context), input.issueId)),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { statusId, ...fields } = input;
        const { id } = await runtime.planning.createIssue(
          actor,
          commandKey(context),
          issueInputSchema.parse({
            ...fields,
            status: statusId
              ? await statusReference(actor, input.teamId, statusId)
              : null,
          }),
        );
        setLocation(context, `/api/v1/issues/${id}`);
        return respond(context, await runtime.planning.getIssue(actor, id));
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.planning.getIssue(actor, input.issueId);
        const { issueId, statusId, ...changes } = input;
        await runtime.planning.updateIssue(actor, commandKey(context), issueId, {
          title: changes.title ?? current.title,
          description: changes.description ?? current.description,
          acceptanceCriteria:
            changes.acceptanceCriteria ?? current.acceptanceCriteria,
          status: statusId
            ? await statusReference(actor, current.teamId, statusId)
            : current.status,
          priority: changes.priority ?? current.priority,
          projectId:
            changes.projectId === undefined
              ? current.projectId
              : changes.projectId,
          milestoneId:
            changes.milestoneId === undefined
              ? current.milestoneId
              : changes.milestoneId,
          cycleId:
            changes.cycleId === undefined ? current.cycleId : changes.cycleId,
          assigneeId:
            changes.assigneeId === undefined
              ? current.assigneeId
              : changes.assigneeId,
          aiAssigned: changes.aiAssigned ?? current.aiAssigned,
          estimate:
            changes.estimate === undefined
              ? current.estimate
              : changes.estimate,
          dueOn: changes.dueOn === undefined ? current.dueOn : changes.dueOn,
          archived: changes.archived ?? current.archived,
          revision: expectedRevision(context, current.revision),
        });
        return respond(context, await runtime.planning.getIssue(actor, issueId));
      }),
      history: api.history.handler(async ({ input, context }) => {
        const offset = decodeCursor(input.cursor, offsetCursor)?.offset ?? 0;
        const entries = await runtime.planning.history(
          cloudActorOf(context),
          input.issueId,
        );
        const items = entries.slice(offset, offset + input.limit);
        return {
          items: items.map((entry) => ({
            revision: entry.revision,
            actorName: entry.actor,
            automated: entry.automated,
            at: entry.createdAt,
            title: entry.snapshot.title,
            statusName: entry.statusName,
            state: entry.snapshot.state,
            priority: entry.snapshot.priority,
            assigneeId: entry.snapshot.assigneeId,
            estimate: entry.snapshot.estimate,
            dueOn: entry.snapshot.dueOn,
            archived: entry.snapshot.archived,
          })),
          nextCursor:
            offset + input.limit < entries.length
              ? encodeCursor({ offset: offset + input.limit })
              : null,
        };
      }),
    });
}
