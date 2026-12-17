import { implement } from "@orpc/server";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import { teamsContract } from "../../contract/teams";
import type { CloudActor, CloudTeam } from "../../lib/cloud-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";
import { teamView, teamWorkflowView } from "../views/teams";

export function teamsRouter(runtime: CloudRuntime) {
  const api = implement(teamsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const respond = (context: ApiContext, team: CloudTeam) => {
    setEtag(context, revisionEtag(team.revision));
    return teamView(runtime.origin, team);
  };
  const workflow = async (
    context: ApiContext,
    actor: CloudActor,
    teamId: string,
  ) => {
    const current = await runtime.workflows.get(actor, teamId);
    setEtag(context, revisionEtag(current.revision));
    return teamWorkflowView(current);
  };
  return implement(teamsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.planning.teams(cloudActorOf(context))).map((team) =>
            teamView(runtime.origin, team),
          ),
          input,
        ),
      ),
      get: api.get.handler(async ({ input, context }) =>
        respond(
          context,
          await runtime.planning.team(cloudActorOf(context), input.teamId),
        ),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { id } = await runtime.planning.createTeam(
          actor,
          commandKey(context),
          {
            name: input.title,
            key: input.key,
            visibility: input.visibility,
            estimateScale: input.estimateScale,
            parentId: input.parentId,
          },
        );
        setLocation(context, `/api/v1/teams/${id}`);
        return respond(context, await runtime.planning.team(actor, id));
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.planning.team(actor, input.teamId);
        await runtime.administration.updateTeam(
          actor,
          commandKey(context),
          current.id,
          {
            revision: expectedRevision(context, current.revision),
            name: input.title ?? current.name,
            visibility: input.visibility ?? current.visibility,
            parentId:
              input.parentId === undefined ? current.parentId : input.parentId,
            memberIds:
              input.memberIds ??
              (await runtime.administration.teamMembers(actor, current.id)),
          },
        );
        return respond(context, await runtime.planning.team(actor, current.id));
      }),
      setEstimateScale: api.setEstimateScale.handler(
        async ({ input, context }) => {
          const actor = cloudActorOf(context);
          const current = await runtime.planning.team(actor, input.teamId);
          await runtime.planning.updateScale(
            actor,
            commandKey(context),
            current.id,
            expectedRevision(context, current.revision),
            input.estimateScale,
          );
          return respond(
            context,
            await runtime.planning.team(actor, current.id),
          );
        },
      ),
      listMembers: api.listMembers.handler(async ({ input, context }) =>
        pageOfList(
          (
            await runtime.teamHomes.get(cloudActorOf(context), input.teamId)
          ).memberIds.map((userId) => ({ userId })),
          input,
        ),
      ),
      getWorkflow: api.getWorkflow.handler(async ({ input, context }) =>
        workflow(context, cloudActorOf(context), input.teamId),
      ),
      previewWorkflow: api.previewWorkflow.handler(
        async ({ input, context }) => {
          const actor = cloudActorOf(context);
          const current = await runtime.workflows.get(actor, input.teamId);
          return runtime.workflows.preview(actor, input.teamId, {
            revision: expectedRevision(context, current.revision),
            defaultStatusId: input.defaultStatusId,
            statuses: input.statuses,
          });
        },
      ),
      updateWorkflow: api.updateWorkflow.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.workflows.get(actor, input.teamId);
        await runtime.workflows.update(
          actor,
          commandKey(context),
          input.teamId,
          {
            definition: {
              revision: expectedRevision(context, current.revision),
              defaultStatusId: input.defaultStatusId,
              statuses: input.statuses,
            },
            impactDigest: input.impactDigest,
          },
        );
        return workflow(context, actor, input.teamId);
      }),
      listResources: api.listResources.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.teamHomes.get(cloudActorOf(context), input.teamId))
            .resources,
          input,
        ),
      ),
      addResource: api.addResource.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { id } = await runtime.teamHomes.addResource(
          actor,
          commandKey(context),
          input.teamId,
          { title: input.title, url: input.url },
        );
        const added = (
          await runtime.teamHomes.get(actor, input.teamId)
        ).resources.find((resource) => resource.id === id)!;
        setLocation(context, `/api/v1/teams/${input.teamId}/resources/${id}`);
        return added;
      }),
      removeResource: api.removeResource.handler(async ({ input, context }) => {
        await runtime.teamHomes.removeResource(
          cloudActorOf(context),
          input.teamId,
          input.resourceId,
        );
      }),
    });
}
