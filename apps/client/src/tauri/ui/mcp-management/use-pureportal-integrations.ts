import { useCallback, useEffect, useRef, useState } from "react";
import type { IntegrationState } from "../../../core/mcp/integrations/connections.js";
import {
  connectIntegration,
  disconnectIntegration,
  listIntegrations,
} from "./integration-runtime";

export interface IntegrationFeedback {
  tone: "error" | "notice";
  text: string;
}

export interface PurePortalIntegrations {
  integrations: readonly IntegrationState[];
  busySlug: string | null;
  loadError: string | null;
  feedback: Readonly<Record<string, IntegrationFeedback>>;
  connect: (slug: string, origin?: string) => Promise<void>;
  disconnect: (slug: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const usePurePortalIntegrations = (
  workspaceRoot: string | null,
  onChanged: () => void,
): PurePortalIntegrations => {
  const [integrations, setIntegrations] = useState<IntegrationState[]>([]);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, IntegrationFeedback>>(
    {},
  );
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setIntegrations(await listIntegrations(workspaceRoot));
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
      slug: string,
      action: () => Promise<IntegrationFeedback | null>,
    ): Promise<void> => {
      setBusySlug(slug);
      setFeedback(({ [slug]: _cleared, ...rest }) => rest);
      try {
        const result = await action();
        if (result) setFeedback((current) => ({ ...current, [slug]: result }));
        await refresh();
        onChangedRef.current();
      } catch (error) {
        setFeedback((current) => ({
          ...current,
          [slug]: { tone: "error", text: errorText(error) },
        }));
      } finally {
        setBusySlug(null);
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

  return {
    integrations,
    busySlug,
    loadError,
    feedback,
    connect,
    disconnect,
    refresh,
  };
};
