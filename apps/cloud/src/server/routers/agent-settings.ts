import { implement } from "@orpc/server";
import { guard, setLocation, type ApiContext } from "@pureportal/api";
import { agentSettingsContract } from "../../contract/agent-settings";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors, commandKey } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function agentSettingsRouter(runtime: CloudRuntime) {
  const api = implement(agentSettingsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const personalization = runtime.chat.personalization;
  return implement(agentSettingsContract)
    .$context<ApiContext>()
    .router({
      listConnectors: api.listConnectors.handler(async ({ input, context }) =>
        pageOfList(
          (await personalization.get(cloudActorOf(context))).connectors,
          input,
        ),
      ),
      addConnector: api.addConnector.handler(async ({ input, context }) => {
        const connector = await personalization.addConnector(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/agent-connectors/${connector.id}`);
        return connector;
      }),
      removeConnector: api.removeConnector.handler(
        async ({ input, context }) => {
          await personalization.removeConnector(
            cloudActorOf(context),
            commandKey(context),
            input.connectorId,
          );
        },
      ),
      getRepositories: api.getRepositories.handler(async ({ context }) => ({
        repositoryIds: (await personalization.get(cloudActorOf(context)))
          .repositoryIds,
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
