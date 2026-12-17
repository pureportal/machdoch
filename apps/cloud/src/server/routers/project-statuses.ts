import { implement } from "@orpc/server";
import { ApiError, guard, type ApiContext } from "@pureportal/api";
import { projectStatusesContract } from "../../contract/project-statuses";
import type { CloudActor } from "../../lib/cloud-contract";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors, commandKey } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function projectStatusesRouter(runtime: CloudRuntime) {
  const api = implement(projectStatusesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const statuses = runtime.projectStatuses;
  const current = async (actor: CloudActor, statusId: string) => {
    const status = (await statuses.list(actor)).find(
      (entry) => entry.id === statusId,
    );
    if (!status)
      throw new ApiError("not_found", "Project status is unavailable.");
    return status;
  };
  return implement(projectStatusesContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(await statuses.list(cloudActorOf(context)), input),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const { status } = await statuses.create(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        return status;
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const status = await current(actor, input.statusId);
        return statuses.update(actor, status.id, {
          name: input.name ?? status.name,
          position: input.position ?? status.position,
        });
      }),
      delete: api.delete.handler(async ({ input, context }) => {
        await statuses.remove(
          cloudActorOf(context),
          input.statusId,
          input.replacementId,
        );
      }),
    });
}
