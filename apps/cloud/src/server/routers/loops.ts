import { implement } from "@orpc/server";
import { noRevisionChange } from "@machdoch/fleet-protocol/cloud-execution";
import {
  ApiError,
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import { loopsContract } from "../../contract/loops";
import type { LoopSource } from "../../lib/cloud-loop-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function loopsRouter(runtime: CloudRuntime) {
  const api = implement(loopsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { loops, sources } = runtime.automations;
  const read = async (context: ApiContext, loopId: string) => {
    const loop = await loops.get(cloudActorOf(context), loopId);
    setEtag(context, revisionEtag(loop.revision));
    return loop;
  };
  const revisionOf = async (context: ApiContext, loopId: string) =>
    expectedRevision(context, (await read(context, loopId)).revision);
  const setKilled =
    (killed: boolean) =>
    async ({
      input,
      context,
    }: {
      input: { loopId: string };
      context: ApiContext;
    }) =>
      loops.setKilled(
        cloudActorOf(context),
        commandKey(context),
        input.loopId,
        killed,
      );
  const sourceState = async (context: ApiContext, source: LoopSource) => {
    const state = (await sources.list(cloudActorOf(context))).find(
      (entry) => entry.source === source,
    );
    if (!state)
      throw new ApiError("not_found", "This event source is unavailable.");
    return state;
  };
  return implement(loopsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(await loops.list(cloudActorOf(context)), input),
      ),
      get: api.get.handler(({ input, context }) => read(context, input.loopId)),
      install: api.install.handler(async ({ input, context }) => {
        const loop = await loops.installTemplate(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/loops/${loop.id}`);
        return loop;
      }),
      updateConfig: api.updateConfig.handler(
        async ({ input: { loopId, config, change }, context }) =>
          loops.updateConfig(
            cloudActorOf(context),
            commandKey(context),
            loopId,
            {
              revision: await revisionOf(context, loopId),
              config,
              change: change ?? noRevisionChange,
            },
          ),
      ),
      setMemory: api.setMemory.handler(
        ({ input: { loopId, key, value }, context }) =>
          loops.setMemory(cloudActorOf(context), commandKey(context), loopId, {
            key,
            value,
          }),
      ),
      deleteMemory: api.deleteMemory.handler(async ({ input, context }) => {
        await loops.deleteMemory(
          cloudActorOf(context),
          commandKey(context),
          input.loopId,
          input.key,
        );
      }),
      saveLesson: api.saveLesson.handler(
        ({ input: { loopId, ...lesson }, context }) =>
          loops.saveLesson(
            cloudActorOf(context),
            commandKey(context),
            loopId,
            lesson,
          ),
      ),
      updateLesson: api.updateLesson.handler(
        ({ input: { loopId, lessonId, ...retirement }, context }) =>
          loops.retireLesson(
            cloudActorOf(context),
            commandKey(context),
            loopId,
            lessonId,
            retirement,
          ),
      ),
      startTrial: api.startTrial.handler(
        async ({ input: { loopId, ...trial }, context }) =>
          loops.startTrial(cloudActorOf(context), commandKey(context), loopId, {
            ...trial,
            revision: await revisionOf(context, loopId),
          }),
      ),
      decideTrial: api.decideTrial.handler(({ input, context }) =>
        loops.decideTrial(
          cloudActorOf(context),
          commandKey(context),
          input.loopId,
          input.trialId,
          input.state === "published",
        ),
      ),
      kill: api.kill.handler(setKilled(true)),
      revive: api.revive.handler(setKilled(false)),
      dryRun: api.dryRun.handler(({ input, context }) =>
        loops.dryRun(
          cloudActorOf(context),
          commandKey(context),
          input.loopId,
          input.runId,
        ),
      ),
      getRun: api.getRun.handler(({ input, context }) =>
        loops.runDetail(cloudActorOf(context), input.runId),
      ),
      approveRun: api.approveRun.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await loops.approve(actor, commandKey(context), input.runId);
        return loops.runDetail(actor, input.runId);
      }),
      answerRun: api.answerRun.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await loops.answer(
          actor,
          commandKey(context),
          input.runId,
          input.value,
        );
        return loops.runDetail(actor, input.runId);
      }),
      replayRun: api.replayRun.handler(({ input, context }) =>
        loops.replay(cloudActorOf(context), commandKey(context), input.runId),
      ),
      getSettings: api.getSettings.handler(async ({ context }) => {
        const settings = await loops.getSettings(cloudActorOf(context));
        setEtag(context, revisionEtag(settings.revision));
        return settings;
      }),
      updateSettings: api.updateSettings.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await loops.getSettings(actor);
        const settings = await loops.updateSettings(
          actor,
          commandKey(context),
          {
            revision: expectedRevision(context, current.revision),
            settings: input,
          },
        );
        setEtag(context, revisionEtag(settings.revision));
        return settings;
      }),
      listSources: api.listSources.handler(async ({ input, context }) =>
        pageOfList(await sources.list(cloudActorOf(context)), input),
      ),
      updateSource: api.updateSource.handler(async ({ input, context }) => {
        await sources.setEnabled(
          cloudActorOf(context),
          input.source,
          input.enabled,
        );
        return sourceState(context, input.source);
      }),
      rotateSourceSecret: api.rotateSourceSecret.handler(({ input, context }) =>
        sources.rotate(cloudActorOf(context), input.source),
      ),
      listDocuments: api.listDocuments.handler(async ({ input, context }) =>
        pageOfList(
          await loops.listDocuments(
            cloudActorOf(context),
            input.teamId ?? null,
          ),
          input,
        ),
      ),
      createDocument: api.createDocument.handler(async ({ input, context }) => {
        const document = await loops.createDocument(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/documents/${document.id}`);
        return document;
      }),
      getDocument: api.getDocument.handler(({ input, context }) =>
        loops.getDocument(cloudActorOf(context), input.documentId),
      ),
    });
}
