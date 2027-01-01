export const recipeAppStates = [
  "connected",
  "allow",
  "unavailable",
  "connect",
  "pending",
] as const;
export type RecipeAppState = (typeof recipeAppStates)[number];

export interface CloudRecipeApp {
  slug: string;
  name: string;
  state: RecipeAppState;
  connectionId: string | null;
}

export interface CloudRecipeSummary {
  id: string;
  name: string;
  apps: string[];
}

export interface CloudRecipe {
  id: string;
  name: string;
  enabled: boolean;
  apps: CloudRecipeApp[];
}
