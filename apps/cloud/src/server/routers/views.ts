import { implement } from "@orpc/server";
import { guard, setLocation, type ApiContext } from "@pureportal/api";
import { viewsContract } from "../../contract/views";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors, commandKey } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";
import { savedViewView } from "../views/saved-views";

export function viewsRouter(runtime: CloudRuntime) {
  const api = implement(viewsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { origin } = runtime;
  return implement(viewsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.views.list(cloudActorOf(context)))
            .filter(
              (view) =>
                (!input.scope || view.scope === input.scope) &&
                (!input.teamId || view.teamId === input.teamId),
            )
            .map((view) => savedViewView(origin, view)),
          input,
        ),
      ),
      get: api.get.handler(async ({ input, context }) =>
        savedViewView(
          origin,
          await runtime.views.get(cloudActorOf(context), input.viewId),
        ),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { title, ...fields } = input;
        const { id } = await runtime.views.create(actor, commandKey(context), {
          ...fields,
          name: title,
        });
        setLocation(context, `/api/v1/views/${id}`);
        return savedViewView(origin, await runtime.views.get(actor, id));
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.views.get(actor, input.viewId);
        const scope = input.scope ?? current.scope;
        await runtime.views.update(actor, commandKey(context), current.id, {
          name: input.title ?? current.name,
          description: input.description ?? current.description,
          icon: input.icon ?? current.icon,
          scope,
          teamId:
            input.teamId === undefined
              ? scope === "team"
                ? current.teamId
                : null
              : input.teamId,
          filters: input.filters ?? current.filters,
        });
        return savedViewView(
          origin,
          await runtime.views.get(actor, current.id),
        );
      }),
      delete: api.delete.handler(async ({ input, context }) => {
        await runtime.views.remove(cloudActorOf(context), input.viewId);
      }),
      listPinned: api.listPinned.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.views.pinned(cloudActorOf(context), input.teamId)).map(
            (view) => savedViewView(origin, view),
          ),
          input,
        ),
      ),
      setPinned: api.setPinned.handler(({ input, context }) =>
        runtime.views.pin(
          cloudActorOf(context),
          commandKey(context),
          input.teamId,
          input.viewIds,
        ),
      ),
      listFavorites: api.listFavorites.handler(async ({ input, context }) =>
        pageOfList(await runtime.favorites.list(cloudActorOf(context)), input),
      ),
      addFavorite: api.addFavorite.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await runtime.favorites.set(actor, { ...input, favorite: true });
        return (await runtime.favorites.list(actor)).find(
          (entry) => entry.kind === input.kind && entry.id === input.id,
        )!;
      }),
      removeFavorite: api.removeFavorite.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const entry = (await runtime.favorites.list(actor)).find(
          (candidate) => candidate.id === input.favoriteId,
        );
        if (entry)
          await runtime.favorites.set(actor, { ...entry, favorite: false });
      }),
    });
}
