import { implement } from "@orpc/server";
import { providerInputSchema } from "@machdoch/fleet-protocol/cloud-providers";
import { guard, setLocation, type ApiContext } from "@pureportal/api";
import { aiContract } from "../../contract/ai";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function aiRouter(runtime: CloudRuntime) {
  const api = implement(aiContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const providers = runtime.aiProviders;
  const logins = runtime.cliLogins;
  return implement(aiContract)
    .$context<ApiContext>()
    .router({
      listModels: api.listModels.handler(async ({ input, context }) => {
        const { providers: enabled } = await providers.list(
          cloudActorOf(context),
        );
        return pageOfList(
          enabled.flatMap((provider) =>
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
      getProviders: api.getProviders.handler(({ input, context }) =>
        providers.list(cloudActorOf(context), input.view === "manage"),
      ),
      createProvider: api.createProvider.handler(async ({ input, context }) => {
        const created = await providers.create(
          cloudActorOf(context),
          commandKey(context),
          providerInputSchema.parse(input),
        );
        setLocation(context, `/api/v1/ai-providers/${created.id}`);
        return created;
      }),
      updateProvider: api.updateProvider.handler(
        async ({ input: { providerId, ...input }, context }) => {
          const actor = cloudActorOf(context);
          const current = await providers.get(actor, providerId);
          return providers.update(actor, commandKey(context), providerId, {
            ...input,
            revision: expectedRevision(context, current.revision),
          });
        },
      ),
      getProviderLogin: api.getProviderLogin.handler(({ input, context }) =>
        logins.get(cloudActorOf(context), input.providerId),
      ),
      startProviderLogin: api.startProviderLogin.handler(({ input, context }) =>
        logins.start(cloudActorOf(context), input.providerId),
      ),
      submitProviderLoginCode: api.submitProviderLoginCode.handler(
        ({ input, context }) =>
          logins.submitCode(
            cloudActorOf(context),
            input.providerId,
            input.code,
          ),
      ),
      cancelProviderLogin: api.cancelProviderLogin.handler(
        ({ input, context }) =>
          logins.cancel(cloudActorOf(context), input.providerId),
      ),
    });
}
