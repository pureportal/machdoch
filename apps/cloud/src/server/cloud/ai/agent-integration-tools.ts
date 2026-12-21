import { integrationBySlug } from "@pureportal/catalog";
import {
  carriesDataFromOtherServers,
  decideApproval,
  type HostSession,
  type HostTool,
  type ResultSource,
} from "@pureportal/host";
import type { AgentModelToolSpec } from "@machdoch/model-runtime/types";
import type { AgentAction } from "../../../lib/cloud-chat-contract";
import type { CloudActor } from "../../../lib/cloud-contract";
import type { CloudIntegrations } from "../integrations/cloud-integrations";
import { completedCall, resultText } from "../integrations/tool-results";
import { loggedError } from "../logged-error";
import type { AgentProposal } from "./agent-tool";

const maximumIntegrationToolBytes = 32_000;
const maximumOutputCharacters = 12_000;
const maximumDescriptionCharacters = 1_000;
const maximumArgumentCharacters = 4_000;

type IntegrationProposal = Omit<
  Extract<AgentAction, { kind: "integration_tool" }>,
  "id" | "state" | "error" | "result"
>;

interface IntegrationRoute {
  session: HostSession;
  tool: HostTool;
}

export interface IntegrationCall {
  output: string;
  isError: boolean;
  label: string;
  proposal?: AgentProposal;
}

export async function integrationToolBytes(
  integrations: CloudIntegrations,
  actor: CloudActor,
): Promise<number> {
  return (await integrations.usable(actor)).length
    ? maximumIntegrationToolBytes
    : 0;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

export class AgentIntegrationTools {
  private readonly sources: ResultSource[] = [];

  private constructor(
    readonly specs: AgentModelToolSpec[],
    private readonly routes: Map<string, IntegrationRoute>,
    private readonly sessions: HostSession[],
  ) {}

  static async open(
    integrations: CloudIntegrations,
    actor: CloudActor,
  ): Promise<AgentIntegrationTools> {
    const specs: AgentModelToolSpec[] = [];
    const routes = new Map<string, IntegrationRoute>();
    const sessions: HostSession[] = [];
    let bytes = 0;
    for (const connection of await integrations.usable(actor)) {
      let session: HostSession | undefined;
      let tools: HostTool[];
      try {
        session = await integrations.host.open(connection.id);
        tools = await session.tools();
      } catch (error) {
        await session?.close();
        console.error(
          `Integration ${connection.name} is unavailable:`,
          loggedError(error),
        );
        continue;
      }
      sessions.push(session);
      for (const tool of tools) {
        if (!tool.modelVisible || tool.pin !== "pinned") continue;
        const spec: AgentModelToolSpec = {
          name: tool.namespacedName,
          description: `${(tool.tool.description ?? tool.tool.title ?? tool.tool.name).slice(0, maximumDescriptionCharacters)} (${connection.name})`,
          inputSchema: tool.tool.inputSchema as Record<string, unknown>,
        };
        const size = Buffer.byteLength(JSON.stringify(spec), "utf8");
        if (routes.has(spec.name) || bytes + size > maximumIntegrationToolBytes)
          continue;
        bytes += size;
        specs.push(spec);
        routes.set(spec.name, { session, tool });
      }
    }
    return new AgentIntegrationTools(specs, routes, sessions);
  }

  has(name: string): boolean {
    return this.routes.has(name);
  }

  async call(name: string, input: unknown): Promise<IntegrationCall> {
    const { session, tool } = this.routes.get(name)!;
    const connection = session.connection;
    const args =
      input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    const title = tool.tool.title ?? tool.tool.name;
    const setting = connection.integration
      ? integrationBySlug(connection.integration)?.tools[tool.tool.name]
      : undefined;
    const decision = decideApproval({
      tool: tool.tool,
      mode: connection.approval,
      ...(setting ? { setting } : {}),
      crossServer: carriesDataFromOtherServers(
        args,
        connection.id,
        this.sources,
      ),
    });
    if (decision.ask) {
      const proposal: IntegrationProposal = {
        kind: "integration_tool",
        title: `${title} in ${connection.name}`,
        fields: Object.entries(args).map(([label, value]) => ({
          label,
          value: (typeof value === "string"
            ? value
            : JSON.stringify(value)
          ).slice(0, maximumArgumentCharacters),
        })),
        connectionId: connection.id,
        tool: tool.tool.name,
        arguments: args,
      };
      return {
        output: JSON.stringify({
          proposed: true,
          detail: `${title} waits for confirmation in the chat.`,
        }),
        isError: false,
        label: `Proposed ${title} in ${connection.name}`,
        proposal,
      };
    }
    try {
      const result = await completedCall(session, tool.tool.name, args);
      const output = resultText(result, maximumOutputCharacters);
      this.sources.push({ connectionId: connection.id, text: output });
      const failed = result.isError === true;
      return {
        output,
        isError: failed,
        label: `${failed ? "Failed" : "Used"} ${connection.name} ${title}`,
      };
    } catch (error) {
      return {
        output: JSON.stringify({ error: errorText(error) }),
        isError: true,
        label: `${connection.name} ${title} failed`,
      };
    }
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.sessions.map((session) => session.close()));
  }
}
