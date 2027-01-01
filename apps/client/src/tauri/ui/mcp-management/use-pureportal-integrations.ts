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
  tone: "error" | "warning";
  title: string;
  text: string;
}

export interface PurePortalIntegrations {
  integrations: readonly IntegrationState[];
  recipes: readonly RecipeState[];
  loaded: boolean;
  busyId: string | null;
  loadError: string | null;
  feedback: IntegrationFeedback | null;
  connect: (slug: string, origin?: string) => Promise<void>;
  disconnect: (slug: string) => Promise<void>;
  enableRecipe: (id: string) => Promise<void>;
  disableRecipe: (id: string) => Promise<void>;
  dismissMessages: () => void;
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
  const [loaded, setLoaded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<IntegrationFeedback | null>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const nextIntegrations = await listIntegrations(workspaceRoot);
      const nextRecipes = await listRecipes(workspaceRoot);
      setIntegrations(nextIntegrations);
      setRecipes(nextRecipes);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorText(error));
    } finally {
      setLoaded(true);
    }
  }, [workspaceRoot]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = useCallback(
    async (id: string, action: () => Promise<string | null>): Promise<void> => {
      const title =
        [
          ...integrations.map(({ slug, name }) => ({ id: slug, name })),
          ...recipes,
        ].find((entry) => entry.id === id)?.name ?? id;
      setBusyId(id);
      setFeedback(null);
      try {
        const notice = await action();
        if (notice) setFeedback({ tone: "warning", title, text: notice });
        await refresh();
        onChangedRef.current();
      } catch (error) {
        setFeedback({ tone: "error", title, text: errorText(error) });
      } finally {
        setBusyId(null);
      }
    },
    [integrations, recipes, refresh],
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
        return integration?.pairing
          ? `Disconnected here. The token stays valid in ${integration.name} until you revoke it there.`
          : "Disconnected here, but the server could not revoke access. Revoke Machdoch under Connected apps in the app.";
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

  const dismissMessages = useCallback(() => {
    setFeedback(null);
    setLoadError(null);
  }, []);

  return {
    integrations,
    recipes,
    loaded,
    busyId,
    loadError,
    feedback,
    connect,
    disconnect,
    enableRecipe,
    disableRecipe,
    dismissMessages,
    refresh,
  };
};
