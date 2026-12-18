import type {
  IntegrationConnectResult,
  IntegrationDisconnectResult,
  IntegrationState,
} from "../../../core/mcp/integrations/connections.js";
import type { DetectedServers } from "../../../core/mcp/integrations/detected.js";
import type {
  PairingResult,
  PairingTicket,
} from "../../../core/mcp/integrations/pairing.js";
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

export const listDetectedServers = (
  workspaceRoot: string | null,
): Promise<DetectedServers> =>
  runMcpCommand(workspaceRoot, ["detected"], assertMcpDesktopAvailable);

export const connectDetectedServer = (
  workspaceRoot: string | null,
  slug: string,
  fingerprint: string,
): Promise<{ slug: string }> =>
  runMcpCommand(
    workspaceRoot,
    ["detected-connect", slug, fingerprint],
    assertMcpDesktopAvailable,
  );

export const requestDetectedPairing = (
  workspaceRoot: string | null,
  slug: string,
  url: string,
): Promise<PairingTicket> =>
  runMcpCommand(
    workspaceRoot,
    ["detected-pair-request", slug, url],
    assertMcpDesktopAvailable,
  );

export const waitForDetectedPairing = (
  workspaceRoot: string | null,
  ticket: PairingTicket,
): Promise<PairingResult> =>
  runMcpCommand(
    workspaceRoot,
    ["detected-pair-wait", ticket.slug, JSON.stringify(ticket)],
    assertMcpDesktopAvailable,
  );

export const cancelDetectedPairing = (
  workspaceRoot: string | null,
  ticket: PairingTicket,
): Promise<{ slug: string }> =>
  runMcpCommand(
    workspaceRoot,
    ["detected-pair-cancel", ticket.slug, JSON.stringify(ticket)],
    assertMcpDesktopAvailable,
  );
