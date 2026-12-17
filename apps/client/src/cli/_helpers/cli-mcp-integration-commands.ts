import { mcpClientManager } from "../../core/mcp/client.js";
import {
  connectIntegration,
  disconnectIntegration,
  listIntegrationStates,
} from "../../core/mcp/integrations/connections.js";
import type { McpCliOptions, ParsedCliArgs } from "./cli-args-types.js";
import { writeStdoutLine } from "./cli-io.js";

const print = (args: ParsedCliArgs, value: unknown, line: string): void => {
  writeStdoutLine(args.json ? JSON.stringify(value, null, 2) : line);
};

const requireSlug = (options: McpCliOptions): string => {
  if (!options.serverId) throw new Error("Expected an integration slug.");
  return options.serverId;
};

export const runMcpIntegrationCommand = async (
  args: ParsedCliArgs,
  options: McpCliOptions,
): Promise<void> => {
  switch (options.action) {
    case "integrations": {
      const integrations = await listIntegrationStates();
      print(
        args,
        { integrations },
        integrations
          .map(
            (integration) =>
              `${integration.slug} ${integration.connected ? `connected ${integration.origin}` : "not connected"}`,
          )
          .join("\n"),
      );
      return;
    }
    case "integration-connect": {
      const result = await connectIntegration({
        workspaceRoot: args.workspaceRoot,
        slug: requireSlug(options),
        ...(options.target ? { origin: options.target } : {}),
        manager: mcpClientManager,
      });
      print(args, result, `${result.slug} ${result.status} ${result.origin}`);
      return;
    }
    case "integration-disconnect": {
      const result = await disconnectIntegration({
        workspaceRoot: args.workspaceRoot,
        slug: requireSlug(options),
        manager: mcpClientManager,
      });
      print(
        args,
        result,
        `${result.slug} disconnected${result.revoked ? "" : `; revocation failed: ${result.revocationError}`}`,
      );
      return;
    }
    default:
      throw new Error(`${options.action} is not an integration command.`);
  }
};
