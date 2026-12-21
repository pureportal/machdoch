import { cursorQuery, operation, page } from "@pureportal/api";
import * as z from "zod";
import { recipeAppStates } from "../lib/cloud-recipes";

const TAG = "Recipes";
const AREA = "automation";
const browserOnly =
  "Recipes create automations and webhook subscriptions with your authority, so they are enabled in the browser.";

const recipeId = z
  .string()
  .min(1)
  .max(100)
  .describe("Recipe ID. Find recipes with list_recipes.");

export const recipe = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  apps: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      state: z.enum(recipeAppStates),
      connectionId: z.string().nullable(),
    }),
  ),
});

const stateChange = (
  name: "enable" | "disable",
  summary: string,
  description: string,
) =>
  operation({
    method: "POST",
    path: `/recipes/{recipeId}/${name}`,
    operationId: `${name}_recipe`,
    summary,
    description,
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(z.object({ recipeId }))
    .output(recipe);

export const recipesContract = {
  list: operation({
    method: "GET",
    path: "/recipes",
    operationId: "list_recipes",
    summary: "List recipes",
    description:
      "Lists the recipes machdoch.cloud runs between connected apps, with each app's state.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object(cursorQuery))
    .output(page(recipe)),
  enable: stateChange(
    "enable",
    "Enable a recipe",
    "Creates the recipe's automation and subscribes to its events at the sending app.",
  ),
  disable: stateChange(
    "disable",
    "Disable a recipe",
    "Deletes the recipe's automation and its subscriptions at the sending app.",
  ),
};
