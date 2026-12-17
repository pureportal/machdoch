import { implement } from "@orpc/server";
import {
  ApiError,
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import { issuesContract } from "../../contract/issues";
import {
  cloudId,
  type CloudActor,
  type CloudIssue,
  type IssueSort,
} from "../../lib/cloud-contract";
import type { IssueChangeSet } from "../../lib/cloud-issue-changes-contract";
import { decodeIssueFilter } from "../../lib/issue-filter-model";
import { issueScopes } from "../../lib/issue-scopes";
import type { TriageDecision } from "../../lib/cloud-triage-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { cursorPosition, pageAfter, pageOfList } from "../pureportal/entities";
import { issueView } from "../views/issues";

export function issuesRouter(runtime: CloudRuntime) {
  const api = implement(issuesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const view = <Issue extends { id: string }>(issue: Issue) =>
    issueView(runtime.origin, issue);
  const respond = (context: ApiContext, issue: CloudIssue) => {
    setEtag(context, revisionEtag(issue.revision));
    return view(issue);
  };
  const resolve = async (actor: CloudActor, reference: string) => {
    if (cloudId.safeParse(reference).success)
      return runtime.planning.getIssue(actor, reference);
    const found = await runtime.planning.findIssue(actor, reference);
    if (!found) throw new ApiError("not_found", "Issue is unavailable.");
    return found;
  };
  const decide = async (
    context: ApiContext,
    issueId: string,
    decision: (revision: number) => TriageDecision,
  ) => {
    const actor = cloudActorOf(context);
    const current = await runtime.planning.getIssue(actor, issueId);
    await runtime.triage.decide(
      actor,
      commandKey(context),
      current.id,
      decision(expectedRevision(context, current.revision)),
    );
    return respond(context, await runtime.planning.getIssue(actor, current.id));
  };
  const relationOf = async (
    actor: CloudActor,
    issueId: string,
    relationId: string,
  ) =>
    (await runtime.relations.list(actor, issueId)).find(
      (relation) => relation.id === relationId,
    )!;
  return implement(issuesContract)
    .$context<ApiContext>()
    .router({
      search: api.search.handler(async ({ input, context }) => {
        const scope = issueScopes[input.scope ?? "all"];
        const position = cursorPosition(input.cursor);
        const rows = await runtime.planning.listIssueSummaries(
          cloudActorOf(context),
          {
            states: scope.states,
            assignedToActor: scope.assignedToActor,
            ...(input.teamId ? { teamId: input.teamId } : {}),
            ...(input.filter
              ? decodeIssueFilter(input.filter)
              : { conditions: [], groups: [] }),
            ...(input.query ? { query: input.query } : {}),
            archived: input.archived ?? false,
            ...(input.sort
              ? {
                  sort: input.sort.replace(/^-/, "") as IssueSort,
                  reversed: input.sort.startsWith("-"),
                }
              : {}),
            offset: position,
          },
          input.limit + 1,
        );
        return pageAfter(rows.map(view), position, input.limit);
      }),
      get: api.get.handler(async ({ input, context }) =>
        respond(context, await resolve(cloudActorOf(context), input.issueId)),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { parentId, ...issue } = input;
        const { id } = parentId
          ? await runtime.relations.createChild(
              actor,
              commandKey(context),
              parentId,
              {
                parentRevision: (
                  await runtime.planning.getIssue(actor, parentId)
                ).revision,
                issue,
              },
            )
          : await runtime.planning.createIssue(
              actor,
              commandKey(context),
              issue,
            );
        if (issue.aiAssigned) runtime.autopilot.loop.wake();
        setLocation(context, `/api/v1/issues/${id}`);
        return respond(context, await runtime.planning.getIssue(actor, id));
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { issueId, ...changes } = input;
        const current = await runtime.planning.getIssue(actor, issueId);
        await runtime.issueChanges.apply(actor, commandKey(context), {
          issues: [
            {
              id: current.id,
              revision: expectedRevision(context, current.revision),
            },
          ],
          changes: changes as IssueChangeSet,
        });
        if (changes.aiAssigned) runtime.autopilot.loop.wake();
        return respond(
          context,
          await runtime.planning.getIssue(actor, current.id),
        );
      }),
      updateMany: api.updateMany.handler(async ({ input, context }) => {
        const result = await runtime.issueChanges.apply(
          cloudActorOf(context),
          commandKey(context),
          {
            issues: input.issueIds.map((id) => ({ id })),
            changes: input.changes as IssueChangeSet,
          },
        );
        if (input.changes.aiAssigned) runtime.autopilot.loop.wake();
        return { updated: result.updated };
      }),
      listHistory: api.listHistory.handler(async ({ input, context }) =>
        pageOfList(
          await runtime.planning.history(cloudActorOf(context), input.issueId),
          input,
        ),
      ),
      listTriage: api.listTriage.handler(async ({ input, context }) =>
        pageOfList(
          (
            await runtime.triage.list(
              cloudActorOf(context),
              input.teamId ?? null,
            )
          ).map(view),
          input,
        ),
      ),
      countTriage: api.countTriage.handler(async ({ context }) => ({
        teams: Object.entries(
          await runtime.triage.counts(cloudActorOf(context)),
        ).map(([teamId, count]) => ({ teamId, count })),
      })),
      acceptTriage: api.acceptTriage.handler(({ input, context }) =>
        decide(context, input.issueId, (revision) => ({
          decision: "accept",
          revision,
          status: input.status,
        })),
      ),
      declineTriage: api.declineTriage.handler(({ input, context }) =>
        decide(context, input.issueId, (revision) => ({
          decision: "decline",
          revision,
          reason: input.reason,
        })),
      ),
      markDuplicate: api.markDuplicate.handler(({ input, context }) =>
        decide(context, input.issueId, (revision) => ({
          decision: "duplicate",
          revision,
          duplicateOfId: input.duplicateOfId,
        })),
      ),
      listRelations: api.listRelations.handler(async ({ input, context }) =>
        pageOfList(
          await runtime.relations.list(cloudActorOf(context), input.issueId),
          input,
        ),
      ),
      addRelation: api.addRelation.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const [source, target] = await Promise.all([
          runtime.planning.getIssue(actor, input.issueId),
          runtime.planning.getIssue(actor, input.targetId),
        ]);
        const { id } = await runtime.relations.add(
          actor,
          commandKey(context),
          source.id,
          {
            kind: input.kind,
            targetId: target.id,
            sourceRevision: expectedRevision(context, source.revision),
            targetRevision: target.revision,
          },
        );
        setLocation(context, `/api/v1/issues/${source.id}/relations/${id}`);
        return relationOf(actor, source.id, id);
      }),
      removeRelation: api.removeRelation.handler(async ({ input, context }) => {
        await runtime.relations.remove(
          cloudActorOf(context),
          commandKey(context),
          input.issueId,
          input.relationId,
        );
      }),
      getSubscription: api.getSubscription.handler(({ input, context }) =>
        runtime.subscriptions.get(cloudActorOf(context), input.issueId),
      ),
      setSubscription: api.setSubscription.handler(({ input, context }) =>
        runtime.subscriptions.set(
          cloudActorOf(context),
          input.issueId,
          input.subscribed,
        ),
      ),
    });
}
