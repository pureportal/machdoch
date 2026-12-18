import { mcpClientManager } from "../../core/mcp/client.js";
import {
  connectIntegration,
  disconnectIntegration,
  listIntegrationStates,
} from "../../core/mcp/integrations/connections.js";
import {
  connectLocalServer,
  detectServers,
} from "../../core/mcp/integrations/detected.js";
import {
  cancelPairing,
  type PairingTicket,
  parsePairingTicket,
  requestPairing,
  waitForPairing,
} from "../../core/mcp/integrations/pairing.js";
import {
  disableRecipe,
  enableRecipe,
  listRecipeStates,
} from "../../core/mcp/integrations/recipes.js";
import type { McpCliOptions, ParsedCliArgs } from "./cli-args-types.js";
import { writeStdoutLine } from "./cli-io.js";

const print = (args: ParsedCliArgs, value: unknown, line: string): void => {
  writeStdoutLine(args.json ? JSON.stringify(value, null, 2) : line);
};

const requireSlug = (options: McpCliOptions): string => {
  if (!options.serverId) throw new Error("Expected an integration slug.");
  return options.serverId;
};

const requireTicket = (options: McpCliOptions): PairingTicket => {
  if (!options.target) throw new Error("Expected the pairing ticket.");
  return parsePairingTicket(requireSlug(options), options.target);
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
        `${result.slug} disconnected${result.revocationError ? `; revocation failed: ${result.revocationError}` : ""}`,
      );
      return;
    }
    case "detected": {
      const detected = await detectServers();
      print(
        args,
        detected,
        detected.servers
          .map((server) =>
            server.source === "lan"
              ? `${server.slug} lan ${server.url}`
              : `${server.slug} local ${server.fingerprint}`,
          )
          .join("\n"),
      );
      return;
    }
    case "detected-connect": {
      if (!options.target) throw new Error("Expected the server fingerprint.");
      const result = await connectLocalServer(
        requireSlug(options),
        options.target,
      );
      print(args, result, `${result.slug} connected`);
      return;
    }
    case "detected-pair-request": {
      if (!options.target) throw new Error("Expected the MCP URL.");
      const ticket = await requestPairing({
        slug: requireSlug(options),
        url: options.target,
      });
      print(args, ticket, JSON.stringify(ticket));
      return;
    }
    case "detected-pair-wait": {
      const result = await waitForPairing({
        workspaceRoot: args.workspaceRoot,
        ticket: requireTicket(options),
        manager: mcpClientManager,
      });
      print(args, result, `${result.slug} ${result.status} ${result.url}`);
      return;
    }
    case "detected-pair-cancel": {
      const result = await cancelPairing({ ticket: requireTicket(options) });
      print(args, result, `${result.slug} cancelled`);
      return;
    }
    case "recipes": {
      const recipes = await listRecipeStates(
        args.workspaceRoot,
        await listIntegrationStates(),
      );
      print(
        args,
        { recipes },
        recipes
          .map(
            (recipe) =>
              `${recipe.id} ${recipe.enabled ? "enabled" : "not enabled"}`,
          )
          .join("\n"),
      );
      return;
    }
    case "recipe-enable": {
      if (!options.serverId) throw new Error("Expected a recipe ID.");
      const result = await enableRecipe({
        workspaceRoot: args.workspaceRoot,
        id: options.serverId,
        integrations: await listIntegrationStates(),
        manager: mcpClientManager,
      });
      print(args, result, `${result.id} enabled`);
      return;
    }
    case "recipe-disable": {
      if (!options.serverId) throw new Error("Expected a recipe ID.");
      const result = await disableRecipe({
        workspaceRoot: args.workspaceRoot,
        id: options.serverId,
      });
      print(args, result, `${result.id} disabled`);
      return;
    }
    default:
      throw new Error(`${options.action} is not an integration command.`);
  }
};
