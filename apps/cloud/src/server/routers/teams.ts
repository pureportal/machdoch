import { implement } from "@orpc/server";
import {
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import { teamsContract } from "../../contract/teams";
import {
  defaultEstimateScale,
  type CloudActor,
  type CloudTeamRecord,
} from "../../lib/cloud-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";
import { teamView } from "../views/teams";

export function teamsRouter(runtime: CloudRuntime) {
  const api = implement(teamsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);

  function respond(context: ApiContext, team: CloudTeamRecord) {
    setEtag(context, revisionEtag(team.revision));
    return teamView(runtime.origin, team);
  }

  async function members(actor: CloudActor, teamId: string) {
    return {
      memberIds: await runtime.administration.teamMembers(actor, teamId),
    };
  }

  return implement(teamsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.planning.listTeams(cloudActorOf(context))).map(
            (team) => teamView(runtime.origin, team),
          ),
          input,
        ),
      ),
      get: api.get.handler(async ({ input, context }) =>
        respond(
          context,
          await runtime.planning.getTeam(cloudActorOf(context), input.teamId),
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
            estimateScale: input.estimateScale ?? defaultEstimateScale,
            parentId: input.parentId,
          },
        );
        setLocation(context, `/api/v1/teams/${id}`);
        return respond(context, await runtime.planning.getTeam(actor, id));
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.planning.getTeam(actor, input.teamId);
        await runtime.administration.updateTeam(
          actor,
          commandKey(context),
          current.id,
          {
            name: input.title ?? current.name,
            visibility: input.visibility ?? current.visibility,
            parentId:
              input.parentId === undefined ? current.parentId : input.parentId,
            memberIds: (await members(actor, current.id)).memberIds,
            revision: expectedRevision(context, current.revision),
          },
        );
        return respond(
          context,
          await runtime.planning.getTeam(actor, current.id),
        );
      }),
      setEstimateScale: api.setEstimateScale.handler(
        async ({ input, context }) => {
          const actor = cloudActorOf(context);
          const current = await runtime.planning.getTeam(actor, input.teamId);
          await runtime.planning.updateScale(
            actor,
            commandKey(context),
            current.id,
            current.scaleRevision,
            input.estimateScale,
          );
          return respond(
            context,
            await runtime.planning.getTeam(actor, current.id),
          );
        },
      ),
      members: api.members.handler(async ({ input, context }) =>
        members(cloudActorOf(context), input.teamId),
      ),
      setMembers: api.setMembers.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.planning.getTeam(actor, input.teamId);
        await runtime.administration.updateTeam(
          actor,
          commandKey(context),
          current.id,
          {
            name: current.name,
            visibility: current.visibility,
            parentId: current.parentId,
            memberIds: input.memberIds,
            revision: expectedRevision(context, current.revision),
          },
        );
        return members(actor, current.id);
      }),
    });
}
