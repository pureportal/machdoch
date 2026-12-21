import { INTEGRATIONS, type Integration } from "@pureportal/catalog";
import { MCP_OAUTH_REDIRECT_URL } from "../client-identity.js";
import type {
  McpAuthConfig,
  McpPresetDefinition,
  McpToolOverride,
} from "../types.js";

const integrationOriginTemplate = (slug: string): string =>
  `\${env:${slug.toUpperCase().replaceAll("-", "_")}_ORIGIN}`;

export const integrationMcpUrl = (origin: string): string =>
  new URL("/mcp", origin).href;

export const usesPairing = (integration: Integration): boolean =>
  integration.app.server?.kind === "lan";

const toolOverrides = (
  integration: Integration,
): Record<string, McpToolOverride> =>
  Object.fromEntries(
    Object.entries(integration.tools).map(([name, settings]) => [
      name,
      {
        effect: settings.effect,
        riskLevel: settings.risk,
        readOnlyInAskMode:
          settings.effect === "read" || settings.effect === "external-read",
        ...(settings.approval === "always"
          ? { approval: "always" as const }
          : {}),
      },
    ]),
  );

const integrationAuth = (integration: Integration): McpAuthConfig =>
  usesPairing(integration)
    ? { type: "bearer", tokenKeychain: integration.app.slug }
    : {
        type: "oauth",
        redirectUrl: MCP_OAUTH_REDIRECT_URL,
        scopes: [...integration.scopes],
      };

const purePortalPreset = (integration: Integration): McpPresetDefinition => {
  const { app } = integration;
  const origin =
    app.server?.kind === "hosted"
      ? app.server.origin
      : integrationOriginTemplate(app.slug);
  const tools = Object.values(integration.tools);
  return {
    id: app.slug,
    title: app.name,
    description: app.description,
    server: {
      id: app.slug,
      title: app.name,
      enabled: false,
      preset: app.slug,
      transport: { type: "streamable-http", url: `${origin}/mcp` },
      auth: integrationAuth(integration),
      exposure: { mode: "hybrid", directTools: true },
      securityProfile: "balanced",
      timeoutMs: Math.max(...tools.map((settings) => settings.timeoutMs)),
      maxTotalTimeoutMs: 120_000,
      maxResponseChars: Math.max(
        ...tools.map((settings) => settings.maxResponseChars),
      ),
      toolOverrides: toolOverrides(integration),
    },
  };
};

const CONNECTABLE_SERVERS = new Set(["hosted", "self-hosted", "lan"]);

export const PUREPORTAL_INTEGRATIONS: readonly Integration[] =
  INTEGRATIONS.filter((integration) =>
    CONNECTABLE_SERVERS.has(integration.app.server?.kind ?? ""),
  );

export const PUREPORTAL_PRESETS: readonly McpPresetDefinition[] =
  PUREPORTAL_INTEGRATIONS.map(purePortalPreset);
