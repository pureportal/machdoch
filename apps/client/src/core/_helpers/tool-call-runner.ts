import type {
  AgentModelToolCall,
  AgentModelToolResult,
} from "@machdoch/model-runtime/types";
import { compareCanonicalStrings } from "../instruction-system/index.js";
import type { McpElicitationHandler } from "../mcp/types.js";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import type {
  TaskActionOutputHandler,
  TaskExecutionProgressHandler,
  UiControlRuntimeInfo,
} from "../types.js";
import {
  createProgressMetadata,
  emitAgentProgress,
  throwIfExecutionAborted,
  upsertMemoryUpdate,
} from "./agent-runtime-shared.js";
import {
  MAX_CONSECUTIVE_IDENTICAL_TOOL_ERRORS,
  type AgentLoopState,
} from "./agent-runtime-types.js";
import { executeToolCall, isReadOnlyToolDefinition } from "./agent-tools.js";
import type {
  AgentToolDefinition,
  AgentToolExecutionResult,
  ConversationMemoryRuntime,
} from "./agent-tools-shared.js";
import { ASK_USER_TOOL_NAME } from "./ask-user-tool.js";
import { resolveDeferredToolCall } from "./deferred-tools.js";
import { compactTraceText, stringifyUnknown } from "./runtime-text.js";

const MAX_CONCURRENT_READS = 8;

const stableSerializeValue = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableSerializeValue(entry)).join(",")}]`;
  }

  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([leftKey], [rightKey]) =>
        compareCanonicalStrings(leftKey, rightKey),
      )
      .map(
        ([key, entryValue]) =>
          `${JSON.stringify(key)}:${stableSerializeValue(entryValue)}`,
      )
      .join(",")}}`;
  }

  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return stringifyUnknown(value);
  }
};

const createToolCallSignature = (
  name: string,
  args: Record<string, unknown>,
): string => {
  return `${name}:${stableSerializeValue(args)}`;
};

const getStringArg = (
  args: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = args[key];

  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
};

const getNumberArg = (
  args: Record<string, unknown>,
  key: string,
): number | undefined => {
  const value = args[key];

  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
};

const formatToolName = (name: string): string => {
  return name.replace(/_/gu, " ");
};

const formatQuotedValue = (value: string): string => {
  return `"${compactTraceText(value)}"`;
};

const createToolTargetPhrase = (call: AgentModelToolCall): string => {
  const args = call.arguments;
  const path = getStringArg(args, "path");
  const command = getStringArg(args, "command");
  const query = getStringArg(args, "query");
  const url = getStringArg(args, "url");
  const name = getStringArg(args, "name");
  const packageName = getStringArg(args, "packageName");
  const selector = getStringArg(args, "selector");
  const startLine = getNumberArg(args, "startLine");
  const endLine = getNumberArg(args, "endLine");

  if (call.name === "run_shell_command" && command) {
    return `: ${compactTraceText(command)}`;
  }

  if (call.name === "fetch_url" && url) {
    return ` from ${url}`;
  }

  if (
    (call.name === "search_web" || call.name === "search_workspace") &&
    query
  ) {
    return ` for ${formatQuotedValue(query)}`;
  }

  if (path) {
    const lineRange =
      startLine !== undefined && endLine !== undefined
        ? ` lines ${startLine}-${endLine}`
        : "";

    return ` on ${path}${lineRange}`;
  }

  if (packageName) {
    return ` for ${packageName}`;
  }

  if (name) {
    return ` for ${name}`;
  }

  if (selector) {
    return ` at ${selector}`;
  }

  return "";
};

const createToolResultProgressMessage = (
  call: AgentModelToolCall,
  result: { toolResult: AgentModelToolResult; traceLines: string[] },
): string => {
  const resultSummary =
    result.traceLines.find((line) => !line.startsWith("tool_call:")) ??
    result.toolResult.output;
  const outcome = result.toolResult.isError ? "failed" : "finished";
  const detail = compactTraceText(resultSummary);

  return `${formatToolName(call.name)} ${outcome}${createToolTargetPhrase(call)}${
    detail ? `: ${detail}` : "."
  }`;
};

interface ToolCallRunnerOptions {
  task: string;
  config: RuntimeConfig;
  memory: ConversationMemoryRuntime;
  uiControl: UiControlRuntimeInfo | undefined;
  toolDefinitions: readonly AgentToolDefinition[];
  loopState: AgentLoopState;
  executorIteration: number;
  runId: string | undefined;
  signal: AbortSignal | undefined;
  onStateChange: TaskExecutionProgressHandler | undefined;
  onActionOutput: TaskActionOutputHandler | undefined;
  elicit: McpElicitationHandler | undefined;
}

interface ToolCallOutcome {
  result: AgentToolExecutionResult;
  durationMs: number;
}

/** Runs the tool calls of each turn: neighbouring reads together, the rest in order. */
export class ToolCallRunner {
  private readonly toolMap: ReadonlyMap<string, AgentToolDefinition>;
  private lastError: { signature: string; count: number } | undefined;

  constructor(private readonly options: ToolCallRunnerOptions) {
    this.toolMap = new Map(
      options.toolDefinitions.map((definition) => [
        definition.spec.name,
        definition,
      ]),
    );
  }

  async run(
    requested: readonly AgentModelToolCall[],
    turn: number,
  ): Promise<AgentModelToolResult[]> {
    const results: AgentModelToolResult[] = [];
    for (const batch of this.createBatches(
      requested.map(resolveDeferredToolCall),
    )) {
      throwIfExecutionAborted(this.options.signal);
      const outcomes = await Promise.all(
        batch.map(async (call) =>
          this.isRepeatedFailure(call) ? undefined : this.execute(call, turn),
        ),
      );
      for (const [index, call] of batch.entries()) {
        const outcome = outcomes[index];
        results.push(
          outcome
            ? await this.record(call, outcome, turn)
            : await this.skipRepeatedFailure(call, turn),
        );
      }
    }
    return results.map((result, index) => ({
      ...result,
      name: requested[index]!.name,
    }));
  }

  private createBatches(calls: AgentModelToolCall[]): AgentModelToolCall[][] {
    const batches: { calls: AgentModelToolCall[]; reads: boolean }[] = [];
    for (const call of calls) {
      const definition = this.toolMap.get(call.name);
      const reads =
        definition !== undefined &&
        isReadOnlyToolDefinition(definition) &&
        call.name !== ASK_USER_TOOL_NAME;
      const last = batches.at(-1);
      if (reads && last?.reads && last.calls.length < MAX_CONCURRENT_READS)
        last.calls.push(call);
      else batches.push({ calls: [call], reads });
    }
    return batches.map((batch) => batch.calls);
  }

  private isRepeatedFailure(call: AgentModelToolCall): boolean {
    return (
      this.lastError !== undefined &&
      this.lastError.count >= MAX_CONSECUTIVE_IDENTICAL_TOOL_ERRORS &&
      this.lastError.signature ===
        createToolCallSignature(call.name, call.arguments)
    );
  }

  private async execute(
    call: AgentModelToolCall,
    turn: number,
  ): Promise<ToolCallOutcome> {
    const {
      task,
      config,
      memory,
      uiControl,
      loopState,
      executorIteration,
      runId,
      signal,
      onStateChange,
      onActionOutput,
      elicit,
    } = this.options;
    const startedAt = Date.now();
    const message = `Requested ${formatToolName(call.name)}${createToolTargetPhrase(call)}.`;
    const metadata = createProgressMetadata({
      executorIteration,
      turn,
      argumentsPreview: compactTraceText(stringifyUnknown(call.arguments)),
    });
    await emitAgentProgress(
      task,
      config,
      "executing",
      message,
      loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "tool-call",
          phase: "started",
          label: `Tool call: ${formatToolName(call.name)}`,
          detail: message,
          tone: "info",
          toolName: call.name,
          callId: call.id,
          ...(metadata ? { metadata } : {}),
        },
      },
    );
    const { result } = await executeToolCall(
      config,
      memory,
      uiControl,
      this.toolMap,
      call,
      onActionOutput,
      runId,
      signal,
      elicit,
    );
    throwIfExecutionAborted(signal);
    return { result, durationMs: Date.now() - startedAt };
  }

  private async record(
    call: AgentModelToolCall,
    { result, durationMs }: ToolCallOutcome,
    turn: number,
  ): Promise<AgentModelToolResult> {
    const { task, config, loopState, executorIteration, onStateChange } =
      this.options;
    const { toolResult } = result;
    if (toolResult.isError) {
      const signature = createToolCallSignature(call.name, call.arguments);
      this.lastError = {
        signature,
        count:
          this.lastError?.signature === signature
            ? this.lastError.count + 1
            : 1,
      };
    } else {
      this.lastError = undefined;
    }
    loopState.traceLines.push(...result.traceLines);
    loopState.outputSections.push(...result.sections);
    if (result.memoryUpdate) {
      loopState.memoryUpdates = upsertMemoryUpdate(
        loopState.memoryUpdates,
        result.memoryUpdate,
      );
    }
    const backingTool = this.toolMap.get(call.name)?.backingTool;
    if (
      backingTool &&
      !toolResult.isError &&
      !loopState.executedTools.includes(backingTool)
    ) {
      loopState.executedTools.push(backingTool);
    }
    const message = createToolResultProgressMessage(call, result);
    const metadata = createProgressMetadata({
      executorIteration,
      turn,
      durationMs,
      outputPreview: compactTraceText(toolResult.output),
      mcpAppId: result.mcpAppId,
    });
    await emitAgentProgress(
      task,
      config,
      "executing",
      message,
      loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "tool-call",
          phase: toolResult.isError ? "failed" : "completed",
          label: `Tool call: ${formatToolName(call.name)}`,
          detail: message,
          tone: toolResult.isError ? "danger" : "success",
          toolName: call.name,
          callId: call.id,
          ...(metadata ? { metadata } : {}),
        },
      },
    );
    return toolResult;
  }

  private async skipRepeatedFailure(
    call: AgentModelToolCall,
    turn: number,
  ): Promise<AgentModelToolResult> {
    const { task, config, loopState, executorIteration, onStateChange } =
      this.options;
    const failures = this.lastError?.count ?? 0;
    const message = `The tool call \`${call.name}\` with the same arguments already failed ${failures} consecutive time(s) in this executor iteration. Do not retry it unchanged. Change the arguments, inspect more context, switch tools, or explain the blocker.`;
    loopState.traceLines.push(
      `tool_guard: prevented repeated failing call ${call.name} after ${failures} consecutive identical error(s).`,
    );
    loopState.outputSections.push({
      title: "Tool retry guard",
      tone: "danger",
      lines: [message],
    });
    this.lastError = {
      signature: createToolCallSignature(call.name, call.arguments),
      count: failures + 1,
    };
    const metadata = createProgressMetadata({
      executorIteration,
      turn,
      retryCount: failures + 1,
    });
    await emitAgentProgress(
      task,
      config,
      "executing",
      `Skipped ${formatToolName(call.name)}${createToolTargetPhrase(call)}: repeated unchanged failure.`,
      loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "retry",
          phase: "skipped",
          label: "Retry guard",
          detail: message,
          tone: "danger",
          toolName: call.name,
          callId: call.id,
          ...(metadata ? { metadata } : {}),
        },
      },
    );
    return { callId: call.id, name: call.name, output: message, isError: true };
  }
}
