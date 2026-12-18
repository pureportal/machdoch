import { implement } from "@orpc/server";
import { guard, type ApiContext } from "@pureportal/api";
import { preferencesContract } from "../../contract/preferences";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors, commandKey } from "../pureportal/context";

const userKeys = {
  reviewDiffLayout: "review.diffLayout",
  reviewShowWhitespace: "review.showWhitespace",
  agentInstructions: "agent.instructions",
  agentModel: "agent.model",
  agentHarness: "agent.harness",
  agentPlacement: "agent.placement",
} as const;
const organizationKeys = {
  agentInstructions: "agent.instructions",
  projectUpdateCadence: "projects.updateCadence",
} as const;
const teamKeys = { agentInstructions: "agent.instructions" } as const;

type KeyMap = Record<string, string>;

function stored(keys: KeyMap, values: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).flatMap(([field, value]) =>
      value === undefined || !Object.hasOwn(keys, field)
        ? []
        : [[keys[field]!, value]],
    ),
  );
}

function fields<Fields>(keys: KeyMap, settings: object): Fields {
  const values = settings as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(keys).flatMap(([field, key]) =>
      Object.hasOwn(values, key) ? [[field, values[key]]] : [],
    ),
  ) as Fields;
}

export function preferencesRouter(runtime: CloudRuntime) {
  const api = implement(preferencesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  return implement(preferencesContract)
    .$context<ApiContext>()
    .router({
      getMine: api.getMine.handler(async ({ context }) =>
        fields(
          userKeys,
          await runtime.settings.personal(cloudActorOf(context)),
        ),
      ),
      updateMine: api.updateMine.handler(async ({ input, context }) =>
        fields(
          userKeys,
          await runtime.settings.updatePersonal(
            cloudActorOf(context),
            commandKey(context),
            stored(userKeys, input),
          ),
        ),
      ),
      getOrganization: api.getOrganization.handler(async ({ context }) =>
        fields(
          organizationKeys,
          await runtime.settings.organization(cloudActorOf(context)),
        ),
      ),
      updateOrganization: api.updateOrganization.handler(
        async ({ input, context }) =>
          fields(
            organizationKeys,
            await runtime.settings.updateOrganization(
              cloudActorOf(context),
              commandKey(context),
              stored(organizationKeys, input),
            ),
          ),
      ),
      getTeam: api.getTeam.handler(async ({ input, context }) =>
        fields(
          teamKeys,
          await runtime.settings.team(cloudActorOf(context), input.teamId),
        ),
      ),
      updateTeam: api.updateTeam.handler(async ({ input, context }) => {
        const { teamId, ...values } = input;
        return fields(
          teamKeys,
          await runtime.settings.updateTeam(
            cloudActorOf(context),
            commandKey(context),
            teamId,
            stored(teamKeys, values),
          ),
        );
      }),
      getSidebar: api.getSidebar.handler(({ context }) =>
        runtime.sidebar.get(cloudActorOf(context)),
      ),
      updateSidebar: api.updateSidebar.handler(({ input, context }) =>
        runtime.sidebar.update(
          cloudActorOf(context),
          commandKey(context),
          input,
        ),
      ),
    });
}
