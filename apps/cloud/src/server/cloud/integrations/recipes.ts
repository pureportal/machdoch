import { randomUUID } from "node:crypto";
import {
  appBySlug,
  integrationBySlug,
  RECIPES,
  recipeHosts,
  recipeSenders,
  type Recipe,
  type RecipeInput,
  type RecipeTemplate,
} from "@pureportal/catalog";
import {
  AuthorizationRequiredError,
  type ConnectionSummary,
  type HostSession,
} from "@pureportal/host";
import { automationInputSchema } from "../../../lib/cloud-automation-contract";
import type { CloudActor } from "../../../lib/cloud-contract";
import type {
  CloudRecipe,
  CloudRecipeApp,
  CloudRecipeSummary,
} from "../../../lib/cloud-recipes";
import { CloudError } from "../access";
import type { CloudAutomations } from "../automation/automations";
import { loggedError } from "../logged-error";
import type { CloudIntegrations } from "./cloud-integrations";
import { acceptAddedTools, SUBSCRIPTION_TOOLS } from "./sender-subscriptions";
import { completedCall, resultText } from "./tool-results";
import type { CloudToolSteps } from "./tool-steps";

const HOST_APP = "machdoch-cloud";

type TemplatedRecipe = Recipe & { template: RecipeTemplate };

const CLOUD_RECIPES = RECIPES.filter(
  (recipe): recipe is TemplatedRecipe =>
    recipe.template !== undefined &&
    recipeHosts(recipe).includes(HOST_APP) &&
    recipeSenders(recipe).length === 1 &&
    recipeSenders(recipe)[0]!.app !== HOST_APP,
);

function appName(slug: string): string {
  return appBySlug(slug)?.name ?? slug;
}

function connectedApps(recipe: TemplatedRecipe): string[] {
  return recipe.apps.filter((slug) => slug !== HOST_APP);
}

function requiredTools(recipe: TemplatedRecipe, slug: string): string[] {
  return [
    ...new Set([
      ...(recipeSenders(recipe)[0]!.app === slug ? SUBSCRIPTION_TOOLS : []),
      ...recipe.template.steps
        .filter((step) => step.app === slug)
        .map((step) => step.tool),
      ...recipe.template.inputs.flatMap((input) =>
        input.kind === "item" && input.app === slug ? [input.tool] : [],
      ),
    ]),
  ];
}

function connectionFor(
  connections: ConnectionSummary[],
  slug: string,
): ConnectionSummary | undefined {
  return connections.find((connection) => connection.integration === slug);
}

function firstItemId(value: unknown): string | null {
  const items =
    value && typeof value === "object" && "items" in value ? value.items : null;
  const first: unknown = Array.isArray(items) ? items[0] : null;
  return first &&
    typeof first === "object" &&
    "id" in first &&
    typeof first.id === "string"
    ? first.id
    : null;
}

function findRecipe(recipeId: string): TemplatedRecipe {
  const recipe = CLOUD_RECIPES.find((candidate) => candidate.id === recipeId);
  if (!recipe) throw new CloudError(404, "not_found", "Recipe is unavailable.");
  return recipe;
}

export class CloudRecipes {
  constructor(
    private readonly integrations: CloudIntegrations,
    private readonly automations: CloudAutomations,
    private readonly toolSteps: CloudToolSteps,
  ) {}

  catalog(): CloudRecipeSummary[] {
    return CLOUD_RECIPES.map((recipe) => ({
      id: recipe.id,
      name: recipe.name,
      apps: connectedApps(recipe).map(appName),
    }));
  }

  async list(actor: CloudActor): Promise<CloudRecipe[]> {
    return this.describe(actor, CLOUD_RECIPES);
  }

  async enable(actor: CloudActor, recipeId: string): Promise<CloudRecipe> {
    const recipe = findRecipe(recipeId);
    const enabled = await this.automations.recipeAutomations(
      actor.organizationId,
    );
    if (!enabled.includes(recipe.id)) await this.create(actor, recipe);
    return (await this.describe(actor, [recipe]))[0]!;
  }

  async disable(actor: CloudActor, recipeId: string): Promise<CloudRecipe> {
    const recipe = findRecipe(recipeId);
    await this.automations.removeRecipe(actor, recipe.id);
    return (await this.describe(actor, [recipe]))[0]!;
  }

  private async describe(
    actor: CloudActor,
    recipes: readonly TemplatedRecipe[],
  ): Promise<CloudRecipe[]> {
    const connections = await this.integrations.usable(actor);
    const enabled = await this.automations.recipeAutomations(
      actor.organizationId,
    );
    const toolNames = new Map<string, Promise<Set<string> | null>>();
    const toolsOf = (connection: ConnectionSummary) => {
      const known = toolNames.get(connection.id);
      if (known) return known;
      const loaded = this.toolNames(connection);
      toolNames.set(connection.id, loaded);
      return loaded;
    };
    return Promise.all(
      recipes.map(async (recipe) => {
        const isEnabled = enabled.includes(recipe.id);
        const apps = await Promise.all(
          connectedApps(recipe).map(async (slug): Promise<CloudRecipeApp> => {
            const name = appName(slug);
            if (!integrationBySlug(slug))
              return { slug, name, state: "pending", connectionId: null };
            const connection = connectionFor(connections, slug);
            if (!connection)
              return { slug, name, state: "connect", connectionId: null };
            if (isEnabled)
              return {
                slug,
                name,
                state: "connected",
                connectionId: connection.id,
              };
            const tools = await toolsOf(connection);
            return {
              slug,
              name,
              state: !tools
                ? "unavailable"
                : requiredTools(recipe, slug).every((tool) => tools.has(tool))
                  ? "connected"
                  : "allow",
              connectionId: connection.id,
            };
          }),
        );
        return { id: recipe.id, name: recipe.name, enabled: isEnabled, apps };
      }),
    );
  }

  private async toolNames(
    connection: ConnectionSummary,
  ): Promise<Set<string> | null> {
    let session: HostSession | undefined;
    try {
      session = await this.integrations.host.open(connection.id);
      return new Set((await session.tools()).map((tool) => tool.tool.name));
    } catch (error) {
      if (error instanceof AuthorizationRequiredError) return new Set();
      console.error(
        `Integration ${connection.name} is unavailable:`,
        loggedError(error),
      );
      return null;
    } finally {
      await session?.close();
    }
  }

  private async create(
    actor: CloudActor,
    recipe: TemplatedRecipe,
  ): Promise<void> {
    const connections = await this.integrations.usable(actor);
    const sessions = new Map<string, HostSession>();
    try {
      for (const slug of connectedApps(recipe)) {
        if (!integrationBySlug(slug))
          throw new CloudError(
            409,
            "recipe_pending",
            `${recipe.name} waits for ${appName(slug)}.`,
          );
        const connection = connectionFor(connections, slug);
        if (!connection)
          throw new CloudError(
            409,
            "integration_missing",
            `Connect ${appName(slug)} first.`,
          );
        const session = await this.integrations.host.open(connection.id);
        sessions.set(slug, session);
        await acceptAddedTools(session, requiredTools(recipe, slug));
      }
      const requestId = randomUUID();
      const inputs: Record<string, string> = {};
      for (const input of recipe.template.inputs)
        inputs[input.name] = await this.resolve(
          actor,
          input,
          sessions,
          requestId,
        );
      const sender = recipeSenders(recipe)[0]!;
      await this.automations.createFromRecipe(
        actor,
        recipe.id,
        automationInputSchema.parse({
          name: recipe.name,
          teamId: await this.ownItem(
            actor,
            "list_teams",
            {},
            "team",
            requestId,
          ),
          trigger: {
            kind: "webhook",
            source: {
              connectionId: sessions.get(sender.app)!.connection.id,
              eventTypes: sender.events,
            },
          },
          actions: recipe.template.steps.map((step) => ({
            kind: "call_tool",
            app: step.app,
            connectionId:
              step.app === HOST_APP
                ? null
                : sessions.get(step.app)!.connection.id,
            tool: step.tool,
            arguments: { ...step.arguments },
            inputs,
          })),
        }),
      );
    } finally {
      await Promise.all(
        [...sessions.values()].map((session) => session.close()),
      );
    }
  }

  private async resolve(
    actor: CloudActor,
    input: RecipeInput,
    sessions: Map<string, HostSession>,
    requestId: string,
  ): Promise<string> {
    if (input.kind === "origin")
      return input.app === HOST_APP
        ? this.integrations.origin
        : new URL(sessions.get(input.app)!.connection.serverUrl).origin;
    if (input.app === HOST_APP)
      return this.ownItem(
        actor,
        input.tool,
        { ...input.arguments },
        input.title,
        requestId,
      );
    const session = sessions.get(input.app)!;
    const result = await completedCall(session, input.tool, {
      ...input.arguments,
    });
    if (result.isError)
      throw new CloudError(422, "integration_failed", resultText(result, 500));
    const id = firstItemId(result.structuredContent);
    if (!id)
      throw new CloudError(
        409,
        "recipe_input",
        `${session.connection.name} has no ${input.title.toLowerCase()}.`,
      );
    return id;
  }

  private async ownItem(
    actor: CloudActor,
    tool: string,
    args: Record<string, unknown>,
    title: string,
    requestId: string,
  ): Promise<string> {
    const id = firstItemId(
      (await this.toolSteps.callOwn(actor, tool, args, requestId)).value,
    );
    if (!id)
      throw new CloudError(
        409,
        "recipe_input",
        `Create a ${title.toLowerCase()} first.`,
      );
    return id;
  }
}
