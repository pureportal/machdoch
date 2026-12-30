import { randomUUID } from "node:crypto";
import type {
  AgentControlEndpoint,
  AgentLiveState,
} from "@machdoch/fleet-protocol/task-thinking";
import type { RuntimeProvider } from "@machdoch/fleet-protocol/runtime-options";
import type { McpElicitationHandler } from "../mcp/types.js";
import { AgentLiveTracker } from "./agent-live-tracker.js";
import { startAgentTaskControlServer } from "./agent-task-control-server.js";
import type { AgentToolDefinition } from "./agent-tools-shared.js";
import { createAskUserTool } from "./ask-user-tool.js";
import type { TurnInbox } from "./turn-inbox.js";

export interface ApiLiveSession {
  readonly askUserTool: AgentToolDefinition;
  readonly elicit: McpElicitationHandler;
  close(): Promise<void>;
}

/**
 * Lets the user steer, stop and answer a run of Machdoch's own agent loop, the
 * way the agent CLIs do. Messages wait in the inbox until the next model call.
 */
export const startApiLiveSession = async (options: {
  provider: RuntimeProvider;
  model: string;
  questionTimeoutMs: number | undefined;
  inbox: TurnInbox;
  interrupt(): void;
  publish(extras: {
    agentLive?: AgentLiveState;
    agentControl?: AgentControlEndpoint | null;
  }): void;
}): Promise<ApiLiveSession> => {
  const live = new AgentLiveTracker(
    {
      provider: options.provider,
      transport: "api",
      capabilities: [],
      model: options.model,
    },
    (agentLive) => options.publish({ agentLive }),
  );
  const questions = createAskUserTool(live, options.questionTimeoutMs);
  const server = await startAgentTaskControlServer({
    answer: questions.answer,
    interrupt: options.interrupt,
    steer: (text) => {
      const id = randomUUID();
      live.recordSteer(id, text, "pending");
      options.inbox.add({
        text,
        fromUser: true,
        onDelivered: () => live.recordSteer(id, text, "delivered"),
      });
    },
  });
  live.setCapabilities(server.endpoint.capabilities);
  live.flush();
  options.publish({ agentControl: server.endpoint });
  return {
    askUserTool: questions.definition,
    elicit: questions.elicit,
    close: async () => {
      questions.close();
      live.failPendingSteers(
        "The run ended before the agent read this message.",
      );
      live.close();
      options.publish({ agentControl: null });
      await server.close();
    },
  };
};
