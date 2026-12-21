import {
  appBySlug,
  RECIPES,
  recipeHosts,
  type Recipe,
  type RecipeInput,
  type RecipeTemplate,
} from "@pureportal/catalog";
import {
  deleteRalphFlow,
  listRalphFlows,
  RALPH_FLOW_SCHEMA_VERSION,
  writeRalphFlow,
  type RalphFlow,
  type RalphFlowBlock,
  type RalphFlowEdge,
} from "../../ralph.js";
import type { McpClientManager } from "../client.js";
import type { IntegrationState } from "./connections.js";

type TemplatedRecipe = Recipe & { template: RecipeTemplate };

type ToolResult = Awaited<ReturnType<McpClientManager["callTool"]>>;

export interface RecipeState {
  id: string;
  name: string;
  enabled: boolean;
}

interface RecipeContext {
  workspaceRoot: string;
  integrations: readonly IntegrationState[];
  manager: McpClientManager;
}

const MACHDOCH_RECIPES: readonly TemplatedRecipe[] = RECIPES.filter(
  (recipe): recipe is TemplatedRecipe =>
    recipe.template !== undefined && recipeHosts(recipe).includes("machdoch"),
);

const flowId = (recipe: Recipe): string => `recipe-${recipe.id}`;

const appName = (slug: string): string => appBySlug(slug)?.name ?? slug;

const serverPieces = (recipe: Recipe): string[] =>
  recipe.apps.filter((slug) => appBySlug(slug)?.server);

const findRecipe = (id: string): TemplatedRecipe => {
  const recipe = MACHDOCH_RECIPES.find((candidate) => candidate.id === id);
  if (!recipe) throw new Error(`Machdoch has no recipe ${id}.`);
  return recipe;
};

const isConnected = (
  integrations: readonly IntegrationState[],
  slug: string,
): boolean =>
  integrations.some(
    (integration) => integration.slug === slug && integration.connected,
  );

const enabledFlowIds = async (workspaceRoot: string): Promise<Set<string>> =>
  new Set(
    (await listRalphFlows(workspaceRoot, { scope: "user" })).map(
      (flow) => flow.id,
    ),
  );

export const listRecipeStates = async (
  workspaceRoot: string,
  integrations: readonly IntegrationState[],
): Promise<RecipeState[]> => {
  const enabled = await enabledFlowIds(workspaceRoot);
  return MACHDOCH_RECIPES.flatMap((recipe) => {
    const isEnabled = enabled.has(flowId(recipe));
    const ready = serverPieces(recipe).every((slug) =>
      isConnected(integrations, slug),
    );
    return isEnabled || ready
      ? [{ id: recipe.id, name: recipe.name, enabled: isEnabled }]
      : [];
  });
};

const firstItemId = (result: ToolResult): string | undefined => {
  const content: unknown = result.structuredContent;
  const items =
    typeof content === "object" && content !== null && "items" in content
      ? content.items
      : undefined;
  const first: unknown = Array.isArray(items) ? items[0] : undefined;
  return typeof first === "object" &&
    first !== null &&
    "id" in first &&
    typeof first.id === "string"
    ? first.id
    : undefined;
};

const resolveInput = async (
  input: RecipeInput,
  context: RecipeContext,
): Promise<string> => {
  if (input.kind === "origin") {
    const origin = context.integrations.find(
      (integration) => integration.slug === input.app,
    )?.origin;
    if (!origin) throw new Error(`Connect ${appName(input.app)} first.`);
    return origin;
  }
  const result = await context.manager.callTool(
    context.workspaceRoot,
    input.app,
    input.tool,
    { ...input.arguments },
  );
  const id = result.isError ? undefined : firstItemId(result);
  if (!id)
    throw new Error(
      `${appName(input.app)} has no ${input.title.toLowerCase()}.`,
    );
  return id;
};

const recipeFlow = (
  recipe: TemplatedRecipe,
  values: ReadonlyMap<string, string>,
): RalphFlow => {
  const steps: RalphFlowBlock[] = recipe.template.steps.map((step, index) => ({
    id: `step-${index + 1}`,
    type: "MCP_TOOL",
    title: `${appName(step.app)} ${step.tool}`,
    serverId: step.app,
    toolName: step.tool,
    arguments: { ...step.arguments },
  }));
  const chain = ["start", ...steps.map((step) => step.id), "done"];
  const edges: RalphFlowEdge[] = [
    ...chain.slice(1).map((to, index) => ({
      id: `next-${index + 1}`,
      from: chain[index] ?? "start",
      fromOutput: "SUCCESS" as const,
      to,
    })),
    ...steps.map((step) => ({
      id: `${step.id}-error`,
      from: step.id,
      fromOutput: "ERROR" as const,
      to: "failed",
    })),
  ];
  return {
    schemaVersion: RALPH_FLOW_SCHEMA_VERSION,
    id: flowId(recipe),
    name: recipe.name,
    variables: recipe.template.inputs.map((input) => ({
      name: input.name,
      type: "string",
      default: values.get(input.name) ?? "",
      required: true,
    })),
    blocks: [
      { id: "start", type: "START", title: "Start" },
      ...steps,
      { id: "done", type: "END", title: "Done", status: "success" },
      { id: "failed", type: "END", title: "Failed", status: "failed" },
    ],
    edges,
  };
};

export const enableRecipe = async ({
  id,
  ...context
}: RecipeContext & { id: string }): Promise<RecipeState> => {
  const recipe = findRecipe(id);
  const missing = serverPieces(recipe).filter(
    (slug) => !isConnected(context.integrations, slug),
  );
  if (missing.length > 0)
    throw new Error(`Connect ${missing.map(appName).join(" and ")} first.`);
  const values = new Map<string, string>();
  for (const input of recipe.template.inputs)
    values.set(input.name, await resolveInput(input, context));
  await writeRalphFlow(context.workspaceRoot, recipeFlow(recipe, values), {
    scope: "user",
  });
  return { id: recipe.id, name: recipe.name, enabled: true };
};

export const disableRecipe = async ({
  workspaceRoot,
  id,
}: {
  workspaceRoot: string;
  id: string;
}): Promise<RecipeState> => {
  const recipe = findRecipe(id);
  if ((await enabledFlowIds(workspaceRoot)).has(flowId(recipe)))
    await deleteRalphFlow(workspaceRoot, flowId(recipe), { scope: "user" });
  return { id: recipe.id, name: recipe.name, enabled: false };
};

export const disableRecipesUsing = async (
  workspaceRoot: string,
  slug: string,
): Promise<void> => {
  const enabled = await enabledFlowIds(workspaceRoot);
  for (const recipe of MACHDOCH_RECIPES) {
    if (recipe.apps.some((app) => app === slug) && enabled.has(flowId(recipe)))
      await deleteRalphFlow(workspaceRoot, flowId(recipe), { scope: "user" });
  }
};
