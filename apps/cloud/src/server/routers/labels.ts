import { implement } from "@orpc/server";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import { labelsContract } from "../../contract/labels";
import type { CloudActor } from "../../lib/cloud-contract";
import type { CloudLabelRecord } from "../../lib/cloud-label-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";
import { labelView } from "../views/labels";

export function labelsRouter(runtime: CloudRuntime) {
  const api = implement(labelsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const view = (label: CloudLabelRecord) => labelView(runtime.origin, label);
  const issueLabels = async (
    context: ApiContext,
    actor: CloudActor,
    issueId: string,
  ) => {
    const current = await runtime.labels.getIssue(actor, issueId);
    setEtag(context, revisionEtag(current.revision));
    return { issueId, labels: current.labels.map(view) };
  };
  return implement(labelsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.labels.list(cloudActorOf(context), input.teamId)).map(
            view,
          ),
          input,
        ),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { id } = await runtime.labels.create(
          actor,
          commandKey(context),
          input.teamId,
          { name: input.title, color: input.color },
        );
        const created = await runtime.labels.get(actor, id);
        setLocation(context, `/api/v1/labels/${id}`);
        setEtag(context, revisionEtag(created.revision));
        return view(created);
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.labels.get(actor, input.labelId);
        await runtime.labels.update(actor, commandKey(context), current.id, {
          name: input.title ?? current.name,
          color: input.color ?? current.color,
          archived: input.archived ?? current.archived,
          revision: expectedRevision(context, current.revision),
        });
        const updated = await runtime.labels.get(actor, current.id);
        setEtag(context, revisionEtag(updated.revision));
        return view(updated);
      }),
      getIssueLabels: api.getIssueLabels.handler(async ({ input, context }) =>
        issueLabels(context, cloudActorOf(context), input.issueId),
      ),
      setIssueLabels: api.setIssueLabels.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { revision } = await runtime.labels.getIssue(
          actor,
          input.issueId,
        );
        await runtime.labels.setIssue(
          actor,
          commandKey(context),
          input.issueId,
          {
            labelIds: input.labelIds,
            revision: expectedRevision(context, revision),
          },
        );
        return issueLabels(context, actor, input.issueId);
      }),
    });
}
