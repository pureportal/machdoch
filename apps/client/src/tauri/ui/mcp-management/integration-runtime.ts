import type {
  IntegrationConnectResult,
  IntegrationDisconnectResult,
  IntegrationState,
} from "../../../core/mcp/integrations/connections.js";
import { assertMcpDesktopAvailable, runMcpCommand } from "../runtime";

export const listIntegrations = async (
  workspaceRoot: string | null,
): Promise<IntegrationState[]> =>
  (
    await runMcpCommand<{ integrations: IntegrationState[] }>(
      workspaceRoot,
      ["integrations"],
      assertMcpDesktopAvailable,
    )
  ).integrations;

export const connectIntegration = (
  workspaceRoot: string | null,
  slug: string,
  origin?: string,
): Promise<IntegrationConnectResult> =>
  runMcpCommand(
    workspaceRoot,
    ["integration-connect", slug, ...(origin ? [origin] : [])],
    assertMcpDesktopAvailable,
  );

export const disconnectIntegration = (
  workspaceRoot: string | null,
  slug: string,
): Promise<IntegrationDisconnectResult> =>
  runMcpCommand(
    workspaceRoot,
    ["integration-disconnect", slug],
    assertMcpDesktopAvailable,
  );
