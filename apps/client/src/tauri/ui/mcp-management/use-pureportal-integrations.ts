import { useCallback, useEffect, useRef, useState } from "react";
import type { IntegrationState } from "../../../core/mcp/integrations/connections.js";
import type { RecipeState } from "../../../core/mcp/integrations/recipes.js";
import {
  connectIntegration,
  disableRecipe as disableRecipeCommand,
  disconnectIntegration,
  enableRecipe as enableRecipeCommand,
  listIntegrations,
  listRecipes,
} from "./integration-runtime";

export interface IntegrationFeedback {
  tone: "error" | "notice";
  text: string;
}

export interface PurePortalIntegrations {
  integrations: readonly IntegrationState[];
  recipes: readonly RecipeState[];
  busyId: string | null;
  loadError: string | null;
  feedback: Readonly<Record<string, IntegrationFeedback>>;
  connect: (slug: string, origin?: string) => Promise<void>;
  disconnect: (slug: string) => Promise<void>;
  enableRecipe: (id: string) => Promise<void>;
  disableRecipe: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const usePurePortalIntegrations = (
  workspaceRoot: string | null,
  onChanged: () => void,
): PurePortalIntegrations => {
  const [integrations, setIntegrations] = useState<IntegrationState[]>([]);
  const [recipes, setRecipes] = useState<RecipeState[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, IntegrationFeedback>>(
    {},
  );
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setIntegrations(await listIntegrations(workspaceRoot));
      setRecipes(await listRecipes(workspaceRoot));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorText(error));
    }
  }, [workspaceRoot]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = useCallback(
    async (
      id: string,
      action: () => Promise<IntegrationFeedback | null>,
    ): Promise<void> => {
      setBusyId(id);
      setFeedback(({ [id]: _cleared, ...rest }) => rest);
      try {
        const result = await action();
        if (result) setFeedback((current) => ({ ...current, [id]: result }));
        await refresh();
        onChangedRef.current();
      } catch (error) {
        setFeedback((current) => ({
          ...current,
          [id]: { tone: "error", text: errorText(error) },
        }));
      } finally {
        setBusyId(null);
      }
    },
    [refresh],
  );

  const connect = useCallback(
    (slug: string, origin?: string) =>
      run(slug, async () => {
        await connectIntegration(workspaceRoot, slug, origin);
        return null;
      }),
    [run, workspaceRoot],
  );

  const disconnect = useCallback(
    (slug: string) =>
      run(slug, async () => {
        const integration = integrations.find(
          (candidate) => candidate.slug === slug,
        );
        const result = await disconnectIntegration(workspaceRoot, slug);
        if (result.revoked) return null;
        return {
          tone: "notice",
          text: integration?.pairing
            ? `Disconnected here. The token stays valid in ${integration.name} until you revoke it there.`
            : "Disconnected here, but the server could not revoke access. Revoke Machdoch under Connected apps in the app.",
        };
      }),
    [integrations, run, workspaceRoot],
  );

  const enableRecipe = useCallback(
    (id: string) =>
      run(id, async () => {
        await enableRecipeCommand(workspaceRoot, id);
        return null;
      }),
    [run, workspaceRoot],
  );

  const disableRecipe = useCallback(
    (id: string) =>
      run(id, async () => {
        await disableRecipeCommand(workspaceRoot, id);
        return null;
      }),
    [run, workspaceRoot],
  );

  return {
    integrations,
    recipes,
    busyId,
    loadError,
    feedback,
    connect,
    disconnect,
    enableRecipe,
    disableRecipe,
    refresh,
  };
};
