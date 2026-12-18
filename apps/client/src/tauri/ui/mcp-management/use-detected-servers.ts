import { useCallback, useEffect, useRef, useState } from "react";
import type { DetectedServer } from "../../../core/mcp/integrations/detected.js";
import type { PairingStatus } from "../../../core/mcp/integrations/pairing.js";
import {
  cancelDetectedPairing,
  connectDetectedServer,
  listDetectedServers,
  pairDetectedServer,
} from "./integration-runtime";

export type LanDetectedServer = Extract<DetectedServer, { source: "lan" }>;

export interface DetectedServersState {
  servers: readonly DetectedServer[];
  busySlug: string | null;
  pairingOrigin: string | null;
  error: string | null;
  connectLocal: (slug: string, fingerprint: string) => Promise<void>;
  pair: (server: LanDetectedServer) => Promise<void>;
  cancelPairing: () => Promise<void>;
  refresh: () => Promise<void>;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const pairingError = (
  status: PairingStatus,
  server: LanDetectedServer,
): string | null => {
  if (status === "denied") return `${server.name} denied access.`;
  if (status === "expired") return "The request expired. Connect again.";
  return null;
};

export const useDetectedServers = (
  workspaceRoot: string | null,
  onChanged: () => void,
): DetectedServersState => {
  const [servers, setServers] = useState<DetectedServer[]>([]);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [pairingOrigin, setPairingOrigin] = useState<string | null>(null);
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

  const pair = useCallback(
    async (server: LanDetectedServer): Promise<void> => {
      setBusySlug(server.slug);
      setPairingOrigin(server.origin);
      setError(null);
      try {
        const result = await pairDetectedServer(
          workspaceRoot,
          server.slug,
          server.url,
        );
        setError(pairingError(result.status, server));
        if (result.status === "connected") {
          onChangedRef.current();
          await refresh();
        }
      } catch (pairError) {
        setError(errorText(pairError));
      } finally {
        setBusySlug(null);
        setPairingOrigin(null);
      }
    },
    [refresh, workspaceRoot],
  );

  const cancelPairing = useCallback(async (): Promise<void> => {
    if (!busySlug) return;
    try {
      await cancelDetectedPairing(workspaceRoot, busySlug);
    } catch (cancelError) {
      setError(errorText(cancelError));
    }
  }, [busySlug, workspaceRoot]);

  return {
    servers,
    busySlug,
    pairingOrigin,
    error,
    connectLocal,
    pair,
    cancelPairing,
    refresh,
  };
};
