import { useCallback, useEffect, useState } from "react";
import type { McpServerToolChanges } from "../../../core/mcp/tool-changes.js";
import type { McpToolChange } from "../../../core/mcp/tool-pins.js";
import { assertMcpDesktopAvailable, runMcpCommand } from "../runtime";

export interface ToolChangesState {
  servers: readonly McpServerToolChanges[];
  loaded: boolean;
  busy: boolean;
  error: string | null;
  dismissError: () => void;
  approve: (serverId: string, change: McpToolChange) => Promise<void>;
  keepDisabled: (serverId: string, change: McpToolChange) => Promise<void>;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const decision = (change: McpToolChange): string =>
  JSON.stringify({
    name: change.name,
    definitionHash: change.definitionHash,
  });

export const useToolChanges = (
  workspaceRoot: string | null,
  discoveryOutput: string | null,
): ToolChangesState => {
  const [servers, setServers] = useState<McpServerToolChanges[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setServers(
        (
          await runMcpCommand<{ servers: McpServerToolChanges[] }>(
            workspaceRoot,
            ["tool-changes"],
            assertMcpDesktopAvailable,
          )
        ).servers,
      );
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoaded(true);
    }
  }, [workspaceRoot]);

  useEffect(() => {
    void refresh();
  }, [refresh, discoveryOutput]);

  const decide = useCallback(
    async (
      action: "tool-change-approve" | "tool-change-decline",
      serverId: string,
      change: McpToolChange,
    ): Promise<void> => {
      setBusy(true);
      try {
        await runMcpCommand(
          workspaceRoot,
          [action, serverId, decision(change)],
          assertMcpDesktopAvailable,
        );
        await refresh();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy(false);
      }
    },
    [refresh, workspaceRoot],
  );

  return {
    servers,
    loaded,
    busy,
    error,
    dismissError: () => setError(null),
    approve: (serverId, change) =>
      decide("tool-change-approve", serverId, change),
    keepDisabled: (serverId, change) =>
      decide("tool-change-decline", serverId, change),
  };
};
