import { implement } from "@orpc/server";
import { guard, type ApiContext } from "@pureportal/api";
import { aiContract } from "../../contract/ai";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function aiRouter(runtime: CloudRuntime) {
  const api = implement(aiContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  return implement(aiContract)
    .$context<ApiContext>()
    .router({
      listModels: api.listModels.handler(async ({ input, context }) => {
        const { providers } = await runtime.aiProviders.list(
          cloudActorOf(context),
        );
        return pageOfList(
          providers.flatMap((provider) =>
            provider.models.map((model) => ({
              providerId: provider.id,
              providerName: provider.name,
              model,
            })),
          ),
          input,
        );
      }),
      getBudget: api.getBudget.handler(({ input, context }) =>
        runtime.chat.store.budget(cloudActorOf(context), input.providerId),
      ),
    });
}
