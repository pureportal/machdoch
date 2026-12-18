import { implement } from "@orpc/server";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import { releasePipelinesContract } from "../../contract/release-pipelines";
import { pipelineUpdateSchema } from "../../lib/cloud-release-pipeline-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function releasePipelinesRouter(runtime: CloudRuntime) {
  const api = implement(releasePipelinesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { pipelines, pipelineReleases, releases } = runtime.releases;
  const read = async (context: ApiContext, pipelineId: string) => {
    const pipeline = await pipelines.get(cloudActorOf(context), pipelineId);
    setEtag(context, revisionEtag(pipeline.revision));
    return pipeline;
  };
  const policy = async (context: ApiContext, teamId: string) => ({
    teamId,
    completeOnRelease: await pipelines.releasePolicy(
      cloudActorOf(context),
      teamId,
    ),
  });
  return implement(releasePipelinesContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          await pipelines.list(cloudActorOf(context), {
            query: input.query ?? "",
            archived: input.archived ?? false,
          }),
          input,
        ),
      ),
      get: api.get.handler(({ input, context }) =>
        read(context, input.pipelineId),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const { id, webhookToken } = await pipelines.create(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/release-pipelines/${id}`);
        return { ...(await read(context, id)), webhookToken };
      }),
      update: api.update.handler(
        async ({ input: { pipelineId, ...input }, context }) => {
          const current = await read(context, pipelineId);
          const { webhookToken } = await pipelines.update(
            cloudActorOf(context),
            commandKey(context),
            pipelineId,
            pipelineUpdateSchema.parse({
              name: current.name,
              teamIds: current.teams.map((team) => team.id),
              repositoryId: current.repositoryId,
              paths: current.paths,
              type: current.type,
              source: current.source,
              environments: current.environments,
              archived: current.archived,
              ...input,
              revision: expectedRevision(context, current.revision),
            }),
          );
          return { ...(await read(context, pipelineId)), webhookToken };
        },
      ),
      rotateWebhook: api.rotateWebhook.handler(async ({ input, context }) => {
        const { webhookToken } = await pipelines.rotateWebhook(
          cloudActorOf(context),
          input.pipelineId,
        );
        return { webhookToken };
      }),
      getDeployment: api.getDeployment.handler(({ input, context }) =>
        pipelineReleases.get(cloudActorOf(context), input.releaseId),
      ),
      addDeploymentIssue: api.addDeploymentIssue.handler(
        async ({ input, context }) => {
          await pipelineReleases.addIssue(
            cloudActorOf(context),
            input.releaseId,
            input.issueId,
          );
          return pipelineReleases.get(cloudActorOf(context), input.releaseId);
        },
      ),
      removeDeploymentIssue: api.removeDeploymentIssue.handler(
        async ({ input, context }) => {
          await pipelineReleases.removeIssue(
            cloudActorOf(context),
            input.releaseId,
            input.issueId,
          );
        },
      ),
      announceDeployment: api.announceDeployment.handler(
        async ({ input, context }) => {
          const { id } = await pipelineReleases.createLaunch(
            cloudActorOf(context),
            commandKey(context),
            input.releaseId,
            input.productId,
          );
          setLocation(context, `/api/v1/releases/${id}`);
          const release = await releases.get(cloudActorOf(context), id);
          setEtag(context, revisionEtag(release.revision));
          return release;
        },
      ),
      getPolicy: api.getPolicy.handler(({ input, context }) =>
        policy(context, input.teamId),
      ),
      updatePolicy: api.updatePolicy.handler(async ({ input, context }) => {
        await pipelines.setReleasePolicy(
          cloudActorOf(context),
          input.teamId,
          input.completeOnRelease,
        );
        return policy(context, input.teamId);
      }),
    });
}
