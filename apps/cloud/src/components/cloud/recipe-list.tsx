"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, call } from "@/api/client";
import { StableText } from "@/components/stable-text";
import type {
  CloudRecipe,
  CloudRecipeApp,
  CloudRecipeSummary,
} from "@/lib/cloud-recipes";
import { useToast } from "./toast";

const allowedScopes = ["mcp:read", "mcp:write", "mcp:execute"] as const;

function message(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

function appStatus(app: CloudRecipeApp): string {
  if (app.state === "pending") return `Waits for ${app.name}`;
  if (app.state === "unavailable") return `Can't reach ${app.name}`;
  if (app.state === "connect") return `Connect ${app.name}`;
  return app.name;
}

export function RecipeList({ catalog }: { catalog: CloudRecipeSummary[] }) {
  const toast = useToast();
  const [recipes, setRecipes] = useState<CloudRecipe[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    const page = await call(
      api.GET("/recipes", {
        params: { query: { limit: 100 } },
        ...(signal ? { signal } : {}),
      }),
    );
    setRecipes(page.items);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).catch((reason: unknown) => {
      if (!controller.signal.aborted)
        toast(message(reason, "Loading failed."), "error");
    });
    return () => controller.abort();
  }, [load, toast]);
  async function toggle(recipe: CloudRecipe) {
    setPending(recipe.id);
    try {
      const path = { recipeId: recipe.id };
      const updated = await call(
        recipe.enabled
          ? api.POST("/recipes/{recipeId}/disable", { params: { path } })
          : api.POST("/recipes/{recipeId}/enable", { params: { path } }),
      );
      setRecipes((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
    } catch (reason) {
      toast(message(reason, "Saving failed."), "error");
    } finally {
      setPending(null);
    }
  }
  async function allow(app: CloudRecipeApp) {
    setPending(app.slug);
    try {
      const { authorizationUrl } = await call(
        api.POST("/integration-connections/{connectionId}/authorize", {
          params: { path: { connectionId: app.connectionId! } },
          body: { scopes: [...allowedScopes] },
        }),
      );
      location.assign(authorizationUrl);
    } catch (reason) {
      toast(message(reason, "Authorization failed."), "error");
      setPending(null);
    }
  }
  if (!catalog.length) return null;
  return (
    <section className="cloud-settings-section">
      <h2>Recipes</h2>
      <div className="cloud-connections">
        {catalog.map((entry) => {
          const recipe = recipes.find((loaded) => loaded.id === entry.id);
          const enabled = recipe?.enabled ?? false;
          const blocked =
            recipe && !enabled
              ? recipe.apps.filter((app) => app.state !== "connected")
              : [];
          const apps = recipe?.apps.map((app) =>
            enabled ? app.name : appStatus(app),
          );
          return (
            <article key={entry.id} aria-busy={!recipe}>
              <div>
                <h3>{entry.name}</h3>
                <p>{(apps ?? entry.apps).join(" · ")}</p>
              </div>
              <div className="cloud-editor-actions sm:flex-row-reverse">
                <Button
                  variant={enabled ? "outline" : "default"}
                  className={enabled ? undefined : "border border-primary"}
                  disabled={!recipe || pending !== null || blocked.length > 0}
                  onClick={() => recipe && void toggle(recipe)}
                >
                  <StableText
                    value={
                      pending === entry.id
                        ? enabled
                          ? "Disabling…"
                          : "Enabling…"
                        : enabled
                          ? "Disable"
                          : "Enable"
                    }
                    options={["Enable", "Enabling…", "Disable", "Disabling…"]}
                  />
                </Button>
                {blocked.map((app) =>
                  app.state === "allow" ? (
                    <Button
                      key={app.slug}
                      variant="outline"
                      disabled={pending !== null}
                      onClick={() => void allow(app)}
                    >
                      Allow {app.name}
                    </Button>
                  ) : null,
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
