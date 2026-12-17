import { useCallback, useEffect, useRef, useState } from "react";
import type { DetectedServer } from "../../../core/mcp/integrations/detected.js";
import {
  connectDetectedServer,
  listDetectedServers,
} from "./integration-runtime";

export interface DetectedServersState {
  servers: readonly DetectedServer[];
  busySlug: string | null;
  error: string | null;
  connectLocal: (slug: string, fingerprint: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const useDetectedServers = (
  workspaceRoot: string | null,
  onChanged: () => void,
): DetectedServersState => {
  const [servers, setServers] = useState<DetectedServer[]>([]);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setServers((await listDetectedServers(workspaceRoot)).servers);
    } catch (refreshError) {
      setError(errorText(refreshError));
    }
  }, [workspaceRoot]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const connectLocal = useCallback(
    async (slug: string, fingerprint: string): Promise<void> => {
      setBusySlug(slug);
      setError(null);
      try {
        await connectDetectedServer(workspaceRoot, slug, fingerprint);
        onChangedRef.current();
        await refresh();
      } catch (connectError) {
        setError(errorText(connectError));
      } finally {
        setBusySlug(null);
      }
    },
    [refresh, workspaceRoot],
  );

  return { servers, busySlug, error, connectLocal, refresh };
};
