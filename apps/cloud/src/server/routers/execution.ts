import { implement } from "@orpc/server";
import {
  ApiError,
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import {
  executionProfileInputSchema,
  executionProfileUpdateSchema,
} from "@machdoch/fleet-protocol/cloud-execution";
import { executionContract } from "../../contract/execution";
import type { CloudActor } from "../../lib/cloud-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function executionRouter(runtime: CloudRuntime) {
  const api = implement(executionContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { profiles, workers, runs, artifacts, sandbox } = runtime.execution;
  const profileOf = async (actor: CloudActor, id: string) => {
    const profile = (await profiles.list(actor)).find(
      (entry) => entry.id === id,
    );
    if (!profile)
      throw new ApiError("not_found", "This execution profile does not exist.");
    return profile;
  };
  const delivered = (result: { id: string }) => {
    runtime.autopilot.loop.wake();
    return result;
  };
  return implement(executionContract)
    .$context<ApiContext>()
    .router({
      listProfiles: api.listProfiles.handler(async ({ input, context }) =>
        pageOfList(
          await profiles.list(cloudActorOf(context), input.projectId),
          input,
        ),
      ),
      getProfile: api.getProfile.handler(async ({ input, context }) => {
        const profile = await profileOf(cloudActorOf(context), input.profileId);
        setEtag(context, revisionEtag(profile.revision));
        return profile;
      }),
      listProfileRevisions: api.listProfileRevisions.handler(
        async ({ input, context }) =>
          pageOfList(
            await profiles.revisions(cloudActorOf(context), input.profileId),
            input,
          ),
      ),
      createProfile: api.createProfile.handler(async ({ input, context }) => {
        const created = await profiles.create(
          cloudActorOf(context),
          commandKey(context),
          executionProfileInputSchema.parse(input),
        );
        setLocation(context, `/api/v1/execution-profiles/${created.id}`);
        return created;
      }),
      updateProfile: api.updateProfile.handler(
        async ({ input: { profileId, ...definition }, context }) => {
          const actor = cloudActorOf(context);
          const current = await profileOf(actor, profileId);
          await profiles.update(
            actor,
            commandKey(context),
            profileId,
            executionProfileUpdateSchema.parse({
              ...definition,
              revision: expectedRevision(context, current.revision),
            }),
          );
          const updated = await profileOf(actor, profileId);
          setEtag(context, revisionEtag(updated.revision));
          return updated;
        },
      ),
      listWorkers: api.listWorkers.handler(async ({ input, context }) =>
        pageOfList(
          await workers.list(cloudActorOf(context), input.profileId),
          input,
        ),
      ),
      registerWorker: api.registerWorker.handler(({ input, context }) =>
        workers.register(cloudActorOf(context), input.profileId, input.name),
      ),
      rotateWorker: api.rotateWorker.handler(({ input, context }) =>
        workers.rotate(cloudActorOf(context), input.workerId),
      ),
      revokeWorker: api.revokeWorker.handler(({ input, context }) =>
        workers.revoke(
          cloudActorOf(context),
          commandKey(context),
          input.workerId,
        ),
      ),
      listRepositories: api.listRepositories.handler(
        async ({ input, context }) =>
          pageOfList(await profiles.repositories(cloudActorOf(context)), input),
      ),
      detectChecks: api.detectChecks.handler(async ({ input, context }) => ({
        checks: await profiles.detectChecks(
          cloudActorOf(context),
          input.repository,
          input.branch ?? null,
        ),
      })),
      getSandbox: api.getSandbox.handler(async ({ context }) => ({
        sandbox: await sandbox.read(cloudActorOf(context)),
      })),
      listRuns: api.listRuns.handler(async ({ input, context }) =>
        pageOfList(
          await runs.list(cloudActorOf(context), input.issueId),
          input,
        ),
      ),
      getRun: api.getRun.handler(async ({ input, context }) => {
        const detail = await runs.get(cloudActorOf(context), input.runId);
        setEtag(context, revisionEtag(detail.revision));
        return detail;
      }),
      getRunChanges: api.getRunChanges.handler(({ input, context }) =>
        runs.changes(cloudActorOf(context), input.runId),
      ),
      getArtifactPreview: api.getArtifactPreview.handler(({ input, context }) =>
        artifacts.preview(cloudActorOf(context), input.runId, input.artifactId),
      ),
      createRun: api.createRun.handler(async ({ input, context }) => {
        const created = await runs.create(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/runs/${created.id}`);
        return created;
      }),
      cancelRun: api.cancelRun.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        return runs.cancel(
          actor,
          commandKey(context),
          input.runId,
          expectedRevision(
            context,
            (await runs.get(actor, input.runId)).revision,
          ),
        );
      }),
      mergeRun: api.mergeRun.handler(async ({ input, context }) =>
        delivered(await runs.merge(cloudActorOf(context), input.runId)),
      ),
      publishRun: api.publishRun.handler(async ({ input, context }) =>
        delivered(await runs.retryDelivery(cloudActorOf(context), input.runId)),
      ),
    });
}
