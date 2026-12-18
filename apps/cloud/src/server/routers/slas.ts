import { implement } from "@orpc/server";
import { guard, setLocation, type ApiContext } from "@pureportal/api";
import { slasContract } from "../../contract/slas";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors, commandKey } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function slasRouter(runtime: CloudRuntime) {
  const api = implement(slasContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const slas = runtime.slas.service;
  return implement(slasContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (await slas.list(cloudActorOf(context))).filter(
            (policy) => !input.teamId || policy.teamId === input.teamId,
          ),
          input,
        ),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const { policy } = await slas.create(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/sla-policies/${policy.id}`);
        return policy;
      }),
      update: api.update.handler(({ input, context }) =>
        slas.update(cloudActorOf(context), input.policyId, input.hours),
      ),
      delete: api.delete.handler(async ({ input, context }) => {
        await slas.remove(cloudActorOf(context), input.policyId);
      }),
    });
}
