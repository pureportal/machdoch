import { implement } from "@orpc/server";
import { guard, type ApiContext } from "@pureportal/api";
import { agentSettingsContract } from "../../contract/agent-settings";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors, commandKey } from "../pureportal/context";

export function agentSettingsRouter(runtime: CloudRuntime) {
  const api = implement(agentSettingsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const personalization = runtime.chat.personalization;
  return implement(agentSettingsContract)
    .$context<ApiContext>()
    .router({
      getRepositories: api.getRepositories.handler(async ({ context }) => ({
        repositoryIds: await personalization.repositoryIds(
          cloudActorOf(context),
        ),
      })),
      updateRepositories: api.updateRepositories.handler(({ input, context }) =>
        personalization.setRepositories(
          cloudActorOf(context),
          commandKey(context),
          input.repositoryIds,
        ),
      ),
    });
}
