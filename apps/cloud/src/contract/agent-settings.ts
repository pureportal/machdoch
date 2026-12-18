import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import {
  allowedRepositoriesSchema,
  mcpConnectorInputSchema,
} from "../lib/agent-personalization";
import { cloudId } from "../lib/cloud-contract";

const TAG = "Agent settings";
const AREA = "agent";

export const agentConnector = z.object({
  id,
  name: z.string(),
  url: z.string(),
  authenticated: z.boolean(),
  createdAt: z.iso.datetime(),
});

const agentRepositories = z.object({
  repositoryIds: z
    .array(id)
    .describe("Repositories the Agent may work in. Empty allows all."),
});

export const agentSettingsContract = {
  listConnectors: operation({
    method: "GET",
    path: "/agent-connectors",
    operationId: "list_agent_connectors",
    summary: "List your Agent's MCP connectors",
    description:
      "Lists the MCP servers your machdoch.cloud Agent can use. Tokens are never returned.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object(cursorQuery))
    .output(page(agentConnector)),
  addConnector: operation({
    method: "POST",
    path: "/agent-connectors",
    operationId: "add_agent_connector",
    summary: "Add an MCP connector",
    description:
      "Connects an MCP server to your Agent after checking that it offers tools.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    mcp: "excluded",
    reason: "Connector tokens are entered in settings.",
    access: "session",
  })
    .input(mcpConnectorInputSchema)
    .output(agentConnector),
  removeConnector: operation({
    method: "DELETE",
    path: "/agent-connectors/{connectorId}",
    operationId: "remove_agent_connector",
    summary: "Remove an MCP connector",
    description: "Disconnects an MCP server from your Agent.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(
      z.object({
        connectorId: cloudId.describe(
          "Connector ID. Find connectors with list_agent_connectors.",
        ),
      }),
    )
    .output(z.void()),
  getRepositories: operation({
    method: "GET",
    path: "/agent-repositories",
    operationId: "get_agent_repositories",
    summary: "Get your Agent's repositories",
    description: "Returns the repositories your Agent may work in.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(agentRepositories),
  updateRepositories: operation({
    method: "PUT",
    path: "/agent-repositories",
    operationId: "update_agent_repositories",
    summary: "Limit your Agent's repositories",
    description:
      "Replaces the repositories your Agent may work in. An empty list allows all connected repositories.",
    tag: TAG,
    area: AREA,
  })
    .input(allowedRepositoriesSchema)
    .output(agentRepositories),
};
