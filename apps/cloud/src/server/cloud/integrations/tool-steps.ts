import type { ApiHandler } from "@pureportal/api";
import { fillStepArguments, type AppSlug } from "@pureportal/catalog";
import { ToolUnavailableError } from "@pureportal/host";
import { createOperationCaller, type McpEndpoint } from "@pureportal/server";
import type { AutomationAction } from "../../../lib/cloud-automation-contract";
import type { CloudActor } from "../../../lib/cloud-contract";
import { CloudError } from "../access";
import type { CloudIntegrations } from "./cloud-integrations";
import { completedCall, resultText } from "./tool-results";

export type CallToolAction = Extract<AutomationAction, { kind: "call_tool" }>;

export interface OwnApi {
  api: ApiHandler;
  mcp: McpEndpoint;
}

export class CloudToolSteps {
  constructor(
    private readonly integrations: CloudIntegrations,
    private readonly origin: string,
    private readonly ownApi: () => Promise<OwnApi>,
  ) {}

  async run(
    owner: CloudActor,
    action: CallToolAction,
    event: unknown,
    requestId: string,
  ): Promise<string> {
    const args = fillStepArguments(
      {
        app: action.app as AppSlug,
        tool: action.tool,
        arguments: action.arguments,
      },
      { inputs: action.inputs, event },
    );
    return action.connectionId === null
      ? this.runOwn(owner, action.tool, args, requestId)
      : this.runConnected(owner, action.connectionId, action.tool, args);
  }

  async callOwn(
    owner: CloudActor,
    tool: string,
    args: Record<string, unknown>,
    requestId: string,
  ): Promise<{ title: string; value: Record<string, unknown> }> {
    const { api, mcp } = await this.ownApi();
    const operation = mcp.operations.find((entry) => entry.name === tool);
    if (!operation)
      throw new CloudError(422, "tool_unavailable", `${tool} is unavailable.`);
    const outcome = await createOperationCaller(api, this.origin)(
      operation,
      args,
      {
        userId: owner.userId,
        tenantId: owner.organizationId,
        scopes: ["mcp:read", "mcp:write", "mcp:execute"],
        via: "app",
        grantId: null,
        clientId: null,
      },
      requestId,
    );
    if (!outcome.ok) throw new CloudError(422, outcome.code, outcome.message);
    return { title: operation.title, value: outcome.value };
  }

  private async runOwn(
    owner: CloudActor,
    tool: string,
    args: Record<string, unknown>,
    requestId: string,
  ): Promise<string> {
    const { title, value } = await this.callOwn(owner, tool, args, requestId);
    return typeof value.identifier === "string"
      ? `${title}: ${value.identifier}`
      : title;
  }

  private async runConnected(
    owner: CloudActor,
    connectionId: string,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const connection = await this.integrations.usableConnection(
      owner,
      connectionId,
    );
    const session = await this.integrations.host.open(connection.id);
    try {
      const result = await completedCall(session, tool, args);
      if (result.isError)
        throw new CloudError(
          422,
          "integration_failed",
          resultText(result, 500),
        );
      return `${tool} in ${connection.name}`;
    } catch (error) {
      if (error instanceof ToolUnavailableError)
        throw new CloudError(
          409,
          "integration_tool_changed",
          `${connection.name} changed ${tool}. Review it in Integrations.`,
        );
      throw error;
    } finally {
      await session.close();
    }
  }
}
