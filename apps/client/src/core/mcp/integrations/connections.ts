import type { Integration } from "@pureportal/catalog";
import type {
  McpClientManager,
  McpInteractiveOAuthOptions,
} from "../client.js";
import { loadUserMcpConfig, updateUserMcpConfig } from "../config.js";
import { deleteKeychainSecret, readKeychainSecret } from "../keychain.js";
import type { McpEffectiveServerConfig, McpServerOverride } from "../types.js";
import {
  normalizeIntegrationOrigin,
  resolveIntegrationMcpUrl,
} from "./origin.js";
import { PUREPORTAL_INTEGRATIONS, usesPairing } from "./presets.js";
import { disableRecipesUsing } from "./recipes.js";
import { revokeAccessToken, revokeOAuthGrant } from "./revoke.js";

export interface IntegrationState {
  slug: string;
  name: string;
  description: string;
  defaultOrigin: string | null;
  origin: string | null;
  connected: boolean;
  managed: boolean;
  pairing: boolean;
}

export interface IntegrationConnectResult {
  slug: string;
  origin: string;
  status: "authorized" | "authorization-required";
}

export interface IntegrationDisconnectResult {
  slug: string;
  revoked: boolean;
  revocationError?: string;
}

const findIntegration = (slug: string): Integration => {
  const integration = PUREPORTAL_INTEGRATIONS.find(
    (candidate) => candidate.app.slug === slug,
  );
  if (!integration) throw new Error(`Unknown PurePortal integration ${slug}.`);
  return integration;
};

const hostedOrigin = (integration: Integration): string | null =>
  integration.app.server?.kind === "hosted"
    ? integration.app.server.origin
    : null;

const hasGrant = (server: McpEffectiveServerConfig): boolean =>
  server.auth?.type === "bearer"
    ? Boolean(server.auth.tokenKeychain)
    : server.auth?.type === "oauth" &&
      Boolean(server.auth.accessToken || server.auth.refreshToken);

const serverOrigin = (server: McpEffectiveServerConfig): string | null =>
  server.transport.type !== "stdio" && URL.canParse(server.transport.url)
    ? new URL(server.transport.url).origin
    : null;

export const listIntegrationStates = async (): Promise<IntegrationState[]> => {
  const config = await loadUserMcpConfig();
  return PUREPORTAL_INTEGRATIONS.map((integration) => {
    const server = config.servers.find(
      (candidate) =>
        candidate.id === integration.app.slug &&
        candidate.preset === integration.app.slug,
    );
    const connected = Boolean(server?.enabled && hasGrant(server));
    return {
      slug: integration.app.slug,
      name: integration.app.name,
      description: integration.app.description,
      defaultOrigin: hostedOrigin(integration),
      origin: server?.enabled ? serverOrigin(server) : null,
      connected,
      managed: Boolean(server?.sources.includes("managed")),
      pairing: usesPairing(integration),
    };
  });
};

const connectionOverride = (
  slug: string,
  mcpUrl: string,
  current: McpServerOverride | undefined,
): McpServerOverride => {
  const sameEndpoint =
    current?.transport?.type === "streamable-http" &&
    current.transport.url === mcpUrl;
  return {
    ...(sameEndpoint ? current : {}),
    id: slug,
    preset: slug,
    enabled: true,
    transport: { type: "streamable-http", url: mcpUrl },
  };
};

export const connectIntegration = async ({
  workspaceRoot,
  slug,
  origin,
  manager,
  fetchFn = fetch,
  openAuthorizationUrl,
}: {
  workspaceRoot: string;
  slug: string;
  origin?: string;
  manager: McpClientManager;
  fetchFn?: typeof fetch;
  openAuthorizationUrl?: McpInteractiveOAuthOptions["openAuthorizationUrl"];
}): Promise<IntegrationConnectResult> => {
  const integration = findIntegration(slug);
  if (usesPairing(integration))
    throw new Error(`Connect ${integration.app.name} from Detected.`);
  const requestedOrigin = origin ?? hostedOrigin(integration);
  if (!requestedOrigin)
    throw new Error(`Enter the domain of your ${integration.app.name} server.`);
  const normalizedOrigin = normalizeIntegrationOrigin(requestedOrigin);
  const mcpUrl = await resolveIntegrationMcpUrl(normalizedOrigin, fetchFn);
  await updateUserMcpConfig((config) => {
    const servers = config.servers ?? [];
    const current = servers.find((server) => server.id === slug);
    return {
      ...config,
      servers: [
        ...servers.filter((server) => server.id !== slug),
        connectionOverride(slug, mcpUrl, current),
      ],
    };
  });
  await manager.closeServer(workspaceRoot, slug);
  const result = await manager.authorizeOAuth(workspaceRoot, slug, {
    configurationScope: "user",
    ...(openAuthorizationUrl ? { openAuthorizationUrl } : {}),
  });
  return { slug, origin: normalizedOrigin, status: result.status };
};

const revokePairedToken = async (
  server: McpEffectiveServerConfig,
  tokenKeychain: string,
  fetchFn: typeof fetch,
): Promise<void> => {
  const origin = serverOrigin(server);
  if (!origin) throw new Error("The server address is unknown.");
  const token = await readKeychainSecret(tokenKeychain);
  if (!token) throw new Error("The system keychain no longer holds the token.");
  await revokeAccessToken(origin, token, fetchFn);
};

const revokeServerAccess = async (
  server: McpEffectiveServerConfig | undefined,
  fetchFn: typeof fetch,
): Promise<
  Pick<IntegrationDisconnectResult, "revoked" | "revocationError">
> => {
  try {
    if (server?.auth?.type === "bearer" && server.auth.tokenKeychain)
      await revokePairedToken(server, server.auth.tokenKeychain, fetchFn);
    if (server?.auth?.type === "oauth" && hasGrant(server))
      await revokeOAuthGrant(server.auth, fetchFn);
    return { revoked: true };
  } catch (error) {
    return {
      revoked: false,
      revocationError: error instanceof Error ? error.message : String(error),
    };
  }
};

export const disconnectIntegration = async ({
  workspaceRoot,
  slug,
  manager,
  fetchFn = fetch,
}: {
  workspaceRoot: string;
  slug: string;
  manager: McpClientManager;
  fetchFn?: typeof fetch;
}): Promise<IntegrationDisconnectResult> => {
  findIntegration(slug);
  const config = await loadUserMcpConfig();
  const server = config.servers.find((candidate) => candidate.id === slug);
  if (server?.sources.includes("managed"))
    throw new Error("This integration is managed by your organization.");
  await disableRecipesUsing(workspaceRoot, slug);
  await manager.closeServer(workspaceRoot, slug);
  const revocation = await revokeServerAccess(server, fetchFn);
  if (server?.auth?.type === "bearer" && server.auth.tokenKeychain)
    await deleteKeychainSecret(server.auth.tokenKeychain);
  await updateUserMcpConfig((current) => ({
    ...current,
    servers: (current.servers ?? []).filter((entry) => entry.id !== slug),
  }));
  return { slug, ...revocation };
};
