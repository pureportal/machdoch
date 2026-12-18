import { useEffect, type JSX } from "react";
import { McpSettingsPanel } from "../chat-session/components/settings-dialog-panels/mcp-settings-panel";
import { DetectedServerList } from "./detected-servers";
import type { IntegrationRequest } from "./integration-deep-link";
import { PurePortalIntegrationList } from "./pureportal-integrations";
import { useDetectedServers } from "./use-detected-servers";
import { useMcpCommands } from "./use-mcp-commands";
import { useMcpConfigEditor } from "./use-mcp-config-editor";
import { usePurePortalIntegrations } from "./use-pureportal-integrations";

export const McpManager = ({
  workspaceRoot,
  integrationRequest = null,
  onDirtyChange,
}: {
  workspaceRoot: string | null;
  integrationRequest?: IntegrationRequest | null;
  onDirtyChange: (dirty: boolean) => void;
}): JSX.Element => {
  const setup = useMcpConfigEditor({ scope: "user", workspaceRoot });
  const detected = useDetectedServers(workspaceRoot, () => {
    void setup.onReload();
    void integrations.refresh();
  });
  const integrations = usePurePortalIntegrations(workspaceRoot, () => {
    void setup.onReload();
    void detected.refresh();
  });
  const dirty = setup.draft !== setup.document.raw || setup.saving;
  useMcpCommands(setup);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  return (
    <main className="app-management-view flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
      <McpSettingsPanel
        setup={setup}
        layout="page"
        showProviderSync
        integrations={
          <>
            <PurePortalIntegrationList
              state={integrations}
              request={integrationRequest}
            />
            <DetectedServerList
              state={detected}
              request={
                integrations.integrations.some(
                  (integration) =>
                    integration.slug === integrationRequest?.slug &&
                    integration.connected,
                )
                  ? null
                  : integrationRequest
              }
              disabled={integrations.busySlug !== null}
              onConnectIntegration={(slug, origin) =>
                void integrations.connect(slug, origin)
              }
            />
          </>
        }
      />
    </main>
  );
};
