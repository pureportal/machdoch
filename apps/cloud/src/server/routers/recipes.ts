import { implement } from "@orpc/server";
import { guard, type ApiContext } from "@pureportal/api";
import { recipesContract } from "../../contract/recipes";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function recipesRouter(runtime: CloudRuntime) {
  const api = implement(recipesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const recipes = runtime.integrations.recipes;
  return implement(recipesContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(await recipes.list(cloudActorOf(context)), input),
      ),
      enable: api.enable.handler(({ input, context }) =>
        recipes.enable(cloudActorOf(context), input.recipeId),
      ),
      disable: api.disable.handler(({ input, context }) =>
        recipes.disable(cloudActorOf(context), input.recipeId),
      ),
    });
}
