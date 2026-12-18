import { implement } from "@orpc/server";
import { noRevisionChange } from "@machdoch/fleet-protocol/cloud-execution";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import { automationsContract } from "../../contract/automations";
import { automationInputSchema } from "../../lib/cloud-automation-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function automationsRouter(runtime: CloudRuntime) {
  const api = implement(automationsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const automations = runtime.automations.service;
  const read = async (context: ApiContext, automationId: string) => {
    const automation = await automations.get(
      cloudActorOf(context),
      automationId,
    );
    setEtag(context, revisionEtag(automation.revision));
    return automation;
  };
  const setEnabled =
    (enabled: boolean) =>
    async ({
      input,
      context,
    }: {
      input: { automationId: string };
      context: ApiContext;
    }) => {
      const current = await read(context, input.automationId);
      await automations.setEnabled(
        cloudActorOf(context),
        commandKey(context),
        input.automationId,
        { revision: expectedRevision(context, current.revision), enabled },
      );
      return read(context, input.automationId);
    };
  return implement(automationsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          await automations.list(cloudActorOf(context), {
            ...(input.teamId ? { teamId: input.teamId } : {}),
          }),
          input,
        ),
      ),
      listManual: api.listManual.handler(async ({ input, context }) =>
        pageOfList(
          await automations.forIssue(cloudActorOf(context), input.issueId),
          input,
        ),
      ),
      get: api.get.handler(({ input, context }) =>
        read(context, input.automationId),
      ),
      listRuns: api.listRuns.handler(async ({ input, context }) =>
        pageOfList(
          await automations.runs(cloudActorOf(context), {
            ...(input.automationId ? { automationId: input.automationId } : {}),
            ...(input.issueId ? { issueId: input.issueId } : {}),
          }),
          input,
        ),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const { id, webhookUrl } = await automations.create(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/automations/${id}`);
        return { ...(await read(context, id)), webhookUrl };
      }),
      update: api.update.handler(
        async ({ input: { automationId, change, ...input }, context }) => {
          const current = await read(context, automationId);
          const { webhookUrl } = await automations.update(
            cloudActorOf(context),
            commandKey(context),
            automationId,
            {
              revision: expectedRevision(context, current.revision),
              automation: automationInputSchema.parse({
                name: input.name ?? current.name,
                teamId: current.teamId,
                trigger: input.trigger ?? current.trigger,
                conditions: input.conditions ?? current.conditions,
                actions: input.actions ?? current.actions,
                dailyLimit: input.dailyLimit ?? current.dailyLimit,
              }),
              change: change ?? noRevisionChange,
            },
          );
          return { ...(await read(context, automationId)), webhookUrl };
        },
      ),
      enable: api.enable.handler(setEnabled(true)),
      disable: api.disable.handler(setEnabled(false)),
      remove: api.remove.handler(async ({ input, context }) => {
        await automations.remove(cloudActorOf(context), input.automationId);
      }),
      rotateWebhook: api.rotateWebhook.handler(async ({ input, context }) => {
        const { webhookUrl } = await automations.rotateWebhook(
          cloudActorOf(context),
          input.automationId,
        );
        return { webhookUrl };
      }),
      run: api.run.handler(({ input, context }) =>
        automations.run(
          cloudActorOf(context),
          commandKey(context),
          input.automationId,
          {
            issueId: input.issueId,
          },
        ),
      ),
    });
}
