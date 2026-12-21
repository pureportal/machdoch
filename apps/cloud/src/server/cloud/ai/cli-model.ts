import {
  AiError,
  run,
  type AiConnection,
  type AiErrorCode,
  type AiMcpServer,
} from "@pureportal/ai";
import type { CloudCliProvider } from "@machdoch/fleet-protocol/cloud-providers";
import { agentModelUsage } from "@machdoch/model-runtime/kit-model-adapter";
import type {
  AgentModelAdapter,
  AgentModelStartParams,
  AgentModelTurn,
} from "@machdoch/model-runtime/types";
import { kitCliProviders } from "./cli-connection";

export interface CliModelConnection {
  provider: CloudCliProvider;
  model: string;
  connection: AiConnection;
}

type CliFailureCode =
  | "cli_unavailable"
  | "cli_authentication"
  | "cli_stalled"
  | "cli_failed"
  | "provider_rate_limited"
  | "provider_model_unavailable";

const failureCodes: Partial<Record<AiErrorCode, CliFailureCode>> = {
  disabled: "cli_unavailable",
  not_installed: "cli_unavailable",
  not_signed_in: "cli_authentication",
  stalled: "cli_stalled",
  usage_limit: "provider_rate_limited",
  model_unavailable: "provider_model_unavailable",
};

export class CliModelFailure extends Error {
  constructor(
    readonly code: CliFailureCode,
    message: string,
  ) {
    super(message);
  }
}

async function runCliTurn(
  cli: CliModelConnection,
  mcpServers: Readonly<Record<string, AiMcpServer>>,
  parameters: AgentModelStartParams,
): Promise<AgentModelTurn> {
  const images = (parameters.imageInputs ?? []).flatMap(
    ({ mediaType, data }) =>
      mediaType === "image/heic" || mediaType === "image/heif"
        ? []
        : [{ mediaType, data }],
  );
  const result = await run({
    provider: kitCliProviders[cli.provider],
    connection: cli.connection,
    model: cli.model,
    instructions: parameters.systemPrompt,
    prompt: parameters.userPrompt,
    ...(images.length ? { images } : {}),
    ...(Object.keys(mcpServers).length ? { mcpServers } : {}),
    ...(parameters.tools.length
      ? {
          functionTools: parameters.tools.map(
            ({ name, description, inputSchema }) => ({
              name,
              description,
              inputSchema,
            }),
          ),
          toolChoice: parameters.toolChoice ?? "auto",
        }
      : {}),
    ...(parameters.structuredOutput
      ? {
          outputSchema: parameters.structuredOutput.schema as Record<
            string,
            unknown
          >,
        }
      : {}),
    ...(parameters.signal ? { signal: parameters.signal } : {}),
    onEvent: (event) => {
      if (event.type === "text" && event.delta)
        parameters.onStreamEvent?.({ type: "text-delta", delta: event.delta });
    },
  });
  return {
    text:
      parameters.structuredOutput && result.structured !== null
        ? JSON.stringify(result.structured)
        : result.text,
    toolCalls: result.toolCalls.map(({ id, name, arguments: args }) => ({
      id,
      name,
      arguments: args,
    })),
    stopReason: result.toolCalls.length ? "tool_use" : "end_turn",
    usage: agentModelUsage(result.usage),
  };
}

export function createCliModelAdapter(
  cli: CliModelConnection,
  mcpServers: Readonly<Record<string, AiMcpServer>>,
): AgentModelAdapter {
  return {
    async startTurn(parameters): Promise<AgentModelTurn> {
      try {
        return await runCliTurn(cli, mcpServers, parameters);
      } catch (error) {
        if (!(error instanceof AiError) || error.code === "canceled")
          throw error;
        throw new CliModelFailure(
          failureCodes[error.code] ?? "cli_failed",
          error.message,
        );
      }
    },
    async continueTurn(): Promise<never> {
      throw new Error(
        "Each cloud inference call requires its complete request context.",
      );
    },
  };
}
