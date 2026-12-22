import {
  approveToolChange,
  declineToolChange,
  listMcpToolChanges,
  parseToolChangeDecision,
} from "../../core/mcp/tool-changes.js";
import type { McpCliOptions, ParsedCliArgs } from "./cli-args-types.js";
import { writeStdoutLine } from "./cli-io.js";

const print = (args: ParsedCliArgs, value: unknown, line: string): void => {
  writeStdoutLine(args.json ? JSON.stringify(value, null, 2) : line);
};

const requireDecision = (options: McpCliOptions) => {
  if (!options.serverId || !options.target)
    throw new Error("Expected a server id and the tool change.");
  return parseToolChangeDecision(options.serverId, options.target);
};

export const runMcpToolChangeCommand = async (
  args: ParsedCliArgs,
  options: McpCliOptions,
): Promise<void> => {
  switch (options.action) {
    case "tool-changes": {
      const servers = await listMcpToolChanges(args.workspaceRoot);
      print(
        args,
        { servers },
        servers
          .flatMap((server) =>
            server.changes.map(
              (change) =>
                `${server.serverId} ${change.name} ${change.declined ? "declined" : change.kind}`,
            ),
          )
          .join("\n"),
      );
      return;
    }
    case "tool-change-approve": {
      const decision = requireDecision(options);
      await approveToolChange(args.workspaceRoot, decision);
      print(args, decision, `${decision.serverId} ${decision.name} approved`);
      return;
    }
    case "tool-change-decline": {
      const decision = requireDecision(options);
      await declineToolChange(args.workspaceRoot, decision);
      print(args, decision, `${decision.serverId} ${decision.name} disabled`);
      return;
    }
    default:
      throw new Error(`${options.action} is not a tool change command.`);
  }
};
