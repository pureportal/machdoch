import type { AgentModelToolCall } from "@machdoch/model-runtime/types";
import type {
  TaskActionOutputHandler,
  ToolCallEffect,
  ToolRiskLevel,
  UiControlRuntimeInfo,
} from "../types.js";
import type { McpElicitationHandler } from "../mcp/types.js";
import type { RuntimeConfig, ToolName } from "../runtime-contract.generated.js";
import {
  createToolErrorResult,
  type AgentToolDefinition,
  type AgentToolExecutionResult,
  type ConversationMemoryRuntime,
} from "./agent-tools-shared.js";
import { createBrowserToolDefinitions } from "./browser-tool-definitions.js";
import { createChatHistoryToolDefinitions } from "./chat-history-tool-definitions.js";
import { createFilesystemToolDefinitions } from "./filesystem-tool-definitions.js";
import { createGitToolDefinitions } from "./git-tool-definitions.js";
import { createMemoryToolDefinitions } from "./memory-tool-definitions.js";
import { createMcpToolDefinitions } from "../mcp/tool-definitions.js";
import {
  createMacroRecorderToolDefinitions,
  recordMacroToolCall,
} from "./macro-recorder-tool-definitions.js";
import { createPackageToolDefinitions } from "./package-tool-definitions.js";
import { createMachdochStateToolDefinitions } from "./machdoch-state-tool-definitions.js";
import { createMachdochSessionToolDefinitions } from "./machdoch-session-tool-definitions.js";
import { createAppControlToolDefinitions } from "./app-control-tool-definitions.js";
import { createMediaStudioToolDefinitions } from "./media-studio-tool-definitions.js";
import { createRunToolDefinitions } from "./run-tool-definitions.js";
import { createSchedulerToolDefinitions } from "./scheduler-tool-definitions.js";
import { createUtilityToolDefinitions } from "./utility-tool-definitions.js";
import { compactTraceText, stringifyUnknown } from "./runtime-text.js";
import { createDesktopUiToolDefinitions } from "./desktop-ui-tool-definitions.js";
import { createShellNetworkToolDefinitions } from "./shell-network-tool-definitions.js";
import { createWorkspaceAgentPresenceToolDefinition } from "./workspace-agent-presence-tool.js";
import { validateToolArguments } from "@machdoch/model-runtime/tool-argument-validation";
import { createWorkflowToolDefinitions } from "./workflow-tool-definitions.js";
import { createPoseSceneToolDefinitions } from "./pose-scene-tool-definitions.js";
import { createSpeechToolDefinitions } from "./speech-tool-definitions.js";
import { createWorkspaceLibraryToolDefinitions } from "./workspace-library-tool-definitions.js";
import { createManagedSkillToolDefinitions } from "./managed-skill-tool-definitions.js";
import { isAgentToolGranted } from "./agent-tool-policy.js";
import { CORE_AGENT_TOOLS } from "./core-agent-tools.js";

const READ_ONLY_EFFECTS: ReadonlySet<ToolCallEffect> = new Set([
  "read",
  "external-read",
]);

const isReadOnlyEffect = (effect: ToolCallEffect): boolean => {
  return READ_ONLY_EFFECTS.has(effect);
};

const isReadOnlyAction = (
  effect: ToolCallEffect,
  isReadOnlyOverride?: boolean,
): boolean => {
  return isReadOnlyEffect(effect) || isReadOnlyOverride === true;
};

export const resolveActionDecision = (
  config: RuntimeConfig,
  _tool: ToolName,
  _riskLevel: ToolRiskLevel,
  options: {
    effect?: ToolCallEffect;
    isReadOnlyInPlanMode?: boolean;
  } = {},
): { decision: "allow" | "blocked"; reason: string } => {
  const isReadOnly = isReadOnlyAction(
    options.effect ?? "external-side-effect",
    options.isReadOnlyInPlanMode,
  );

  if (config.mode === "ask" && !isReadOnly) {
    return {
      decision: "blocked",
      reason:
        "Ask mode only allows read-only function calls. Switch to machdoch mode to let the agent change files, run side-effecting commands, drive UI input, or mutate external state.",
    };
  }

  return {
    decision: "allow",
    reason:
      config.mode === "ask"
        ? "Ask mode allows this read-only function call."
        : "Machdoch mode allows function calls to run automatically.",
  };
};

export const isReadOnlyToolDefinition = (
  definition: AgentToolDefinition,
): boolean => {
  return isReadOnlyAction(definition.effect);
};

export const createToolDefinitions = (
  config: RuntimeConfig,
  memory: ConversationMemoryRuntime,
  uiControl?: UiControlRuntimeInfo,
): AgentToolDefinition[] => {
  const historyDefinitions = createChatHistoryToolDefinitions(memory);
  if (memory.sourceSessionId && Object.hasOwn(memory, "poseScene")) {
    return [...historyDefinitions, ...createPoseSceneToolDefinitions(memory)];
  }
  const definitions = [
    ...historyDefinitions,
    ...createWorkspaceLibraryToolDefinitions(),
    ...createManagedSkillToolDefinitions(),
    ...createFilesystemToolDefinitions(),
    ...createGitToolDefinitions(),
    ...createPackageToolDefinitions(),
    ...createRunToolDefinitions(),
    ...createMachdochStateToolDefinitions(),
    ...createMachdochSessionToolDefinitions(),
    ...createAppControlToolDefinitions(memory),
    ...createMediaStudioToolDefinitions(),
    createWorkspaceAgentPresenceToolDefinition(),
    ...createUtilityToolDefinitions(),
    ...createMacroRecorderToolDefinitions(),
    ...createBrowserToolDefinitions(),
    ...createShellNetworkToolDefinitions(config),
    ...createMcpToolDefinitions(config.workspaceRoot),
    ...createMemoryToolDefinitions(memory),
    ...createSchedulerToolDefinitions(),
    ...createWorkflowToolDefinitions(config),
    ...createSpeechToolDefinitions(),
  ];
  const offeredDefinitions = [
    ...(config.provider === "local"
      ? definitions.filter((definition) => CORE_AGENT_TOOLS.has(definition.spec.name))
      : definitions),
    ...createDesktopUiToolDefinitions(uiControl),
  ];

  return offeredDefinitions.filter(
    (definition) =>
      isAgentToolGranted(definition) &&
      (config.mode !== "ask" || isReadOnlyToolDefinition(definition)),
  );
};

export const executeToolCall = async (
  config: RuntimeConfig,
  memory: ConversationMemoryRuntime,
  uiControl: UiControlRuntimeInfo | undefined,
  toolDefinitions: ReadonlyMap<string, AgentToolDefinition>,
  call: AgentModelToolCall,
  onActionOutput?: TaskActionOutputHandler,
  runId?: string,
  signal?: AbortSignal,
  elicit?: McpElicitationHandler,
): Promise<{
  result: AgentToolExecutionResult;
}> => {
  signal?.throwIfAborted();
  const toolDefinition = toolDefinitions.get(call.name);

  if (!toolDefinition || !isAgentToolGranted(toolDefinition)) {
    return {
      result: createToolErrorResult(
        call.id,
        call.name,
        `The tool \`${call.name}\` is not registered in this runtime.`,
      ),
    };
  }

  if (call.argumentError) {
    return {
      result: createToolErrorResult(call.id, call.name, call.argumentError),
    };
  }
  if (
    call.arguments === null ||
    typeof call.arguments !== "object" ||
    Array.isArray(call.arguments)
  ) {
    return {
      result: createToolErrorResult(
        call.id,
        call.name,
        "Tool arguments must be a JSON object. Correct the arguments and retry.",
      ),
    };
  }

  const actionDecision = resolveActionDecision(
    config,
    toolDefinition.backingTool,
    toolDefinition.riskLevel,
    {
      effect: toolDefinition.effect,
      ...(toolDefinition.isReadOnlyInPlanMode
        ? {
            isReadOnlyInPlanMode: toolDefinition.isReadOnlyInPlanMode(
              call.arguments,
            ),
          }
        : {}),
    },
  );

  if (actionDecision.decision === "blocked") {
    return {
      result: createToolErrorResult(call.id, call.name, actionDecision.reason),
    };
  }

  const argumentError = validateToolArguments(
    toolDefinition.spec.inputSchema,
    call.arguments,
  );
  if (argumentError) {
    return { result: createToolErrorResult(call.id, call.name, argumentError) };
  }

  const result = await toolDefinition.execute(call.arguments, {
    workspaceRoot: config.workspaceRoot,
    ...(runId ? { runId } : {}),
    ...(signal ? { signal } : {}),
    memory,
    mode: config.mode,
    ...(uiControl !== undefined ? { uiControl } : {}),
    ...(elicit ? { elicit } : {}),
    ...(onActionOutput
      ? {
          onOutput: (output): void => {
            try {
              void Promise.resolve(
                onActionOutput({
                  toolName: call.name,
                  ...output,
                }),
              ).catch(() => undefined);
            } catch {
              // Progress streaming should not make the backing tool fail.
            }
          },
        }
      : {}),
  });
  signal?.throwIfAborted();
  if (!result.toolResult.isError) {
    recordMacroToolCall({
      toolName: call.name,
      backingTool: toolDefinition.backingTool,
      riskLevel: toolDefinition.riskLevel,
      effect: toolDefinition.effect,
      arguments: call.arguments,
      output: result.toolResult.output,
    });
  }

  return {
    result: {
      ...result,
      toolResult: {
        ...result.toolResult,
        callId: call.id,
        name: call.name,
      },
      traceLines: [
        `tool_call: ${call.name}(${compactTraceText(stringifyUnknown(call.arguments))})`,
        ...result.traceLines,
      ],
    },
  };
};
