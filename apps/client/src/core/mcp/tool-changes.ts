import { z } from "zod";
import {
  getEnabledMcpServer,
  listEnabledMcpServers,
  loadMcpConfig,
  loadMcpDiscoveryCache,
} from "./config.js";
import {
  approveMcpToolChange,
  declineMcpToolChange,
  loadMcpToolPins,
  reviewMcpToolPins,
  serverToolPins,
  type McpToolChange,
} from "./tool-pins.js";
import type { McpDiscoveredTool, McpEffectiveServerConfig } from "./types.js";

export interface McpServerToolChanges {
  serverId: string;
  serverTitle: string;
  changes: McpToolChange[];
}

export interface McpToolChangeDecision {
  serverId: string;
  name: string;
  definitionHash: string | null;
}

export const listMcpToolChanges = async (
  workspaceRoot: string,
): Promise<McpServerToolChanges[]> => {
  const [config, cache, pins] = await Promise.all([
    loadMcpConfig(workspaceRoot),
    loadMcpDiscoveryCache(workspaceRoot),
    loadMcpToolPins(),
  ]);
  return listEnabledMcpServers(config).flatMap((server) => {
    const discovery = cache.servers[server.id];
    const changes = discovery
      ? reviewMcpToolPins(serverToolPins(pins, server), discovery.tools)
      : [];
    return changes.length > 0
      ? [
          {
            serverId: server.id,
            serverTitle: server.title ?? server.id,
            changes,
          },
        ]
      : [];
  });
};

const loadReviewTarget = async (
  workspaceRoot: string,
  serverId: string,
): Promise<{
  server: McpEffectiveServerConfig;
  tools: McpDiscoveredTool[];
}> => {
  const [config, cache] = await Promise.all([
    loadMcpConfig(workspaceRoot),
    loadMcpDiscoveryCache(workspaceRoot),
  ]);
  const server = getEnabledMcpServer(config, serverId);
  const discovery = cache.servers[serverId];
  if (!server || !discovery)
    throw new Error(`MCP server \`${serverId}\` has no tools to review.`);
  return { server, tools: discovery.tools };
};

export const approveToolChange = async (
  workspaceRoot: string,
  decision: McpToolChangeDecision,
): Promise<void> => {
  const { server, tools } = await loadReviewTarget(
    workspaceRoot,
    decision.serverId,
  );
  await approveMcpToolChange(
    server,
    tools,
    decision.name,
    decision.definitionHash,
  );
};

export const declineToolChange = async (
  workspaceRoot: string,
  decision: McpToolChangeDecision,
): Promise<void> => {
  if (!decision.definitionHash)
    throw new Error("A removed MCP tool cannot be kept disabled.");
  const { server, tools } = await loadReviewTarget(
    workspaceRoot,
    decision.serverId,
  );
  await declineMcpToolChange(
    server,
    tools,
    decision.name,
    decision.definitionHash,
  );
};

const decisionSchema = z.strictObject({
  name: z.string().min(1),
  definitionHash: z.string().min(1).nullable(),
});

export const parseToolChangeDecision = (
  serverId: string,
  value: string,
): McpToolChangeDecision => ({
  serverId,
  ...decisionSchema.parse(JSON.parse(value)),
});
