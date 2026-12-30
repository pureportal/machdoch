import type { AgentModelToolCall } from "@machdoch/model-runtime/types";
import {
  createToolErrorResult,
  type AgentToolDefinition,
} from "./agent-tools-shared.js";

const SEARCH_TOOLS_NAME = "search_tools";
const CALL_TOOL_NAME = "call_tool";
const MIN_DEFERRED_TOOLS = 10;
const MAX_SEARCH_RESULTS = 5;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const scoreTool = (
  { spec }: AgentToolDefinition,
  query: string,
  terms: readonly string[],
): number => {
  if (query === spec.name) return Number.POSITIVE_INFINITY;
  const nameParts = spec.name.split("_");
  const description = spec.description.toLowerCase();
  return terms.reduce(
    (score, term) =>
      score +
      (nameParts.includes(term)
        ? 6
        : spec.name.includes(term)
          ? 3
          : description.includes(term)
            ? 1
            : 0),
    0,
  );
};

const findTools = (
  tools: readonly AgentToolDefinition[],
  query: string,
): AgentToolDefinition[] => {
  const normalized = query.trim().toLowerCase();
  const terms = normalized.split(/[^a-z0-9]+/u).filter(Boolean);
  return tools
    .map((tool) => ({ tool, score: scoreTool(tool, normalized, terms) }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_SEARCH_RESULTS)
    .map(({ tool }) => tool);
};

const createSearchToolsDefinition = (
  deferred: readonly AgentToolDefinition[],
): AgentToolDefinition => ({
  spec: {
    name: SEARCH_TOOLS_NAME,
    description:
      "Look up tools that are not in your tool list, by name or by what they do. Returns their descriptions and input schemas. Run them with call_tool.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { query: { type: "string", minLength: 1 } },
      required: ["query"],
    },
  },
  backingTool: "utilities",
  riskLevel: "low",
  effect: "read",
  execute: async (args) => {
    const query = String(args.query);
    const matches = findTools(deferred, query);
    return {
      toolResult: {
        callId: "",
        name: SEARCH_TOOLS_NAME,
        output:
          matches.length > 0
            ? JSON.stringify(
                matches.map(({ spec }) => ({
                  name: spec.name,
                  description: spec.description,
                  inputSchema: spec.inputSchema,
                })),
              )
            : `No tool matches. Tools you can look up: ${deferred.map(({ spec }) => spec.name).join(", ")}`,
      },
      sections: [],
      traceLines: [
        `${SEARCH_TOOLS_NAME} -> ${matches.map(({ spec }) => spec.name).join(", ") || "no match"}`,
      ],
    };
  },
});

const callToolDefinition: AgentToolDefinition = {
  spec: {
    name: CALL_TOOL_NAME,
    strict: false,
    description:
      "Run a tool that is not in your tool list. Look up its input schema with search_tools first.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1 },
        arguments: { type: "object" },
      },
      required: ["name", "arguments"],
    },
  },
  backingTool: "utilities",
  riskLevel: "low",
  effect: "read",
  execute: async () =>
    createToolErrorResult(
      "",
      CALL_TOOL_NAME,
      "Name another tool. call_tool cannot run itself.",
    ),
};

/** The call that `call_tool` stands for; any other call stays as it is. */
export const resolveDeferredToolCall = (
  call: AgentModelToolCall,
): AgentModelToolCall => {
  if (
    call.name !== CALL_TOOL_NAME ||
    call.argumentError ||
    typeof call.arguments.name !== "string" ||
    !isRecord(call.arguments.arguments)
  ) {
    return call;
  }
  return {
    id: call.id,
    name: call.arguments.name,
    arguments: call.arguments.arguments,
  };
};

/**
 * Every tool definition costs tokens in each request, so rarely used tools are
 * left out and reached through `search_tools` and `call_tool`.
 */
export const deferTools = (
  definitions: readonly AgentToolDefinition[],
  isDirect: (name: string) => boolean,
): { direct: AgentToolDefinition[]; deferred: AgentToolDefinition[] } => {
  const deferred = definitions.filter(({ spec }) => !isDirect(spec.name));
  if (deferred.length < MIN_DEFERRED_TOOLS)
    return { direct: [...definitions], deferred: [] };
  return {
    direct: [
      ...definitions.filter(({ spec }) => isDirect(spec.name)),
      createSearchToolsDefinition(deferred),
      callToolDefinition,
    ],
    deferred,
  };
};
