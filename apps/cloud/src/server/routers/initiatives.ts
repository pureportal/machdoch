import { implement } from "@orpc/server";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import { initiativesContract } from "../../contract/initiatives";
import type { CloudInitiative } from "../../lib/cloud-initiative-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";
import { initiativeView } from "../views/initiatives";

export function initiativesRouter(runtime: CloudRuntime) {
  const api = implement(initiativesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { origin } = runtime;
  const respond = (context: ApiContext, initiative: CloudInitiative) => {
    setEtag(context, revisionEtag(initiative.revision));
    return initiativeView(origin, initiative);
  };
  return implement(initiativesContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.initiatives.list(cloudActorOf(context)))
            .filter(
              (initiative) =>
                !input.status || initiative.status === input.status,
            )
            .map((initiative) => initiativeView(origin, initiative)),
          input,
        ),
      ),
      get: api.get.handler(async ({ input, context }) =>
        respond(
          context,
          await runtime.initiatives.get(
            cloudActorOf(context),
            input.initiativeId,
          ),
        ),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { title, ...fields } = input;
        const { id } = await runtime.initiatives.create(
          actor,
          commandKey(context),
          { ...fields, name: title },
        );
        setLocation(context, `/api/v1/initiatives/${id}`);
        return respond(context, await runtime.initiatives.get(actor, id));
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.initiatives.get(
          actor,
          input.initiativeId,
        );
        await runtime.initiatives.update(
          actor,
          commandKey(context),
          current.id,
          {
            revision: expectedRevision(context, current.revision),
            name: input.title ?? current.name,
            description: input.description ?? current.description,
            status: input.status ?? current.status,
            ownerId:
              input.ownerId === undefined ? current.ownerId : input.ownerId,
            targetOn:
              input.targetOn === undefined ? current.targetOn : input.targetOn,
            projectIds: input.projectIds ?? current.projectIds,
          },
        );
        return respond(
          context,
          await runtime.initiatives.get(actor, current.id),
        );
      }),
    });
}
