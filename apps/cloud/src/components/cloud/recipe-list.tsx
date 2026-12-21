"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, call } from "@/api/client";
import type { CloudRecipe, CloudRecipeApp } from "@/lib/cloud-recipes";

const allowedScopes = ["mcp:read", "mcp:write", "mcp:execute"] as const;

function message(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

function blocker(app: CloudRecipeApp): string {
  if (app.state === "pending") return `Waits for ${app.name}`;
  if (app.state === "unavailable") return `Can't reach ${app.name}`;
  return `Connect ${app.name}`;
}

export function RecipeList() {
  const [recipes, setRecipes] = useState<CloudRecipe[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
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
        setError(message(reason, "Loading failed."));
    });
    return () => controller.abort();
  }, [load]);
  async function toggle(recipe: CloudRecipe) {
    setPending(recipe.id);
    setError("");
    try {
      const path = { recipeId: recipe.id };
      const updated = await call(
        recipe.enabled
          ? api.POST("/recipes/{recipeId}/disable", { params: { path } })
          : api.POST("/recipes/{recipeId}/enable", { params: { path } }),
      );
      setRecipes(
        (current) =>
          current?.map((entry) =>
            entry.id === updated.id ? updated : entry,
          ) ?? null,
      );
    } catch (reason) {
      setError(message(reason, "Saving failed."));
    } finally {
      setPending(null);
    }
  }
  async function allow(app: CloudRecipeApp) {
    setPending(app.slug);
    setError("");
    try {
      const { authorizationUrl } = await call(
        api.POST("/integration-connections/{connectionId}/authorize", {
          params: { path: { connectionId: app.connectionId! } },
          body: { scopes: [...allowedScopes] },
        }),
      );
      location.assign(authorizationUrl);
    } catch (reason) {
      setError(message(reason, "Authorization failed."));
      setPending(null);
    }
  }
  if (!recipes?.length)
    return error ? (
      <p role="alert" className="cloud-error">
        {error}
      </p>
    ) : null;
  return (
    <section className="cloud-settings-section">
      <h2>Recipes</h2>
      {error && (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      )}
      <div className="cloud-connections">
        {recipes.map((recipe) => {
          const blocked = recipe.apps.filter(
            (app) => app.state !== "connected",
          );
          return (
            <article key={recipe.id}>
              <div>
                <h3>{recipe.name}</h3>
                <p>{recipe.apps.map((app) => app.name).join(" · ")}</p>
                {!recipe.enabled &&
                  blocked.map((app) =>
                    app.state === "allow" ? null : (
                      <p key={app.slug}>{blocker(app)}</p>
                    ),
                  )}
              </div>
              <div className="cloud-editor-actions">
                {!recipe.enabled &&
                  blocked.map((app) =>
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
                <Button
                  variant={recipe.enabled ? "outline" : "default"}
                  disabled={
                    pending !== null || (!recipe.enabled && blocked.length > 0)
                  }
                  onClick={() => void toggle(recipe)}
                >
                  {pending === recipe.id
                    ? recipe.enabled
                      ? "Disabling…"
                      : "Enabling…"
                    : recipe.enabled
                      ? "Disable"
                      : "Enable"}
                </Button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
