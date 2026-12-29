import { createManagedSkillCatalog } from "./managed-skill-delivery.js";
import { isAgentToolGranted } from "./_helpers/agent-tool-policy.js";
import {
  createAutopilotAuditSection,
  createAutopilotMonitorSystemPrompt,
  createAutopilotMonitorTool,
  createAutopilotMonitorUserPrompt,
  parseAutopilotDecisionFromTurn,
} from "./_helpers/agent-runtime-autopilot.js";
import {
  createExecutorSystemPrompt,
  createExecutorUserPrompt,
} from "./_helpers/agent-runtime-executor-prompts.js";
import {
  createAssistantAnswerSection,
  createFinalResponseSections,
  createFinalResponseTool,
  createFinalResponseToolResult,
  FINAL_RESPONSE_TOOL_NAME,
  parseFinalResponsePayload,
} from "./_helpers/agent-runtime-final-response.js";
import {
  createExecutionResult,
  emitAgentProgress,
  normalizeFinalSummary,
  upsertMemoryUpdate,
} from "./_helpers/agent-runtime-shared.js";
import {
  MAX_CONSECUTIVE_IDENTICAL_TOOL_ERRORS,
  resolveRuntimeAgentLimits,
  type AgentLoopState,
  type ExecutorContinuationRequest,
  type ExecutorCycleOutcome,
  type ModelDrivenExecutionParams,
  type TaskFinalResponseStatus,
  resolveQuestionTimeoutMs,
} from "./_helpers/agent-runtime-types.js";
import {
  createAskUserToolSession,
  type AskUserToolSession,
} from "./_helpers/ask-user-tool.js";
import {
  createToolDefinitions,
  executeToolCall,
} from "./_helpers/agent-tools.js";
import {
  prepareConversationPromptContext,
  type PreparedConversationPromptContext,
} from "./_helpers/conversation-prompt-context.js";
import { isProviderReachable } from "./_helpers/local-model.js";
import { maybeExecuteExternalAgentProviderTask } from "./_helpers/external-agent-provider.js";
import { hasAlignedProviderSession } from "./_helpers/provider-session-store.js";
import { createParallelAgentSessionTool } from "./_helpers/parallel-agent-sessions.js";
import { hasEntitlement } from "./plan-entitlements.js";
import { resolveParallelAgentMode } from "./parallel-agent-capabilities.js";
import { finalizePoseSceneResult } from "./_helpers/pose-scene-result.js";
import { resolveAdaptiveExecutionPlan } from "./adaptive-controller.js";
import { isAgentCliProvider } from "./_helpers/agent-cli-providers.js";
import { createProviderAdapter } from "./_helpers/provider-adapters.js";
import { resolveReviewModelRuntimeConfig } from "./review-model.js";
import { observeAgentModelCall } from "./model-usage.js";
import {
  createApiEnrollmentSection,
  createApiEnrollmentSnapshot,
  type ApiEnrollmentSnapshot,
} from "./provider-enrollment/api-enrollment.js";
import { renderMcpInitializationInstructionSections } from "./mcp/initialization-instructions.js";
import type { McpElicitationHandler } from "./mcp/types.js";
import { createInstructionDeliveryPlanForRuntime } from "./provider-enrollment/instruction-delivery-preflight.js";
import {
  adaptFrozenInstructionSet,
  assertInstructionInvocationBudget,
  assertInstructionDeliveryReceiptCertain,
  assertNativeSubagentInstructionDelivery,
  canonicalDigest,
  compareCanonicalStrings,
  createInstructionDeliveryReceipt,
  InstructionSystemError,
  utf8ByteLength,
  type FrozenInstructionSet,
  type InstructionDeliveryPlan,
  type InstructionDeliveryReceipt,
} from "./instruction-system/index.js";
import {
  compactTraceText,
  limitText,
  stringifyUnknown,
} from "./_helpers/runtime-text.js";
import { randomUUID } from "node:crypto";
import type {
  AgentModelAdapter,
  AgentModelStreamUsage,
  AgentModelStreamEvent,
  AgentModelTurn,
  AgentModelToolCall,
  AgentModelToolResult,
} from "@machdoch/model-runtime/types";
import type {
  ResolvedTaskContext,
  TaskActionOutputHandler,
  TaskAutopilotDecision,
  TaskAutopilotReport,
  TaskExecutionProgress,
  TaskExecutionProgressHandler,
  TaskExecutionResult,
  TaskExecutionSection,
  TaskExecutionState,
} from "./types.js";
import type { RuntimeConfig } from "./runtime-contract.generated.js";

const MODEL_STREAM_PROGRESS_INTERVAL_MS = 250;
const MODEL_STREAM_CONTENT_LIMIT = 4_000;
const MODEL_RUNTIME_ERROR_SUMMARY_LIMIT = 700;

const getDeliveredInstructionBytes = (
  resolution: FrozenInstructionSet,
): number =>
  resolution.budget.envelopeBytes +
  (resolution.budget.runtimeSupplementBytes ?? 0);

const getEstimatedDeliveredInstructionTokens = (
  resolution: FrozenInstructionSet,
): number | undefined =>
  resolution.budget.estimatedTotalInstructionTokens ??
  resolution.budget.estimatedTokens;

const getEstimatedDeliveredInstructionTokenField = (
  resolution: FrozenInstructionSet,
): { estimatedTokens?: number } => {
  const estimatedTokens = getEstimatedDeliveredInstructionTokens(resolution);
  return estimatedTokens === undefined ? {} : { estimatedTokens };
};

export const attachInstructionDeliveryMetadata = (
  result: TaskExecutionResult,
  resolution: FrozenInstructionSet,
  plan: InstructionDeliveryPlan,
  plans: readonly InstructionDeliveryPlan[],
  receipts: readonly InstructionDeliveryReceipt[],
): TaskExecutionResult => ({
  ...result,
  metadata: {
    ...(result.metadata ?? {}),
    instructionResolutionId: resolution.resolutionId,
    instructionCanonicalDigest: resolution.canonicalDigest,
    instructionEnvironmentDigest: resolution.environmentDigest,
    instructionDeliveryPlanId: plan.planId,
    instructionDeliveryGrade: plan.grade,
    instructionSources: resolution.selectedSources.map((source) => ({
      id: source.id,
      name: source.name,
      kind: source.kind,
      scopePath: source.scopePath,
      precedence: source.precedence,
      digest: source.digest,
      byteLength: source.byteLength,
      lineCount: source.lineCount,
      trusted: source.trusted,
      ...(source.profileId === undefined
        ? {}
        : { profileId: source.profileId }),
      ...(source.workspaceId === undefined
        ? {}
        : { workspaceId: source.workspaceId }),
      ...(source.assignmentPath === undefined
        ? {}
        : { assignmentPath: source.assignmentPath }),
      ...(source.reason === undefined ? {} : { reason: source.reason }),
      ...(source.otherAssignments === undefined
        ? {}
        : {
            otherAssignments: source.otherAssignments.map((assignment) => ({
              ...assignment,
            })),
          }),
    })),
    instructionNativeInventory: resolution.nativeInventory.map((record) => ({
      ...record,
      ...(record.recognizingConventions === undefined
        ? {}
        : {
            recognizingConventions: [...record.recognizingConventions],
          }),
    })),
    instructionMcpInitializationInstructions:
      resolution.mcpInitializationInstructions.map(
        ({ serverIds, digest, byteLength }) => ({
          serverIds: [...serverIds],
          digest,
          byteLength,
        }),
      ),
    instructionDiagnostics: resolution.diagnostics.map((diagnostic) => ({
      ...diagnostic,
      ...(diagnostic.details === undefined
        ? {}
        : { details: structuredClone(diagnostic.details) }),
    })),
    instructionDeliveryPlans: plans.map((entry) => ({
      planId: entry.planId,
      resolutionId: entry.resolutionId,
      canonicalDigest: entry.canonicalDigest,
      environmentDigest: entry.environmentDigest,
      providerId: entry.providerId,
      surface: entry.surface,
      grade: entry.grade,
      route: entry.route,
      blockingReasons: [...entry.blockingReasons],
      dimensions: entry.dimensions.map((dimension) => ({ ...dimension })),
      capability: {
        ...entry.capability,
        lifecycle: { ...entry.capability.lifecycle },
        evidence: [...entry.capability.evidence],
      },
      createdAt: entry.createdAt,
    })),
    instructionDeliveryReceipts: receipts.map((receipt) => ({
      receiptId: receipt.receiptId,
      planId: receipt.planId,
      resolutionId: receipt.resolutionId,
      canonicalDigest: receipt.canonicalDigest,
      providerId: receipt.providerId,
      surface: receipt.surface,
      phase: receipt.phase,
      route: receipt.route,
      deliveredAt: receipt.deliveredAt,
      status: receipt.status,
      observedCanonicalDigest: receipt.observedCanonicalDigest,
      assembledRequestDigest: receipt.assembledRequestDigest,
      deliveredBytes: receipt.deliveredBytes,
      ...(receipt.estimatedTokens === undefined
        ? {}
        : { estimatedTokens: receipt.estimatedTokens }),
      ...(receipt.requestId === undefined
        ? {}
        : { requestId: receipt.requestId }),
      ...(receipt.error === undefined ? {} : { error: receipt.error }),
      truncation: receipt.truncation,
      evidence: receipt.evidence.map((entry) => ({ ...entry })),
      bodyStored: false,
    })),
  },
});

type ProgressTimelineEvent = NonNullable<
  TaskExecutionProgress["timelineEvent"]
>;
type ProgressTokenUsage = NonNullable<ProgressTimelineEvent["tokenUsage"]>;
type ProgressMetadataValue = string | number | boolean;

const limitStreamContent = (value: string): string => {
  if (value.length <= MODEL_STREAM_CONTENT_LIMIT) {
    return value;
  }

  return value.slice(value.length - MODEL_STREAM_CONTENT_LIMIT);
};

const normalizeTokenCount = (value: number | undefined): number | undefined => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }

  return Math.trunc(value);
};

const createTokenUsageSnapshot = (
  usage: AgentModelStreamUsage,
): ProgressTokenUsage | undefined => {
  const inputTokens = normalizeTokenCount(usage.inputTokens);
  const outputTokens = normalizeTokenCount(usage.outputTokens);
  const totalTokens = normalizeTokenCount(usage.totalTokens);
  const cachedInputTokens = normalizeTokenCount(usage.cachedInputTokens);
  const cacheReadInputTokens = normalizeTokenCount(usage.cacheReadInputTokens);
  const cacheWriteInputTokens = normalizeTokenCount(
    usage.cacheWriteInputTokens,
  );
  const toolUseInputTokens = normalizeTokenCount(usage.toolUseInputTokens);
  const reasoningTokens = normalizeTokenCount(usage.reasoningTokens);

  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined &&
    cachedInputTokens === undefined &&
    cacheReadInputTokens === undefined &&
    cacheWriteInputTokens === undefined &&
    toolUseInputTokens === undefined &&
    reasoningTokens === undefined
  ) {
    return undefined;
  }

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(cacheReadInputTokens !== undefined ? { cacheReadInputTokens } : {}),
    ...(cacheWriteInputTokens !== undefined ? { cacheWriteInputTokens } : {}),
    ...(toolUseInputTokens !== undefined ? { toolUseInputTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  };
};

const formatTokenUsage = (usage: ProgressTokenUsage): string => {
  const parts = [
    usage.inputTokens !== undefined ? `${usage.inputTokens} input` : undefined,
    usage.outputTokens !== undefined
      ? `${usage.outputTokens} output`
      : undefined,
    usage.totalTokens !== undefined ? `${usage.totalTokens} total` : undefined,
    usage.cachedInputTokens !== undefined
      ? `${usage.cachedInputTokens} cached`
      : undefined,
    usage.cacheWriteInputTokens !== undefined
      ? `${usage.cacheWriteInputTokens} cache write`
      : undefined,
    usage.toolUseInputTokens !== undefined
      ? `${usage.toolUseInputTokens} tool input`
      : undefined,
    usage.reasoningTokens !== undefined
      ? `${usage.reasoningTokens} reasoning`
      : undefined,
  ].filter((part): part is string => part !== undefined);

  return parts.join(", ");
};

const createProgressMetadata = (
  values: Record<string, ProgressMetadataValue | undefined>,
): Record<string, ProgressMetadataValue> | undefined => {
  const entries = Object.entries(values).filter(
    (entry): entry is [string, ProgressMetadataValue] => entry[1] !== undefined,
  );

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

const getErrorRecord = (
  error: unknown,
): Record<string, unknown> | undefined => {
  return typeof error === "object" && error !== null
    ? (error as Record<string, unknown>)
    : undefined;
};

const getRuntimeErrorMessage = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.replace(/\s+/g, " ").trim();

  return normalized.length > 0 ? normalized : "Unknown model runtime error.";
};

const getRuntimeErrorMetadataValue = (
  error: unknown,
  ...fieldNames: string[]
): string | number | undefined => {
  const record = getErrorRecord(error);

  for (const fieldName of fieldNames) {
    const value = record?.[fieldName];

    if (
      typeof value === "string" ||
      (typeof value === "number" && Number.isFinite(value))
    ) {
      return value;
    }
  }

  return undefined;
};

const createModelRuntimeFailureSummary = (
  config: RuntimeConfig,
  error: unknown,
): string => {
  const message = getRuntimeErrorMessage(error);
  const model = config.model.trim() || "(unset)";
  const summary = `Model-driven execution failed while calling provider ${config.provider} with model ${model}: ${message}`;

  return summary.length <= MODEL_RUNTIME_ERROR_SUMMARY_LIMIT
    ? summary
    : `${summary.slice(0, MODEL_RUNTIME_ERROR_SUMMARY_LIMIT)}...`;
};

const createModelRuntimeErrorSection = (
  config: RuntimeConfig,
  error: unknown,
): TaskExecutionSection => {
  const deliveryIndeterminate =
    getRuntimeErrorMetadataValue(error, "code") === "DELIVERY_INDETERMINATE";
  const providerError =
    deliveryIndeterminate && error instanceof Error && error.cause !== undefined
      ? error.cause
      : error;
  const lines = [
    `Provider: ${config.provider}`,
    `Model: ${config.model.trim() || "(unset)"}`,
  ];
  const status = getRuntimeErrorMetadataValue(
    providerError,
    "status",
    "statusCode",
  );
  const code = getRuntimeErrorMetadataValue(providerError, "code");
  const type = getRuntimeErrorMetadataValue(providerError, "type");
  const requestId = getRuntimeErrorMetadataValue(
    providerError,
    "request_id",
    "requestID",
    "requestId",
  );

  if (status !== undefined) {
    lines.push(`Status: ${status}`);
  }

  if (code !== undefined) {
    lines.push(`Code: ${code}`);
  }

  if (type !== undefined) {
    lines.push(`Type: ${type}`);
  }

  if (requestId !== undefined) {
    lines.push(`Request ID: ${requestId}`);
  }

  if (deliveryIndeterminate) {
    lines.push(
      "Delivery: DELIVERY_INDETERMINATE (automatic replay prohibited)",
    );
  }

  lines.push(
    `Error: ${limitText(getRuntimeErrorMessage(providerError), 4_000)}`,
  );

  if (
    !deliveryIndeterminate &&
    error instanceof Error &&
    error.cause !== undefined
  ) {
    const errorMessage = getRuntimeErrorMessage(error);
    const causeMessage = getRuntimeErrorMessage(error.cause);

    if (!errorMessage.includes(causeMessage)) {
      lines.push(`Cause: ${limitText(causeMessage, 4_000)}`);
    }
  }

  return {
    title: "Model runtime error",
    lines,
  };
};

const createModelStreamProgressEmitter = (
  task: string,
  config: RuntimeConfig,
  loopState: AgentLoopState,
  state: TaskExecutionState,
  onStateChange: TaskExecutionProgressHandler | undefined,
  onStreamActivity: (() => void) | undefined,
  createTimelineMetadata?: () =>
    | Record<string, ProgressMetadataValue>
    | undefined,
): {
  handleEvent: (event: AgentModelStreamEvent) => void;
  flush: () => Promise<void>;
} => {
  let assistantText = loopState.lastAssistantText ?? "";
  let reasoningText = "";
  let finalAnswerStream: TaskExecutionProgress["finalAnswerStream"];
  let modelStream:
    | NonNullable<TaskExecutionProgress["modelStream"]>
    | undefined;
  let lastEmitAt = 0;
  let hasPendingEmit = false;

  const emit = (force = false): void => {
    if (!onStateChange) {
      return;
    }

    const now = Date.now();

    if (!force && now - lastEmitAt < MODEL_STREAM_PROGRESS_INTERVAL_MS) {
      hasPendingEmit = true;
      return;
    }

    lastEmitAt = now;
    hasPendingEmit = false;

    const message =
      modelStream?.kind === "tool-call"
        ? `${modelStream.complete ? "Finished" : "Streaming"} model tool input for ${modelStream.label}.`
        : modelStream?.kind === "tool-result"
          ? `Forwarding tool result for ${modelStream.label}.`
          : modelStream?.kind === "reasoning"
            ? "Streaming model reasoning."
            : modelStream?.kind === "status"
              ? modelStream.label
              : "Streaming model response.";

    void emitAgentProgress(
      task,
      config,
      state,
      message,
      loopState,
      onStateChange,
      undefined,
      {
        ...(finalAnswerStream ? { finalAnswerStream } : {}),
        ...(assistantText
          ? { assistantText: limitStreamContent(assistantText) }
          : {}),
        ...(modelStream
          ? {
              modelStream: {
                ...modelStream,
                content: limitStreamContent(modelStream.content),
              },
            }
          : {}),
      },
    ).catch(() => undefined);
  };

  return {
    handleEvent: (event): void => {
      onStreamActivity?.();

      switch (event.type) {
        case "final-answer": {
          if (
            finalAnswerStream?.responseId === event.snapshot.responseId &&
            finalAnswerStream.answerId === event.snapshot.answerId &&
            event.snapshot.sequence <= finalAnswerStream.sequence
          )
            return;
          finalAnswerStream = event.snapshot;
          emit(event.snapshot.status !== "streaming");
          return;
        }
        case "text-delta": {
          if (!event.delta) {
            return;
          }

          assistantText += event.delta;
          loopState.lastAssistantText = assistantText.trim();
          modelStream = {
            kind: "assistant",
            label: "Assistant draft",
            content: assistantText,
          };
          emit();
          return;
        }

        case "reasoning-delta": {
          if (!event.delta) {
            return;
          }

          reasoningText += event.delta;
          modelStream = {
            kind: "reasoning",
            label: "Model reasoning",
            content: reasoningText,
          };
          emit();
          return;
        }

        case "status": {
          const provider = event.provider ? `${event.provider} ` : "";

          modelStream = {
            kind: "status",
            label: event.message ?? `${provider}stream ${event.status}`,
            content: event.rawEventType ?? event.status,
            complete:
              event.status === "completed" || event.status === "stopped",
          };
          emit(true);
          return;
        }

        case "tool-call-start": {
          const label = event.name ?? event.id ?? "tool call";

          modelStream = {
            kind: "tool-call",
            label,
            content: "",
          };
          emit(true);
          return;
        }

        case "tool-call-arguments-delta": {
          const label =
            event.name ?? modelStream?.label ?? event.id ?? "tool call";
          const content =
            event.snapshot ??
            `${modelStream?.kind === "tool-call" ? modelStream.content : ""}${event.delta}`;

          modelStream = {
            kind: "tool-call",
            label,
            content,
          };
          emit();
          return;
        }

        case "tool-call-done": {
          modelStream = {
            kind: "tool-call",
            label: event.name,
            content: event.argumentsText ?? modelStream?.content ?? "",
            complete: true,
          };
          emit(true);
          return;
        }

        case "tool-result": {
          modelStream = {
            kind: "tool-result",
            label: event.name,
            content: event.output,
            complete: true,
          };
          emit(true);
          return;
        }

        case "usage": {
          const tokenUsage = createTokenUsageSnapshot(event.usage);

          if (!tokenUsage) {
            return;
          }

          const metadata = createTimelineMetadata?.();

          void emitAgentProgress(
            task,
            config,
            state,
            "Model token usage reported.",
            loopState,
            onStateChange,
            undefined,
            {
              timelineEvent: {
                kind: "model-call",
                phase: "usage",
                label: "Token usage",
                detail: formatTokenUsage(tokenUsage),
                tone: "info",
                provider: event.provider ?? config.provider,
                model: config.model,
                tokenUsage,
                ...(metadata ? { metadata } : {}),
              },
            },
          ).catch(() => undefined);
          return;
        }

        case "error": {
          modelStream = {
            kind: "status",
            label: `Model stream error: ${event.message}`,
            content: event.code ?? event.param ?? event.message,
            complete: true,
          };
          emit(true);
          return;
        }
      }
    },
    flush: async (): Promise<void> => {
      if (
        !hasPendingEmit &&
        !assistantText &&
        !modelStream &&
        !finalAnswerStream
      ) {
        return;
      }

      try {
        await emitAgentProgress(
          task,
          config,
          state,
          modelStream?.kind === "tool-call"
            ? `Finished streaming model tool input for ${modelStream.label}.`
            : modelStream?.kind === "reasoning"
              ? "Finished streaming model reasoning."
              : modelStream?.kind === "tool-result"
                ? `Forwarded tool result for ${modelStream.label}.`
                : modelStream?.kind === "status"
                  ? modelStream.label
                  : "Finished streaming model response.",
          loopState,
          onStateChange,
          undefined,
          {
            ...(finalAnswerStream ? { finalAnswerStream } : {}),
            ...(assistantText
              ? { assistantText: limitStreamContent(assistantText) }
              : {}),
            ...(modelStream
              ? {
                  modelStream: {
                    ...modelStream,
                    content: limitStreamContent(modelStream.content),
                    complete: true,
                  },
                }
              : {}),
          },
        );
      } catch {
        // Stream updates are best-effort progress; execution should continue.
      }
    },
  };
};

const attachAutopilotReport = (
  result: TaskExecutionResult,
  report: TaskAutopilotReport,
): TaskExecutionResult => {
  return {
    ...result,
    outputSections: [
      ...result.outputSections,
      createAutopilotAuditSection(report),
    ],
    autopilot: report,
  };
};

const finalizeExecutedResult = (
  task: string,
  config: RuntimeConfig,
  loopState: AgentLoopState,
  summaryOverride?: string,
): TaskExecutionResult => {
  const outputSections = [...loopState.outputSections];

  if (loopState.finalResponse) {
    outputSections.push(
      ...createFinalResponseSections(loopState.finalResponse),
    );
  } else if (loopState.lastAssistantText?.trim()) {
    outputSections.push(
      createAssistantAnswerSection(loopState.lastAssistantText),
    );
  }

  if (loopState.traceLines.length > 0) {
    outputSections.push({
      title: "Tool trace",
      audience: "internal",
      lines: loopState.traceLines,
    });
  }

  return createExecutionResult({
    task,
    mode: config.mode,
    status: "executed",
    summary:
      summaryOverride?.trim() ||
      normalizeFinalSummary(
        loopState.finalResponse?.markdown ?? loopState.lastAssistantText,
      ),
    executedTools: loopState.executedTools,
    outputSections,
    ...(loopState.memoryUpdates.length > 0
      ? { memoryUpdates: loopState.memoryUpdates }
      : {}),
    ...(loopState.finalResponse ? { response: loopState.finalResponse } : {}),
    ...(loopState.control ? { control: loopState.control } : {}),
  });
};

const finalizeBlockedResult = (
  task: string,
  config: RuntimeConfig,
  loopState: AgentLoopState,
  summary: string,
  reason: string,
): TaskExecutionResult => {
  const outputSections = [...loopState.outputSections];

  if (loopState.finalResponse) {
    outputSections.push(
      ...createFinalResponseSections(loopState.finalResponse),
    );
  } else if (loopState.lastAssistantText?.trim()) {
    outputSections.push(
      createAssistantAnswerSection(loopState.lastAssistantText),
    );
  }

  if (loopState.traceLines.length > 0) {
    outputSections.push({
      title: "Tool trace",
      audience: "internal",
      lines: loopState.traceLines,
    });
  }

  return createExecutionResult(
    {
      task,
      mode: config.mode,
      status: "blocked",
      summary,
      executedTools: loopState.executedTools,
      outputSections,
      ...(loopState.memoryUpdates.length > 0
        ? { memoryUpdates: loopState.memoryUpdates }
        : {}),
      ...(loopState.finalResponse ? { response: loopState.finalResponse } : {}),
      ...(loopState.control ? { control: loopState.control } : {}),
    },
    reason,
  );
};

const finalizeUnstructuredModelResponseResult = (
  task: string,
  config: RuntimeConfig,
  loopState: AgentLoopState,
): TaskExecutionResult => {
  return finalizeBlockedResult(
    task,
    config,
    loopState,
    "The model-driven execution stopped without submitting a structured final response.",
    "The executor must finish by calling `submit_final_response` with status `completed` or `blocked`.",
  );
};

const throwIfExecutionAborted = (signal: AbortSignal | undefined): void => {
  if (!signal?.aborted) {
    return;
  }

  const reason = signal.reason;

  if (reason instanceof Error) {
    throw reason;
  }

  throw new Error(
    typeof reason === "string" && reason.trim().length > 0
      ? reason
      : "Execution cancelled by user.",
  );
};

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

const createToolRequestProgressMessage = (call: AgentModelToolCall): string => {
  return `Requested ${formatToolName(call.name)}${createToolTargetPhrase(call)}.`;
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

const hasDeclaredPromptToolRequirement = (
  taskContext: ResolvedTaskContext,
): boolean => {
  return (taskContext.invokedPrompt?.tools.length ?? 0) > 0;
};

const shouldRejectPrematureBlockedFinalResponse = (
  taskContext: ResolvedTaskContext,
  loopState: AgentLoopState,
  status: TaskFinalResponseStatus,
): boolean => {
  if (status !== "blocked" || loopState.executedTools.length > 0) {
    return false;
  }

  return hasDeclaredPromptToolRequirement(taskContext);
};

const createPrematureBlockedFinalResponseMessage = (): string => {
  return [
    "Premature final response rejected: the invoked prompt declares required tools, but no tool has run yet.",
    "Treat the current task fields as authoritative over prior conversation.",
    "Use the available tools for the resolved context before blocking.",
    "Infer labels from repository URLs, domains, target folders, and file paths when they are provided instead of asking the user for a generic name.",
    "Only submit a blocked final response after a concrete attempted lookup/action or when an actually unavailable credential, tool, mode limit, or detail prevents progress.",
  ].join(" ");
};

const runExecutorCycle = async (
  task: string,
  config: RuntimeConfig,
  taskContext: ResolvedTaskContext,
  contextSections: TaskExecutionSection[],
  conversationContext: PreparedConversationPromptContext,
  imageInputs: ModelDrivenExecutionParams["imageInputs"],
  overrideAdapter: AgentModelAdapter | undefined,
  additionalToolDefinitions: ModelDrivenExecutionParams["additionalToolDefinitions"],
  systemPromptSections: ModelDrivenExecutionParams["systemPromptSections"],
  structuredOutput: ModelDrivenExecutionParams["structuredOutput"],
  resultProtocol: ModelDrivenExecutionParams["resultProtocol"],
  continuationRequest: ExecutorContinuationRequest | undefined,
  signal: AbortSignal | undefined,
  onStateChange: TaskExecutionProgressHandler | undefined,
  onActionOutput: TaskActionOutputHandler | undefined,
  onStreamActivity: (() => void) | undefined,
  runId: string | undefined,
  instructionResolution: FrozenInstructionSet,
  apiEnrollment: ApiEnrollmentSnapshot,
  mcpInitializationSections: readonly string[],
  instructionPlan: InstructionDeliveryPlan,
  instructionReceipts: InstructionDeliveryReceipt[],
  elicit: McpElicitationHandler | undefined,
): Promise<ExecutorCycleOutcome> => {
  throwIfExecutionAborted(signal);

  const toolDefinitions = [
    ...createToolDefinitions(
      config,
      conversationContext.memory,
      conversationContext.uiControlEnabled
        ? conversationContext.uiControl
        : undefined,
    ),
    ...(additionalToolDefinitions ?? []),
  ].filter(isAgentToolGranted);
  const finalResponseTool = createFinalResponseTool(resultProtocol);
  const toolSpecs = [
    ...toolDefinitions.map((toolDefinition) => toolDefinition.spec),
    finalResponseTool,
  ];
  const toolMap = new Map(
    toolDefinitions.map((toolDefinition) => [
      toolDefinition.spec.name,
      toolDefinition,
    ]),
  );
  const loopState: AgentLoopState = {
    executedTools: [],
    outputSections: [
      ...contextSections,
      ...conversationContext.sections,
      createApiEnrollmentSection(apiEnrollment),
    ],
    traceLines: [],
    memoryUpdates: [],
  };
  const executorIteration = continuationRequest
    ? continuationRequest.continuationIndex + 1
    : 1;
  const adapter = await createProviderAdapter(
    config,
    toolSpecs,
    overrideAdapter,
  );

  if (!adapter) {
    return {
      loopState,
      result: finalizeBlockedResult(
        task,
        config,
        loopState,
        "Model-driven execution could not start because no executor model adapter is available.",
        "No executor model adapter is available for the current provider and runtime configuration.",
      ),
    };
  }

  const executorSystemPrompt = createExecutorSystemPrompt(
    config,
    taskContext,
    toolSpecs,
    conversationContext,
    continuationRequest,
    [...(systemPromptSections ?? []), await createManagedSkillCatalog()],
    mcpInitializationSections,
  );
  const executorUserPrompt = createExecutorUserPrompt(
    config,
    task,
    taskContext,
    conversationContext,
    continuationRequest,
  );
  const initialRequestIdentity = {
    provider: config.provider,
    model: config.model,
    reasoning: config.reasoning,
    systemPrompt: executorSystemPrompt,
    userPrompt: executorUserPrompt,
    tools: toolSpecs,
    imageInputs:
      imageInputs?.map((image) => ({
        path: image.path,
        mediaType: image.mediaType,
        detail: image.detail,
        dataDigest: canonicalDigest(image.data),
        dataBytes: Buffer.byteLength(image.data, "utf8"),
      })) ?? [],
    structuredOutput,
  };
  const initialRequestJson = JSON.stringify(initialRequestIdentity);
  let accumulatedRequestBytes = utf8ByteLength(initialRequestJson);
  assertInstructionInvocationBudget(instructionResolution, {
    phase: continuationRequest ? "retry" : "initial",
    assembledRequestBytes: accumulatedRequestBytes,
  });
  const initialAssembledRequestDigest = canonicalDigest(initialRequestIdentity);
  let previousAssembledRequestDigest = initialAssembledRequestDigest;

  let modelCallSequence = 1;
  const initialModelCallLabel = `Executor model call ${modelCallSequence}`;
  const initialModelCallStartedAt = Date.now();

  await emitAgentProgress(
    task,
    config,
    "executing",
    continuationRequest
      ? `Executor iteration ${executorIteration} started with monitor feedback from continuation ${continuationRequest.continuationIndex}.`
      : "Executor iteration 1 started.",
    loopState,
    onStateChange,
    undefined,
    {
      timelineEvent: {
        kind: "model-call",
        phase: "started",
        label: initialModelCallLabel,
        detail: `Starting executor iteration ${executorIteration} with ${config.model}.`,
        tone: "info",
        provider: config.provider,
        model: config.model,
        metadata: {
          executorIteration,
          modelCall: modelCallSequence,
          enrollmentBundleDigest: instructionResolution.canonicalDigest,
          enrollmentInstructionCount:
            instructionResolution.selectedSources.length,
          enrollmentCoverageComplete: apiEnrollment.coverageSummary.complete,
          enrollmentRoute: "api-request",
        },
      },
    },
  );

  const modelStreamProgress = createModelStreamProgressEmitter(
    task,
    config,
    loopState,
    "executing",
    onStateChange,
    onStreamActivity,
    () =>
      createProgressMetadata({
        executorIteration,
        modelCall: modelCallSequence,
      }),
  );

  let turn: AgentModelTurn;

  try {
    turn = await observeAgentModelCall(
      {
        stage: "executor",
        provider: config.provider,
        model: config.model,
        operation: continuationRequest
          ? "startContinuationExecutorCycle"
          : "startExecutorCycle",
        requestBytes: accumulatedRequestBytes,
        toolDefinitions: toolSpecs,
      },
      async (onRequestAttempt) =>
        await adapter.startTurn({
          model: config.model,
          reasoning: config.reasoning,
          ...(conversationContext.parallelAgentMode
            ? { parallelAgentMode: conversationContext.parallelAgentMode }
            : {}),
          systemPrompt: executorSystemPrompt,
          userPrompt: executorUserPrompt,
          toolChoice: "required",
          ...(imageInputs && imageInputs.length > 0 ? { imageInputs } : {}),
          tools: toolSpecs,
          ...(structuredOutput ? { structuredOutput } : {}),
          ...(signal ? { signal } : {}),
          ...(onStateChange || onStreamActivity
            ? { onStreamEvent: modelStreamProgress.handleEvent }
            : {}),
          ...(onRequestAttempt ? { onRequestAttempt } : {}),
        }),
    );
    const receipt = createInstructionDeliveryReceipt({
      plan: instructionPlan,
      phase: continuationRequest ? "retry" : "initial",
      observedCanonicalDigest: instructionResolution.canonicalDigest,
      assembledRequestDigest: initialAssembledRequestDigest,
      deliveredBytes: getDeliveredInstructionBytes(instructionResolution),
      ...getEstimatedDeliveredInstructionTokenField(instructionResolution),
      evidence: [
        {
          kind: "request-field",
          detail: instructionPlan.capability.mechanism,
          digest: instructionPlan.canonicalDigest,
        },
      ],
    });
    instructionReceipts.push(receipt);
    assertInstructionDeliveryReceiptCertain(receipt);
    await modelStreamProgress.flush();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const requestId = getRuntimeErrorMetadataValue(
      error,
      "request_id",
      "requestID",
      "requestId",
    );
    const failureReceipt = createInstructionDeliveryReceipt({
      plan: instructionPlan,
      phase: continuationRequest ? "retry" : "initial",
      observedCanonicalDigest: instructionResolution.canonicalDigest,
      assembledRequestDigest: initialAssembledRequestDigest,
      deliveredBytes: getDeliveredInstructionBytes(instructionResolution),
      indeterminateReason:
        "The provider call failed after request assembly, so Machdoch cannot prove whether the provider accepted the request. Automatic replay is prohibited.",
      ...(requestId === undefined ? {} : { requestId: String(requestId) }),
      evidence: [
        {
          kind: "request-field",
          detail: instructionPlan.capability.mechanism,
          digest: instructionPlan.canonicalDigest,
        },
      ],
    });
    instructionReceipts.push(failureReceipt);
    const metadata = createProgressMetadata({
      executorIteration,
      modelCall: modelCallSequence,
      durationMs: Date.now() - initialModelCallStartedAt,
    });

    await emitAgentProgress(
      task,
      config,
      "executing",
      `${initialModelCallLabel} failed.`,
      loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "model-call",
          phase: "failed",
          label: initialModelCallLabel,
          detail: message,
          tone: "danger",
          provider: config.provider,
          model: config.model,
          ...(metadata ? { metadata } : {}),
        },
      },
    );
    assertInstructionDeliveryReceiptCertain(failureReceipt, error);
    throw error;
  }

  {
    const metadata = createProgressMetadata({
      executorIteration,
      modelCall: modelCallSequence,
      durationMs: Date.now() - initialModelCallStartedAt,
      toolCalls: turn.toolCalls.length,
      ...(turn.stopReason ? { stopReason: turn.stopReason } : {}),
    });

    await emitAgentProgress(
      task,
      config,
      "executing",
      `${initialModelCallLabel} completed.`,
      loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "model-call",
          phase: "completed",
          label: initialModelCallLabel,
          detail: `Returned ${turn.toolCalls.length} tool call(s).`,
          tone: "success",
          provider: config.provider,
          model: config.model,
          ...(metadata ? { metadata } : {}),
        },
      },
    );
  }
  const continueTurnWithProgress = async (
    toolResults: AgentModelToolResult[],
  ): Promise<AgentModelTurn> => {
    modelCallSequence += 1;
    const modelCallLabel = `Executor model call ${modelCallSequence}`;
    const modelCallStartedAt = Date.now();
    const startMetadata = createProgressMetadata({
      executorIteration,
      modelCall: modelCallSequence,
      toolResults: toolResults.length,
    });

    const continuationIdentity = {
      previousTurn: turn,
      modelCallSequence,
      toolResults,
    };
    const prospectiveRequestBytes =
      accumulatedRequestBytes +
      utf8ByteLength(JSON.stringify(continuationIdentity));
    assertInstructionInvocationBudget(instructionResolution, {
      phase: "continuation",
      assembledRequestBytes: prospectiveRequestBytes,
    });
    const assembledRequestDigest = canonicalDigest({
      previousRequestDigest: previousAssembledRequestDigest,
      ...continuationIdentity,
      canonicalDigest: instructionResolution.canonicalDigest,
    });

    await emitAgentProgress(
      task,
      config,
      "executing",
      `${modelCallLabel} started with ${toolResults.length} tool result(s).`,
      loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "model-call",
          phase: "started",
          label: modelCallLabel,
          detail: `Continuing executor iteration ${executorIteration}.`,
          tone: "info",
          provider: config.provider,
          model: config.model,
          ...(startMetadata ? { metadata: startMetadata } : {}),
        },
      },
    );

    let nextTurn: AgentModelTurn;
    try {
      nextTurn = await observeAgentModelCall(
        {
          stage: "executor",
          provider: config.provider,
          model: config.model,
          operation: "continueExecutorTurn",
          requestBytes: prospectiveRequestBytes,
          toolDefinitions: toolSpecs,
          toolResults,
        },
        async (onRequestAttempt) =>
          await adapter.continueTurn({
            toolResults,
            ...(signal ? { signal } : {}),
            ...(onStateChange || onStreamActivity
              ? { onStreamEvent: modelStreamProgress.handleEvent }
              : {}),
            ...(onRequestAttempt ? { onRequestAttempt } : {}),
          }),
      );
      const receipt = createInstructionDeliveryReceipt({
        plan: instructionPlan,
        phase: "continuation",
        observedCanonicalDigest: instructionResolution.canonicalDigest,
        assembledRequestDigest,
        deliveredBytes: getDeliveredInstructionBytes(instructionResolution),
        ...getEstimatedDeliveredInstructionTokenField(instructionResolution),
        evidence: [
          {
            kind: "request-field",
            detail: `${instructionPlan.capability.mechanism}; immutable start parameters reattached by the provider adapter`,
            digest: instructionPlan.canonicalDigest,
          },
        ],
      });
      instructionReceipts.push(receipt);
      assertInstructionDeliveryReceiptCertain(receipt);
      accumulatedRequestBytes = prospectiveRequestBytes;
      previousAssembledRequestDigest = assembledRequestDigest;

      await modelStreamProgress.flush();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const requestId = getRuntimeErrorMetadataValue(
        error,
        "request_id",
        "requestID",
        "requestId",
      );
      const failureReceipt = createInstructionDeliveryReceipt({
        plan: instructionPlan,
        phase: "continuation",
        observedCanonicalDigest: instructionResolution.canonicalDigest,
        assembledRequestDigest,
        deliveredBytes: getDeliveredInstructionBytes(instructionResolution),
        indeterminateReason:
          "The continuation failed after request assembly, so Machdoch cannot prove whether the provider accepted it. Automatic replay is prohibited.",
        ...(requestId === undefined ? {} : { requestId: String(requestId) }),
        evidence: [
          {
            kind: "request-field",
            detail: instructionPlan.capability.mechanism,
            digest: instructionPlan.canonicalDigest,
          },
        ],
      });
      instructionReceipts.push(failureReceipt);
      const metadata = createProgressMetadata({
        executorIteration,
        modelCall: modelCallSequence,
        durationMs: Date.now() - modelCallStartedAt,
        toolResults: toolResults.length,
      });

      await emitAgentProgress(
        task,
        config,
        "executing",
        `${modelCallLabel} failed.`,
        loopState,
        onStateChange,
        undefined,
        {
          timelineEvent: {
            kind: "model-call",
            phase: "failed",
            label: modelCallLabel,
            detail: message,
            tone: "danger",
            provider: config.provider,
            model: config.model,
            ...(metadata ? { metadata } : {}),
          },
        },
      );
      assertInstructionDeliveryReceiptCertain(failureReceipt, error);
      throw error;
    }

    {
      const metadata = createProgressMetadata({
        executorIteration,
        modelCall: modelCallSequence,
        durationMs: Date.now() - modelCallStartedAt,
        toolResults: toolResults.length,
        toolCalls: nextTurn.toolCalls.length,
        ...(nextTurn.stopReason ? { stopReason: nextTurn.stopReason } : {}),
      });

      await emitAgentProgress(
        task,
        config,
        "executing",
        `${modelCallLabel} completed.`,
        loopState,
        onStateChange,
        undefined,
        {
          timelineEvent: {
            kind: "model-call",
            phase: "completed",
            label: modelCallLabel,
            detail: `Returned ${nextTurn.toolCalls.length} tool call(s).`,
            tone: "success",
            provider: config.provider,
            model: config.model,
            ...(metadata ? { metadata } : {}),
          },
        },
      );
    }

    return nextTurn;
  };
  let lastConsecutiveToolError:
    | {
        signature: string;
        count: number;
      }
    | undefined;

  const executorTurnLimit = resolveRuntimeAgentLimits(config).executorTurns;
  let turnIndex = 0;
  let rejectedPrematureFinalResponse = false;

  while (executorTurnLimit === null || turnIndex < executorTurnLimit) {
    throwIfExecutionAborted(signal);
    turnIndex += 1;

    if (turn.text.trim()) {
      loopState.lastAssistantText = turn.text.trim();
      loopState.traceLines.push(`assistant: ${compactTraceText(turn.text)}`);
    }

    if (turn.toolCalls.length === 0) {
      await emitAgentProgress(
        task,
        config,
        "verifying",
        `Executor iteration ${executorIteration} produced a candidate completion for validation.`,
        loopState,
        onStateChange,
      );

      return {
        loopState,
        result: finalizeUnstructuredModelResponseResult(
          task,
          config,
          loopState,
        ),
      };
    }

    const finalResponseCall = turn.toolCalls.find(
      (call) => call.name === FINAL_RESPONSE_TOOL_NAME,
    );

    if (finalResponseCall) {
      if (turn.toolCalls.length !== 1) {
        turn = await continueTurnWithProgress(
          turn.toolCalls.map((call) =>
            call === finalResponseCall
              ? createFinalResponseToolResult(
                  call.id,
                  "`submit_final_response` must be the only tool call in its turn.",
                  true,
                )
              : {
                  callId: call.id,
                  name: call.name,
                  output: `Not run because \`${FINAL_RESPONSE_TOOL_NAME}\` was called in the same turn. Run tools first, then submit the final response alone.`,
                  isError: true,
                },
          ),
        );
        loopState.traceLines.push(
          `${FINAL_RESPONSE_TOOL_NAME}: rejected because additional tool calls were present in the same turn.`,
        );
        continue;
      }

      if (
        typeof finalResponseCall.arguments !== "object" ||
        finalResponseCall.arguments === null ||
        Array.isArray(finalResponseCall.arguments)
      ) {
        turn = await continueTurnWithProgress([
          createFinalResponseToolResult(
            finalResponseCall.id,
            "`submit_final_response` requires an object payload that matches the schema.",
            true,
          ),
        ]);
        loopState.traceLines.push(
          `${FINAL_RESPONSE_TOOL_NAME}: rejected invalid payload shape.`,
        );
        continue;
      }

      const parsedPayload = parseFinalResponsePayload(
        finalResponseCall.arguments as Record<string, unknown>,
        resultProtocol,
      );

      if (!parsedPayload) {
        turn = await continueTurnWithProgress([
          createFinalResponseToolResult(
            finalResponseCall.id,
            "`submit_final_response` payload was missing one or more required fields.",
            true,
          ),
        ]);
        loopState.traceLines.push(
          `${FINAL_RESPONSE_TOOL_NAME}: rejected incomplete payload.`,
        );
        continue;
      }

      if (
        !rejectedPrematureFinalResponse &&
        shouldRejectPrematureBlockedFinalResponse(
          taskContext,
          loopState,
          parsedPayload.status,
        )
      ) {
        const rejectionMessage = createPrematureBlockedFinalResponseMessage();

        rejectedPrematureFinalResponse = true;
        loopState.traceLines.push(
          `${FINAL_RESPONSE_TOOL_NAME}: rejected premature blocked response before any tool use.`,
        );
        loopState.outputSections.push({
          title: "Final response guard",
          tone: "warning",
          lines: [rejectionMessage],
        });
        turn = await continueTurnWithProgress([
          createFinalResponseToolResult(
            finalResponseCall.id,
            rejectionMessage,
            true,
          ),
        ]);
        continue;
      }

      loopState.finalResponse = {
        markdown: parsedPayload.markdown,
        highlights: parsedPayload.highlights,
        relatedFiles: parsedPayload.relatedFiles,
        verification: parsedPayload.verification,
        followUps: parsedPayload.followUps,
      };
      if (parsedPayload.control) {
        loopState.control = parsedPayload.control;
      }
      loopState.lastAssistantText = parsedPayload.markdown;
      loopState.traceLines.push(
        `${FINAL_RESPONSE_TOOL_NAME}(${parsedPayload.status}): ${compactTraceText(parsedPayload.summary)}`,
      );

      await emitAgentProgress(
        task,
        config,
        "verifying",
        `Executor iteration ${executorIteration} submitted a structured final response for validation.`,
        loopState,
        onStateChange,
      );

      return {
        loopState,
        result:
          parsedPayload.status === "blocked"
            ? finalizeBlockedResult(
                task,
                config,
                loopState,
                parsedPayload.summary,
                parsedPayload.blockerReason,
              )
            : finalizeExecutedResult(
                task,
                config,
                loopState,
                parsedPayload.summary,
              ),
      };
    }

    const toolResults: AgentModelToolResult[] = [];

    for (const call of turn.toolCalls) {
      throwIfExecutionAborted(signal);

      const callSignature = createToolCallSignature(call.name, call.arguments);

      if (
        lastConsecutiveToolError?.signature === callSignature &&
        lastConsecutiveToolError.count >= MAX_CONSECUTIVE_IDENTICAL_TOOL_ERRORS
      ) {
        const repeatedFailureMessage = `The tool call \`${call.name}\` with the same arguments already failed ${lastConsecutiveToolError.count} consecutive time(s) in this executor iteration. Do not retry it unchanged. Change the arguments, inspect more context, switch tools, or explain the blocker.`;

        toolResults.push({
          callId: call.id,
          name: call.name,
          output: repeatedFailureMessage,
          isError: true,
        });
        loopState.traceLines.push(
          `tool_guard: prevented repeated failing call ${call.name} after ${lastConsecutiveToolError.count} consecutive identical error(s).`,
        );
        loopState.outputSections.push({
          title: "Tool retry guard",
          tone: "danger",
          lines: [repeatedFailureMessage],
        });
        lastConsecutiveToolError = {
          signature: callSignature,
          count: lastConsecutiveToolError.count + 1,
        };
        const retryMetadata = createProgressMetadata({
          executorIteration,
          turn: turnIndex,
          retryCount: lastConsecutiveToolError.count,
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
              detail: repeatedFailureMessage,
              tone: "danger",
              toolName: call.name,
              callId: call.id,
              ...(retryMetadata ? { metadata: retryMetadata } : {}),
            },
          },
        );
        continue;
      }

      const requestMessage = createToolRequestProgressMessage(call);
      const requestMetadata = createProgressMetadata({
        executorIteration,
        turn: turnIndex,
        argumentsPreview: compactTraceText(stringifyUnknown(call.arguments)),
      });
      const toolCallStartedAt = Date.now();

      await emitAgentProgress(
        task,
        config,
        "executing",
        requestMessage,
        loopState,
        onStateChange,
        undefined,
        {
          timelineEvent: {
            kind: "tool-call",
            phase: "started",
            label: `Tool call: ${formatToolName(call.name)}`,
            detail: requestMessage,
            tone: "info",
            toolName: call.name,
            callId: call.id,
            ...(requestMetadata ? { metadata: requestMetadata } : {}),
          },
        },
      );

      const executionOutcome = await executeToolCall(
        config,
        conversationContext.memory,
        conversationContext.uiControlEnabled
          ? conversationContext.uiControl
          : undefined,
        toolMap,
        call,
        onActionOutput,
        runId,
        signal,
        elicit,
      );

      throwIfExecutionAborted(signal);

      const result = executionOutcome.result;

      if (!result) {
        continue;
      }

      if (result.toolResult.isError) {
        lastConsecutiveToolError =
          lastConsecutiveToolError?.signature === callSignature
            ? {
                signature: callSignature,
                count: lastConsecutiveToolError.count + 1,
              }
            : {
                signature: callSignature,
                count: 1,
              };
      } else {
        lastConsecutiveToolError = undefined;
      }

      toolResults.push(result.toolResult);
      loopState.traceLines.push(...result.traceLines);
      loopState.outputSections.push(...result.sections);

      if (result.memoryUpdate) {
        loopState.memoryUpdates = upsertMemoryUpdate(
          loopState.memoryUpdates,
          result.memoryUpdate,
        );
      }

      const toolDefinition = toolMap.get(call.name);

      if (
        toolDefinition &&
        !loopState.executedTools.includes(toolDefinition.backingTool) &&
        !result.toolResult.isError
      ) {
        loopState.executedTools.push(toolDefinition.backingTool);
      }

      const resultMessage = createToolResultProgressMessage(call, result);
      const resultMetadata = createProgressMetadata({
        executorIteration,
        turn: turnIndex,
        durationMs: Date.now() - toolCallStartedAt,
        outputPreview: compactTraceText(result.toolResult.output),
      });

      await emitAgentProgress(
        task,
        config,
        "executing",
        resultMessage,
        loopState,
        onStateChange,
        undefined,
        {
          timelineEvent: {
            kind: "tool-call",
            phase: result.toolResult.isError ? "failed" : "completed",
            label: `Tool call: ${formatToolName(call.name)}`,
            detail: resultMessage,
            tone: result.toolResult.isError ? "danger" : "success",
            toolName: call.name,
            callId: call.id,
            ...(resultMetadata || result.mcpAppId
              ? {
                  metadata: {
                    ...resultMetadata,
                    ...(result.mcpAppId ? { mcpAppId: result.mcpAppId } : {}),
                  },
                }
              : {}),
          },
        },
      );
    }

    turn = await continueTurnWithProgress(toolResults);
  }

  return {
    loopState,
    result: finalizeBlockedResult(
      task,
      config,
      loopState,
      "The model-driven execution loop hit its turn limit before reaching a final answer.",
      `Stopped after ${executorTurnLimit} turns to avoid an infinite loop.`,
    ),
  };
};

const runAutopilotMonitorPass = async (
  task: string,
  config: RuntimeConfig,
  taskContext: ResolvedTaskContext,
  cycleResult: ExecutorCycleOutcome,
  priorDecisions: TaskAutopilotDecision[],
  overrideMonitorAdapter: AgentModelAdapter | undefined,
  signal: AbortSignal | undefined,
  onStateChange: TaskExecutionProgressHandler | undefined,
  baseInstructionResolution: FrozenInstructionSet,
  primaryInstructionPlan: InstructionDeliveryPlan,
  instructionPlans: InstructionDeliveryPlan[],
  instructionReceipts: InstructionDeliveryReceipt[],
): Promise<TaskAutopilotDecision> => {
  throwIfExecutionAborted(signal);

  const monitorPass = priorDecisions.length + 1;
  const monitorTool = createAutopilotMonitorTool();
  const reviewConfig = resolveReviewModelRuntimeConfig(config);
  const reviewProvider =
    reviewConfig.provider === "unconfigured" ? "openai" : reviewConfig.provider;
  const reviewSurface = isAgentCliProvider(reviewProvider) ? "cli" : "api";
  const reviewInstructionResolution =
    reviewProvider === baseInstructionResolution.providerId &&
    reviewSurface === baseInstructionResolution.surface &&
    reviewConfig.model === baseInstructionResolution.model
      ? baseInstructionResolution
      : await adaptFrozenInstructionSet(baseInstructionResolution, {
          workspaceRoot: config.workspaceRoot,
          providerId: reviewProvider,
          surface: reviewSurface,
          model: reviewConfig.model,
        });
  const reviewInstructionPlan =
    reviewInstructionResolution === baseInstructionResolution
      ? primaryInstructionPlan
      : await createInstructionDeliveryPlanForRuntime(
          reviewInstructionResolution,
          {
            workspaceRoot: config.workspaceRoot,
          },
        );
  if (
    !instructionPlans.some(
      (entry) => entry.planId === reviewInstructionPlan.planId,
    )
  ) {
    instructionPlans.push(reviewInstructionPlan);
  }
  const monitorTaskContext =
    reviewInstructionResolution === baseInstructionResolution
      ? taskContext
      : {
          ...taskContext,
          instructionResolution: reviewInstructionResolution,
        };
  const adapter = await createProviderAdapter(
    reviewConfig,
    [monitorTool],
    overrideMonitorAdapter,
  );

  if (!adapter) {
    throw new Error(
      "Machdoch validation could not start because no monitor model adapter is available.",
    );
  }

  const monitorSystemPrompt = createAutopilotMonitorSystemPrompt(
    reviewConfig,
    monitorTaskContext,
    renderMcpInitializationInstructionSections(
      reviewInstructionResolution.mcpInitializationInstructions,
    ),
  );
  const monitorUserPrompt = createAutopilotMonitorUserPrompt(
    task,
    monitorTaskContext,
    cycleResult,
    priorDecisions,
  );
  const monitorRequestIdentity = {
    provider: reviewConfig.provider,
    model: reviewConfig.model,
    reasoning: reviewConfig.reasoning,
    systemPrompt: monitorSystemPrompt,
    userPrompt: monitorUserPrompt,
    tools: [monitorTool],
  };
  assertInstructionInvocationBudget(reviewInstructionResolution, {
    phase: "validator",
    assembledRequestBytes: utf8ByteLength(
      JSON.stringify(monitorRequestIdentity),
    ),
  });
  const monitorAssembledRequestDigest = canonicalDigest(monitorRequestIdentity);

  await emitAgentProgress(
    task,
    reviewConfig,
    "monitoring",
    `Validator pass ${monitorPass} is reviewing executor iteration ${priorDecisions.filter((decision) => decision.decision === "continue").length + 1}.`,
    cycleResult.loopState,
    onStateChange,
    undefined,
    {
      timelineEvent: {
        kind: "validator",
        phase: "started",
        label: `Validator pass ${monitorPass}`,
        detail: `Reviewing executor iteration ${priorDecisions.filter((decision) => decision.decision === "continue").length + 1}.`,
        tone: "info",
        metadata: {
          validatorPass: monitorPass,
          executorIteration:
            priorDecisions.filter(
              (decision) => decision.decision === "continue",
            ).length + 1,
        },
      },
    },
  );

  const monitorModelCallStartedAt = Date.now();

  await emitAgentProgress(
    task,
    reviewConfig,
    "monitoring",
    `Validator model call ${monitorPass} started.`,
    cycleResult.loopState,
    onStateChange,
    undefined,
    {
      timelineEvent: {
        kind: "model-call",
        phase: "started",
        label: `Validator model call ${monitorPass}`,
        detail: `Starting ${reviewConfig.model} validation pass.`,
        tone: "info",
        provider: reviewConfig.provider,
        model: reviewConfig.model,
        metadata: {
          validatorPass: monitorPass,
        },
      },
    },
  );
  let turn: AgentModelTurn;
  try {
    turn = await observeAgentModelCall(
      {
        stage: "validator",
        provider: reviewConfig.provider,
        model: reviewConfig.model,
        operation: "runAutopilotMonitorPass",
        requestPayload: monitorRequestIdentity,
        toolDefinitions: [monitorTool],
      },
      async (onRequestAttempt) =>
        await adapter.startTurn({
          model: reviewConfig.model,
          reasoning: reviewConfig.reasoning,
          systemPrompt: monitorSystemPrompt,
          userPrompt: monitorUserPrompt,
          tools: [monitorTool],
          ...(signal ? { signal } : {}),
          ...(onRequestAttempt ? { onRequestAttempt } : {}),
        }),
    );
    const receipt = createInstructionDeliveryReceipt({
      plan: reviewInstructionPlan,
      phase: "validator",
      observedCanonicalDigest: reviewInstructionResolution.canonicalDigest,
      assembledRequestDigest: monitorAssembledRequestDigest,
      deliveredBytes: getDeliveredInstructionBytes(reviewInstructionResolution),
      ...getEstimatedDeliveredInstructionTokenField(
        reviewInstructionResolution,
      ),
      evidence: [
        {
          kind: "request-field",
          detail: `${reviewInstructionPlan.capability.mechanism}; validator role prompt kept separate`,
          digest: reviewInstructionPlan.canonicalDigest,
        },
      ],
    });
    instructionReceipts.push(receipt);
    assertInstructionDeliveryReceiptCertain(receipt);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const requestId = getRuntimeErrorMetadataValue(
      error,
      "request_id",
      "requestID",
      "requestId",
    );
    const failureReceipt = createInstructionDeliveryReceipt({
      plan: reviewInstructionPlan,
      phase: "validator",
      observedCanonicalDigest: reviewInstructionResolution.canonicalDigest,
      assembledRequestDigest: monitorAssembledRequestDigest,
      deliveredBytes: getDeliveredInstructionBytes(reviewInstructionResolution),
      indeterminateReason:
        "The validator call failed after request assembly, so Machdoch cannot prove whether the provider accepted it. Automatic replay is prohibited.",
      ...(requestId === undefined ? {} : { requestId: String(requestId) }),
      evidence: [
        {
          kind: "request-field",
          detail: reviewInstructionPlan.capability.mechanism,
          digest: reviewInstructionPlan.canonicalDigest,
        },
      ],
    });
    instructionReceipts.push(failureReceipt);
    const metadata = createProgressMetadata({
      validatorPass: monitorPass,
      durationMs: Date.now() - monitorModelCallStartedAt,
    });

    await emitAgentProgress(
      task,
      reviewConfig,
      "monitoring",
      `Validator model call ${monitorPass} failed.`,
      cycleResult.loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "model-call",
          phase: "failed",
          label: `Validator model call ${monitorPass}`,
          detail: message,
          tone: "danger",
          provider: reviewConfig.provider,
          model: reviewConfig.model,
          ...(metadata ? { metadata } : {}),
        },
      },
    );
    assertInstructionDeliveryReceiptCertain(failureReceipt, error);
    throw error;
  }

  {
    const metadata = createProgressMetadata({
      validatorPass: monitorPass,
      durationMs: Date.now() - monitorModelCallStartedAt,
      toolCalls: turn.toolCalls.length,
      ...(turn.stopReason ? { stopReason: turn.stopReason } : {}),
    });

    await emitAgentProgress(
      task,
      reviewConfig,
      "monitoring",
      `Validator model call ${monitorPass} completed.`,
      cycleResult.loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "model-call",
          phase: "completed",
          label: `Validator model call ${monitorPass}`,
          detail: `Returned ${turn.toolCalls.length} tool call(s).`,
          tone: "success",
          provider: reviewConfig.provider,
          model: reviewConfig.model,
          ...(metadata ? { metadata } : {}),
        },
      },
    );
  }

  const decision = parseAutopilotDecisionFromTurn(turn, monitorPass);

  if (!decision) {
    await emitAgentProgress(
      task,
      reviewConfig,
      "monitoring",
      `Validator pass ${monitorPass} returned an invalid decision.`,
      cycleResult.loopState,
      onStateChange,
      undefined,
      {
        timelineEvent: {
          kind: "validator",
          phase: "failed",
          label: `Validator pass ${monitorPass}`,
          detail: "Machdoch validation did not return a structured decision.",
          tone: "danger",
          metadata: {
            validatorPass: monitorPass,
          },
        },
      },
    );
    throw new Error(
      "Machdoch validation did not return a structured decision.",
    );
  }

  await emitAgentProgress(
    task,
    reviewConfig,
    "monitoring",
    decision.decision === "complete"
      ? `Validator pass ${monitorPass} accepted the task as complete.`
      : `Validator pass ${monitorPass} requested continuation: ${decision.rationale}`,
    cycleResult.loopState,
    onStateChange,
    undefined,
    {
      timelineEvent: {
        kind: "validator",
        phase:
          decision.decision === "complete"
            ? "passed"
            : "requested-continuation",
        label: `Validator pass ${monitorPass}`,
        detail: decision.rationale,
        tone: decision.decision === "complete" ? "success" : "warning",
        metadata: {
          validatorPass: monitorPass,
          confidence: decision.confidence,
          missingRequirements: decision.missingRequirements.length,
          requiredActions: decision.requiredActions.length,
        },
      },
    },
  );

  return decision;
};

const runModelDrivenLoop = async (
  task: string,
  config: RuntimeConfig,
  taskContext: ResolvedTaskContext,
  contextSections: TaskExecutionSection[],
  conversationContext: PreparedConversationPromptContext,
  imageInputs: ModelDrivenExecutionParams["imageInputs"],
  executorAdapter: AgentModelAdapter | undefined,
  monitorAdapter: AgentModelAdapter | undefined,
  additionalToolDefinitions: ModelDrivenExecutionParams["additionalToolDefinitions"],
  systemPromptSections: ModelDrivenExecutionParams["systemPromptSections"],
  structuredOutput: ModelDrivenExecutionParams["structuredOutput"],
  resultProtocol: ModelDrivenExecutionParams["resultProtocol"],
  signal: AbortSignal | undefined,
  onStateChange: TaskExecutionProgressHandler | undefined,
  onActionOutput: TaskActionOutputHandler | undefined,
  onStreamActivity: (() => void) | undefined,
  runId: string | undefined,
  providedInstructionPlan: InstructionDeliveryPlan | undefined,
  providedInstructionReceipts: InstructionDeliveryReceipt[] | undefined,
  elicit: McpElicitationHandler | undefined,
): Promise<TaskExecutionResult> => {
  const instructionResolution = taskContext.instructionResolution;
  if (!instructionResolution) {
    throw new Error(
      "The model execution boundary did not receive a frozen instruction resolution.",
    );
  }
  const instructionPlan =
    providedInstructionPlan ??
    (await createInstructionDeliveryPlanForRuntime(instructionResolution, {
      workspaceRoot: config.workspaceRoot,
      parallelAgentMode: conversationContext.parallelAgentMode,
    }));
  const instructionPlans = [instructionPlan];
  const instructionReceipts = providedInstructionReceipts ?? [];
  const finish = (result: TaskExecutionResult): TaskExecutionResult =>
    attachInstructionDeliveryMetadata(
      result,
      instructionResolution,
      instructionPlan,
      instructionPlans,
      instructionReceipts,
    );
  const mcpInitializationSections = renderMcpInitializationInstructionSections(
    instructionResolution.mcpInitializationInstructions,
  );
  const apiEnrollment = await createApiEnrollmentSnapshot(
    config.provider === "unconfigured" ? "openai" : config.provider,
    instructionResolution,
    instructionPlan,
    config.workspaceRoot,
  );
  let cycleResult = await runExecutorCycle(
    task,
    config,
    taskContext,
    contextSections,
    conversationContext,
    imageInputs,
    executorAdapter,
    additionalToolDefinitions,
    systemPromptSections,
    structuredOutput,
    resultProtocol,
    undefined,
    signal,
    onStateChange,
    onActionOutput,
    onStreamActivity,
    runId,
    instructionResolution,
    apiEnrollment,
    mcpInitializationSections,
    instructionPlan,
    instructionReceipts,
    elicit,
  );
  let executorIterations = 1;
  const decisions: TaskAutopilotDecision[] = [];
  const autopilotExecutorIterationLimit =
    resolveRuntimeAgentLimits(config).autopilotExecutorIterations;

  if (
    resultProtocol ||
    Object.hasOwn(conversationContext.memory, "poseScene") ||
    config.mode !== "machdoch" ||
    cycleResult.result.status !== "executed"
  ) {
    return finish(cycleResult.result);
  }

  while (true) {
    const buildAutopilotReport = (): TaskAutopilotReport => ({
      executorIterations,
      validatorPasses: decisions.length,
      continuationCount: decisions.filter(
        (decision) => decision.decision === "continue",
      ).length,
      maxExecutorIterations: autopilotExecutorIterationLimit,
      decisions: [...decisions],
    });

    let decision: TaskAutopilotDecision;

    try {
      decision = await runAutopilotMonitorPass(
        task,
        config,
        taskContext,
        cycleResult,
        decisions,
        monitorAdapter,
        signal,
        onStateChange,
        instructionResolution,
        instructionPlan,
        instructionPlans,
        instructionReceipts,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      return finish(
        attachAutopilotReport(
          finalizeBlockedResult(
            task,
            config,
            cycleResult.loopState,
            "Machdoch validation could not complete because the monitor step failed.",
            message,
          ),
          buildAutopilotReport(),
        ),
      );
    }

    decisions.push(decision);
    const autopilotReport = buildAutopilotReport();

    if (decision.decision === "complete") {
      return finish(attachAutopilotReport(cycleResult.result, autopilotReport));
    }

    if (
      autopilotExecutorIterationLimit !== null &&
      executorIterations >= autopilotExecutorIterationLimit
    ) {
      return finish(
        attachAutopilotReport(
          finalizeBlockedResult(
            task,
            config,
            cycleResult.loopState,
            "Machdoch reached its continuation limit before the monitor could verify completion.",
            `The monitor requested more work after ${executorIterations} executor iteration(s). Last rationale: ${decision.rationale}`,
          ),
          autopilotReport,
        ),
      );
    }

    cycleResult = await runExecutorCycle(
      task,
      config,
      taskContext,
      contextSections,
      conversationContext,
      imageInputs,
      executorAdapter,
      additionalToolDefinitions,
      systemPromptSections,
      structuredOutput,
      resultProtocol,
      {
        continuationIndex: autopilotReport.continuationCount,
        rationale: decision.rationale,
        missingRequirements: decision.missingRequirements,
        requiredActions: decision.requiredActions,
      },
      signal,
      onStateChange,
      onActionOutput,
      onStreamActivity,
      runId,
      instructionResolution,
      apiEnrollment,
      mcpInitializationSections,
      instructionPlan,
      instructionReceipts,
      elicit,
    );
    executorIterations += 1;

    if (cycleResult.result.status !== "executed") {
      return finish(
        attachAutopilotReport(cycleResult.result, buildAutopilotReport()),
      );
    }
  }
};

const shouldAttemptModelExecution = (
  config: RuntimeConfig,
  overrideAdapter: AgentModelAdapter | undefined,
): boolean => {
  if (overrideAdapter) {
    return true;
  }

  if (!isProviderReachable(config) || config.provider === "unconfigured") {
    return false;
  }

  return config.providerAvailability.some(
    (entry) => entry.provider === config.provider && entry.configured,
  );
};

const createNativeAskUserSession = (
  params: ModelDrivenExecutionParams,
  config: RuntimeConfig,
): AskUserToolSession | undefined => {
  const onStateChange = params.onStateChange;
  const provider = config.provider;
  if (
    !onStateChange ||
    provider === "unconfigured" ||
    params.conversationContext?.agentFeatures?.liveControl !== true ||
    params.conversationContext.poseScene ||
    params.resultProtocol
  ) {
    return undefined;
  }
  return createAskUserToolSession({
    provider,
    model: config.model,
    questionTimeoutMs: resolveQuestionTimeoutMs(config),
    publish: (extras) => {
      void Promise.resolve(
        onStateChange({
          task: params.task,
          mode: config.mode,
          state: "executing",
          message:
            extras.agentLive?.question?.status === "pending"
              ? "Waiting for your answer."
              : "Continuing the task.",
          executedTools: [],
          outputSections: [],
          cancellable: true,
          ...extras,
        }),
      ).catch((error: unknown) => {
        console.error("Could not publish the agent question", error);
      });
    },
  });
};

export const maybeExecuteModelDrivenTask = async (
  params: ModelDrivenExecutionParams,
): Promise<TaskExecutionResult | undefined> => {
  if (!shouldAttemptModelExecution(params.config, params.modelAdapter)) {
    return undefined;
  }

  const instructionResolution = params.taskContext.instructionResolution;
  const instructionReceipts = params.instructionDeliveryReceipts ?? [];
  let instructionPlan = params.instructionDeliveryPlan;
  try {
    const adaptivePlan = await resolveAdaptiveExecutionPlan(
      params.task,
      params.config,
      params.conversationContext,
    );
    const executionConfig = adaptivePlan
      ? { ...params.config, reasoning: adaptivePlan.reasoning }
      : params.config;
    if (instructionResolution && instructionPlan === undefined) {
      instructionPlan = await createInstructionDeliveryPlanForRuntime(
        instructionResolution,
        {
          workspaceRoot: executionConfig.workspaceRoot,
          parallelAgentMode: params.conversationContext?.parallelAgentMode,
        },
      );
    }
    const preparedConversationContext = await prepareConversationPromptContext(
      params.task,
      executionConfig,
      params.conversationContext,
      params.signal,
      adaptivePlan,
      isAgentCliProvider(executionConfig.provider) &&
        params.conversationContext?.sessionId &&
        (await hasAlignedProviderSession(
          {
            chatSessionId: params.conversationContext.sessionId,
            workspaceRoot: executionConfig.workspaceRoot,
          },
          executionConfig.provider,
          executionConfig.model,
          params.conversationContext.history ?? [],
        ))
        ? "skip"
        : "use",
    );

    if (
      params.conversationContext?.parallelAgentMode === "native" &&
      instructionPlan
    ) {
      assertNativeSubagentInstructionDelivery(instructionPlan);
    }
    const parallelMode = resolveParallelAgentMode(
      executionConfig.provider,
      executionConfig.model,
      params.conversationContext?.parallelAgentMode,
      instructionPlan,
    );
    preparedConversationContext.parallelAgentMode = parallelMode;

    const parallelTool =
      (parallelMode === "read-only" || parallelMode === "machdoch") &&
      hasEntitlement("agents.concurrent") &&
      isProviderReachable(executionConfig) &&
      executionConfig.providerAvailability.some(
        (entry) =>
          entry.provider === executionConfig.provider && entry.configured,
      ) &&
      !params.resultProtocol &&
      !params.conversationContext?.poseScene &&
      !params.additionalToolDefinitions?.some(
        (tool) => tool.spec.name === "run_parallel_agents",
      )
        ? createParallelAgentSessionTool({
            config: executionConfig,
            task: params.task,
            taskContext: params.taskContext,
            mode: parallelMode,
            ...(instructionPlan
              ? { instructionDeliveryPlan: instructionPlan }
              : {}),
            preparedConversationContext,
            ...(adaptivePlan ? { maxWorkers: adaptivePlan.maxWorkers } : {}),
            ...(params.signal ? { signal: params.signal } : {}),
            ...(params.onStreamActivity
              ? { onStreamActivity: params.onStreamActivity }
              : {}),
            ...(params.onStateChange || params.onStreamActivity
              ? {
                  onProgress: (timelineEvent: ProgressTimelineEvent) => {
                    return params.onStateChange?.({
                      task: params.task,
                      mode: executionConfig.mode,
                      state: "executing",
                      message: `${timelineEvent.label} ${timelineEvent.phase}${timelineEvent.detail ? `: ${timelineEvent.detail}` : "."}`,
                      executedTools: [],
                      outputSections: [],
                      cancellable: true,
                      timelineEvent,
                    });
                  },
                }
              : {}),
          })
        : undefined;
    if (isAgentCliProvider(params.config.provider) && !params.modelAdapter) {
      const result = await maybeExecuteExternalAgentProviderTask({
        ...params,
        config: executionConfig,
        preparedConversationContext,
        ...(instructionPlan
          ? { instructionDeliveryPlan: instructionPlan }
          : {}),
        instructionDeliveryReceipts: instructionReceipts,
        ...(params.resultProtocol?.kind === "goal-evaluation" &&
        executionConfig.mode !== "machdoch"
          ? { scopedWorkerToolDefinitions: [] }
          : {}),
        ...(parallelTool
          ? {
              additionalToolDefinitions: [
                ...(params.additionalToolDefinitions ?? []),
                parallelTool.definition,
              ],
            }
          : {}),
      });
      if (!result) return undefined;
      const parallelWorkerFailure = parallelTool?.hasWorkerFailure() ?? false;
      const parallelCompletionBlocker = parallelTool?.getCompletionBlocker();
      return {
        ...finalizePoseSceneResult(result, preparedConversationContext.memory),
        ...(parallelCompletionBlocker && result.status === "executed"
          ? {
              status: "failed" as const,
              summary: parallelCompletionBlocker,
              reason: parallelCompletionBlocker,
            }
          : {}),
        ...(parallelMode !== "disabled" ||
        preparedConversationContext.reasoningBankRetrievedIds
          ? {
              metadata: {
                ...result.metadata,
                ...(parallelMode !== "disabled"
                  ? { parallelAgentMode: parallelMode, parallelWorkerFailure }
                  : {}),
                ...(preparedConversationContext.reasoningBankRetrievedIds
                  ? {
                      reasoningBankRetrievedIds:
                        preparedConversationContext.reasoningBankRetrievedIds,
                    }
                  : {}),
              },
            }
          : {}),
      };
    }
    const askUser = createNativeAskUserSession(params, executionConfig);
    const additionalToolDefinitions = [
      ...(params.additionalToolDefinitions ?? []),
      ...(parallelTool ? [parallelTool.definition] : []),
      ...(askUser ? [askUser.definition] : []),
    ];
    const result = await runModelDrivenLoop(
      params.task,
      executionConfig,
      params.taskContext,
      params.contextSections,
      preparedConversationContext,
      params.imageInputs,
      params.modelAdapter,
      params.monitorModelAdapter,
      additionalToolDefinitions,
      params.systemPromptSections,
      params.structuredOutput,
      params.resultProtocol,
      params.signal,
      params.onStateChange,
      params.onActionOutput,
      params.onStreamActivity,
      params.runId ?? `task-${randomUUID()}`,
      instructionPlan,
      instructionReceipts,
      askUser?.elicit,
    ).finally(() => askUser?.close());
    const parallelWorkerFailure = parallelTool?.hasWorkerFailure() ?? false;
    const parallelCompletionBlocker = parallelTool?.getCompletionBlocker();
    return {
      ...finalizePoseSceneResult(result, preparedConversationContext.memory),
      ...(parallelCompletionBlocker && result.status === "executed"
        ? {
            status: "failed" as const,
            summary: parallelCompletionBlocker,
            reason: parallelCompletionBlocker,
            ...(result.response
              ? {
                  response: {
                    ...result.response,
                    markdown: `${result.response.markdown}\n\n${parallelCompletionBlocker}`,
                  },
                }
              : {}),
          }
        : {}),
      ...(parallelMode !== "disabled" ||
      preparedConversationContext.reasoningBankRetrievedIds
        ? {
            metadata: {
              ...result.metadata,
              ...(parallelMode !== "disabled"
                ? { parallelAgentMode: parallelMode, parallelWorkerFailure }
                : {}),
              ...(preparedConversationContext.reasoningBankRetrievedIds
                ? {
                    reasoningBankRetrievedIds:
                      preparedConversationContext.reasoningBankRetrievedIds,
                  }
                : {}),
            },
          }
        : {}),
    };
  } catch (error) {
    const message = getRuntimeErrorMessage(error);
    const summary = createModelRuntimeFailureSummary(params.config, error);

    const result = createExecutionResult(
      {
        task: params.task,
        mode: params.config.mode,
        status:
          error instanceof InstructionSystemError &&
          error.code !== "DELIVERY_INDETERMINATE"
            ? "blocked"
            : "failed",
        summary,
        executedTools: [],
        outputSections: [
          ...params.contextSections,
          createModelRuntimeErrorSection(params.config, error),
        ],
      },
      message,
    );
    return instructionResolution && instructionPlan
      ? attachInstructionDeliveryMetadata(
          result,
          instructionResolution,
          instructionPlan,
          [instructionPlan],
          instructionReceipts,
        )
      : result;
  }
};
