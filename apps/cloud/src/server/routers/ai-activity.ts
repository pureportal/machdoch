import { implement } from "@orpc/server";
import { guard, type ApiContext } from "@pureportal/api";
import { aiActivityContract } from "../../contract/ai-activity";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
} from "../pureportal/context";

export function aiActivityRouter(runtime: CloudRuntime) {
  const api = implement(aiActivityContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { feed, mimorii } = runtime.activity;
  const revisionOf = async (context: ApiContext) =>
    expectedRevision(
      context,
      (await mimorii.get(cloudActorOf(context))).settings?.revision ?? 0,
    );
  return implement(aiActivityContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(({ input, context }) =>
        feed.list(cloudActorOf(context), input),
      ),
      getMimorii: api.getMimorii.handler(({ context }) =>
        mimorii.get(cloudActorOf(context)),
      ),
      updateMimorii: api.updateMimorii.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await mimorii.save(actor, commandKey(context), {
          ...input,
          revision: await revisionOf(context),
        });
        return mimorii.get(actor);
      }),
      disconnectMimorii: api.disconnectMimorii.handler(async ({ context }) => {
        await mimorii.remove(cloudActorOf(context), await revisionOf(context));
      }),
      checkMimorii: api.checkMimorii.handler(({ context }) =>
        mimorii.test(cloudActorOf(context)),
      ),
    });
}
