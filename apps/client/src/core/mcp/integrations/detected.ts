import { createHash } from "node:crypto";
import { appBySlug } from "@pureportal/catalog";
import {
  browseLanServers,
  readLocalServers,
  type LanServer,
  type LocalServer,
} from "@pureportal/discovery";
import { loadUserMcpConfig, updateUserMcpConfig } from "../config.js";
import type { McpEffectiveServerConfig, McpServerOverride } from "../types.js";
import { PUREPORTAL_INTEGRATIONS, usesPairing } from "./presets.js";

const LAN_BROWSE_MS = 1_500;

export type DetectedServer =
  | {
      source: "local";
      slug: string;
      name: string;
      server: LocalServer;
      fingerprint: string;
    }
  | {
      source: "lan";
      slug: string;
      name: string;
      host: string;
      origin: string;
      url: string;
      connect: "oauth" | "pairing" | null;
    };

export interface DetectedServers {
  servers: DetectedServer[];
  errors: string[];
}

const localServerFingerprint = (server: LocalServer): string =>
  createHash("sha256")
    .update(
      JSON.stringify(
        "url" in server
          ? [server.name, server.url]
          : [server.name, server.command, server.args],
      ),
    )
    .digest("hex");

const browseLan = (durationMs: number): Promise<LanServer[]> =>
  new Promise((resolve) => {
    const browser = browseLanServers(() => undefined);
    setTimeout(() => {
      const servers = browser.servers();
      browser.stop();
      resolve(servers);
    }, durationMs);
  });

const readLocal = async (): Promise<{
  servers: Record<string, LocalServer>;
  errors: string[];
}> => {
  try {
    return await readLocalServers();
  } catch (error) {
    return {
      servers: {},
      errors: [error instanceof Error ? error.message : String(error)],
    };
  }
};

const answerAddressUrl = (server: LanServer): string => {
  const url = new URL(server.url);
  url.hostname = server.address.includes(":")
    ? `[${server.address}]`
    : server.address;
  return url.href;
};

const serverOrigin = (server: McpEffectiveServerConfig): string | null =>
  server.transport.type !== "stdio" && URL.canParse(server.transport.url)
    ? new URL(server.transport.url).origin
    : null;

export const detectServers = async ({
  browse = () => browseLan(LAN_BROWSE_MS),
}: {
  browse?: () => Promise<LanServer[]>;
} = {}): Promise<DetectedServers> => {
  const [local, lan, config] = await Promise.all([
    readLocal(),
    browse(),
    loadUserMcpConfig(),
  ]);
  const enabled = config.servers.filter((server) => server.enabled);
  const configuredIds = new Set(enabled.map((server) => server.id));
  const configuredOrigins = new Set(enabled.map(serverOrigin));
  const connectKinds = new Map(
    PUREPORTAL_INTEGRATIONS.map((integration) => [
      integration.app.slug,
      usesPairing(integration) ? ("pairing" as const) : ("oauth" as const),
    ]),
  );
  const localServers: DetectedServer[] = Object.entries(local.servers)
    .filter(([slug]) => !configuredIds.has(slug))
    .map(([slug, server]) => ({
      source: "local",
      slug,
      name: server.name,
      server,
      fingerprint: localServerFingerprint(server),
    }));
  const lanServers = new Map<string, DetectedServer>();
  for (const server of lan) {
    const connect = connectKinds.get(server.app) ?? null;
    const url = connect === "pairing" ? answerAddressUrl(server) : server.url;
    const origin = new URL(url).origin;
    if (
      configuredOrigins.has(origin) ||
      (connect === "pairing" && configuredIds.has(server.app))
    )
      continue;
    lanServers.set(origin, {
      source: "lan",
      slug: server.app,
      name: appBySlug(server.app)?.name ?? server.name,
      host: server.host,
      origin,
      url,
      connect,
    });
  }
  return {
    servers: [...localServers, ...lanServers.values()],
    errors: local.errors,
  };
};

const localServerOverride = (
  slug: string,
  server: LocalServer,
): McpServerOverride => ({
  id: slug,
  title: server.name,
  enabled: true,
  transport:
    "url" in server
      ? { type: "streamable-http", url: server.url }
      : { type: "stdio", command: server.command, args: server.args },
});

export const connectLocalServer = async (
  slug: string,
  fingerprint: string,
): Promise<{ slug: string }> => {
  const { servers } = await readLocalServers();
  const server = servers[slug];
  if (!server || localServerFingerprint(server) !== fingerprint)
    throw new Error(`${server?.name ?? slug} changed. Review it again.`);
  await updateUserMcpConfig((config) => ({
    ...config,
    servers: [
      ...(config.servers ?? []).filter((entry) => entry.id !== slug),
      localServerOverride(slug, server),
    ],
  }));
  return { slug };
};
