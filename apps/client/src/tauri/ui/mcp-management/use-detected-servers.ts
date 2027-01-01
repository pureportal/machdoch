import { useCallback, useEffect, useRef, useState } from "react";
import type { DetectedServer } from "../../../core/mcp/integrations/detected.js";
import type {
  PairingStatus,
  PairingTicket,
} from "../../../core/mcp/integrations/pairing.js";
import {
  cancelDetectedPairing,
  connectDetectedServer,
  listDetectedServers,
  requestDetectedPairing,
  waitForDetectedPairing,
} from "./integration-runtime";

export type LanDetectedServer = Extract<DetectedServer, { source: "lan" }>;

interface PairingAttempt {
  ticket: PairingTicket | null;
  cancelled: boolean;
}

export interface DetectedServersState {
  servers: readonly DetectedServer[];
  busySlug: string | null;
  pairingOrigin: string | null;
  error: string | null;
  dismissError: () => void;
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
  const attemptRef = useRef<PairingAttempt | null>(null);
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
      const attempt: PairingAttempt = { ticket: null, cancelled: false };
      attemptRef.current = attempt;
      setBusySlug(server.slug);
      setPairingOrigin(server.origin);
      setError(null);
      try {
        attempt.ticket = await requestDetectedPairing(
          workspaceRoot,
          server.slug,
          server.url,
        );
        if (attempt.cancelled) {
          await cancelDetectedPairing(workspaceRoot, attempt.ticket);
          return;
        }
        const result = await waitForDetectedPairing(
          workspaceRoot,
          attempt.ticket,
        );
        if (result.status === "connected") {
          onChangedRef.current();
          await refresh();
        }
        if (!attempt.cancelled) setError(pairingError(result.status, server));
      } catch (pairError) {
        setError(errorText(pairError));
      } finally {
        attemptRef.current = null;
        setBusySlug(null);
        setPairingOrigin(null);
      }
    },
    [refresh, workspaceRoot],
  );

  const cancelPairing = useCallback(async (): Promise<void> => {
    const attempt = attemptRef.current;
    if (!attempt || attempt.cancelled) return;
    attempt.cancelled = true;
    if (!attempt.ticket) return;
    try {
      await cancelDetectedPairing(workspaceRoot, attempt.ticket);
    } catch (cancelError) {
      setError(errorText(cancelError));
    }
  }, [workspaceRoot]);

  return {
    servers,
    busySlug,
    pairingOrigin,
    error,
    dismissError: () => setError(null),
    connectLocal,
    pair,
    cancelPairing,
    refresh,
  };
};
