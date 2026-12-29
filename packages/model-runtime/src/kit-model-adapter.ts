import {
  run,
  type AiEvent,
  type AiFile,
  type AiImage,
  type AiMessage,
  type AiProvider,
  type AiRequest,
  type AiResult,
  type AiToolChoice,
  type AiUsage,
  type ReasoningEffort,
} from "@pureportal/ai";
import { limitChatHistory } from "./chat-history-limit.ts";
import type { LocalModelConnection, ModelConnection } from "./connections.ts";
import { FinalAnswerSnapshots } from "./final-answer-snapshots.ts";
import { runLocalModel } from "./local-model-run.ts";
import { getModelContextWindowTokens } from "./model-capabilities.ts";
import { supportsNativeSubagents } from "./native-subagents.ts";
import { normalizeModelId } from "./normalize-model-id.ts";
import { resolveProviderPromptCacheKey } from "./provider-prompt-cache.ts";
import { assertReasoningExecutionModeSupportedForProviderModel } from "./reasoning-execution-modes.ts";
import { assertReasoningModeSupportedForProviderModel } from "./reasoning-modes.ts";
import type {
  AgentModelAdapter,
  AgentModelContinueParams,
  AgentModelImageInput,
  AgentModelRequestAttemptHandler,
  AgentModelStartParams,
  AgentModelStreamEvent,
  AgentModelStreamEventHandler,
  AgentModelStreamUsage,
  AgentModelToolResult,
  AgentModelTurn,
  ReasoningMode,
} from "./types.ts";

type AdapterConnection = ModelConnection | LocalModelConnection;
type AdapterProvider = AdapterConnection["provider"];

const KIT_PROVIDERS = {
  openai: "openai",
  anthropic: "anthropic",
  google: "gemini",
  langdock: "langdock",
  local: "compatible",
} as const satisfies Record<AdapterProvider, AiProvider>;
const NATIVE_SUBAGENT_LIMIT = 4;
const ADAPTIVE_THINKING_MODEL =
  /^claude-(?:(?:fable|mythos|opus|sonnet|haiku)-5|5-(?:fable|mythos|opus|sonnet|haiku)|opus-4-[678]|4-[678]-opus|sonnet-4-6|4-6-sonnet|mythos-preview)(?:-|$)/u;

interface TurnCall {
  operation: "startTurn" | "continueTurn";
  signal?: AbortSignal | undefined;
  onStreamEvent?: AgentModelStreamEventHandler;
  onRequestAttempt?: AgentModelRequestAttemptHandler;
}

function effortOf(
  provider: AdapterProvider,
  model: string,
  reasoning: ReasoningMode | undefined,
): ReasoningEffort | undefined {
  if (!reasoning || reasoning === "default") return undefined;
  assertReasoningModeSupportedForProviderModel(reasoning, provider, model);
  if (reasoning === "aeon")
    throw new Error("Aeon reasoning is only available through agent CLIs.");
  return reasoning === "ultra" ? "max" : reasoning;
}

function toolChoiceOf(
  connection: AdapterConnection,
  start: AgentModelStartParams,
): AiToolChoice | undefined {
  if (!start.tools.length) return undefined;
  const choice = start.toolChoice ?? "required";
  const anthropicRoute =
    connection.provider === "anthropic" ||
    (connection.provider === "langdock" &&
      start.model.trim().toLowerCase().startsWith("claude-"));
  return choice === "required" &&
    anthropicRoute &&
    ADAPTIVE_THINKING_MODEL.test(normalizeModelId(start.model))
    ? "auto"
    : choice;
}

function attachments(
  images: readonly AgentModelImageInput[] | undefined,
): Pick<AiRequest, "images" | "files"> {
  const inline: AiImage[] = [];
  const files: AiFile[] = [];
  for (const image of images ?? [])
    if (image.mediaType === "image/heic" || image.mediaType === "image/heif")
      files.push({
        name: image.path,
        mediaType: image.mediaType,
        data: image.data,
      });
    else
      inline.push({
        mediaType: image.mediaType,
        data: image.data,
        ...(image.detail ? { detail: image.detail } : {}),
      });
  return {
    ...(inline.length ? { images: inline } : {}),
    ...(files.length ? { files } : {}),
  };
}

function toolMessage(result: AgentModelToolResult): AiMessage {
  const texts = (result.content ?? []).flatMap((part) =>
    part.type === "text" && part.text.trim() ? [part.text.trim()] : [],
  );
  const images = (result.content ?? []).flatMap((part): AiImage[] =>
    part.type === "image" && part.data.trim()
      ? [
          {
            mediaType: part.mediaType,
            data: part.data,
            detail: part.detail ?? "original",
          },
        ]
      : [],
  );
  return {
    role: "tool",
    callId: result.callId,
    name: result.name,
    content: texts.length ? texts.join("\n\n") : result.output.trim(),
    ...(images.length ? { images } : {}),
    ...(result.isError ? { isError: true } : {}),
  };
}

export function agentModelUsage(usage: AiUsage): AgentModelStreamUsage {
  const inputTokens = usage.inputTokens + usage.cachedInputTokens;
  return {
    inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: inputTokens + usage.outputTokens,
    cachedInputTokens: usage.cachedInputTokens,
    cacheReadInputTokens: usage.cachedInputTokens,
    reasoningTokens: usage.reasoningTokens,
  };
}

function send(
  handler: AgentModelStreamEventHandler | undefined,
  event: AgentModelStreamEvent | null,
): void {
  if (!handler || !event) return;
  try {
    handler(event);
  } catch {
    return;
  }
}

export class KitModelAdapter implements AgentModelAdapter {
  private start: AgentModelStartParams | undefined;
  private history: AiMessage[] = [];
  private usedTokens = 0;

  constructor(private readonly connection: AdapterConnection) {}

  async startTurn(params: AgentModelStartParams): Promise<AgentModelTurn> {
    this.start = params;
    this.history = [];
    return this.turn(
      params,
      { prompt: params.userPrompt, ...attachments(params.imageInputs) },
      { ...params, operation: "startTurn" },
    );
  }

  async continueTurn(
    params: AgentModelContinueParams,
  ): Promise<AgentModelTurn> {
    if (!this.start || !this.history.length)
      throw new Error("The model adapter cannot continue before it starts.");
    for (const result of params.toolResults)
      send(params.onStreamEvent, {
        type: "tool-result",
        provider: this.connection.provider,
        id: result.callId,
        name: result.name,
        output: result.output,
        ...(result.isError ? { isError: true } : {}),
        ...(result.content ? { content: result.content } : {}),
      });
    this.history = this.historyWith(
      this.start.model,
      params.toolResults.map(toolMessage),
    );
    return this.turn(this.start, {}, { ...params, operation: "continueTurn" });
  }

  private historyWith(model: string, results: AiMessage[]): AiMessage[] {
    const contextTokens =
      this.connection.provider === "local"
        ? getModelContextWindowTokens(this.connection.provider, model)
        : null;
    return contextTokens === null
      ? [...this.history, ...results]
      : limitChatHistory(this.history, results, this.usedTokens, contextTokens);
  }

  private request(start: AgentModelStartParams): AiRequest {
    const { connection } = this;
    const provider = connection.provider;
    const model = start.model;
    const reasoningMode =
      connection.provider === "local"
        ? "standard"
        : (connection.reasoningMode ?? "standard");
    assertReasoningExecutionModeSupportedForProviderModel(
      reasoningMode,
      provider,
      model,
    );
    const effort = effortOf(provider, model, start.reasoning);
    const toolChoice = toolChoiceOf(connection, start);
    const promptCacheKey = resolveProviderPromptCacheKey(
      provider,
      model,
      start.systemPrompt,
      start.tools,
    );
    return {
      provider: KIT_PROVIDERS[provider],
      ...(connection.provider === "local"
        ? {}
        : {
            connection: {
              apiKey: connection.apiKey,
              ...(connection.baseUrl ? { baseUrl: connection.baseUrl } : {}),
              ...(connection.region ? { region: connection.region } : {}),
              ...(connection.allowPrivateNetwork
                ? { allowPrivateNetwork: true }
                : {}),
            },
          }),
      model,
      ...(effort ? { effort } : {}),
      ...(reasoningMode === "pro" ? { pro: true } : {}),
      ...(start.parallelAgentMode === "native" &&
      supportsNativeSubagents(provider, model)
        ? { subagents: NATIVE_SUBAGENT_LIMIT }
        : {}),
      instructions: start.systemPrompt,
      functionTools: start.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        ...(tool.strict === false ? { strict: false } : {}),
      })),
      ...(toolChoice ? { toolChoice, parallelToolCalls: false } : {}),
      ...(start.structuredOutput
        ? {
            outputSchema: start.structuredOutput.schema as Record<
              string,
              unknown
            >,
          }
        : {}),
      ...(start.maxOutputTokens !== undefined
        ? { maxOutputTokens: start.maxOutputTokens }
        : {}),
      ...(promptCacheKey ? { promptCacheKey } : {}),
    };
  }

  private async turn(
    start: AgentModelStartParams,
    input: Pick<AiRequest, "prompt" | "images" | "files">,
    call: TurnCall,
  ): Promise<AgentModelTurn> {
    const provider = this.connection.provider;
    const stream = call.onStreamEvent;
    const answer = new FinalAnswerSnapshots();
    let attempt = 1;
    let attemptStartedAt = Date.now();
    const onEvent = (event: AiEvent): void => {
      switch (event.type) {
        case "text":
          send(stream, { type: "text-delta", provider, delta: event.delta });
          if (event.phase === "final") {
            const snapshot = answer.append(event.delta);
            if (snapshot)
              send(stream, { type: "final-answer", provider, snapshot });
          }
          return;
        case "reasoning":
          send(stream, {
            type: "reasoning-delta",
            provider,
            delta: event.delta,
          });
          return;
        case "tool":
          if (event.status === "started")
            send(stream, {
              type: "tool-call-start",
              provider,
              id: event.id,
              name: event.name,
            });
          return;
        case "toolArguments":
          send(stream, {
            type: "tool-call-arguments-delta",
            provider,
            id: event.id,
            name: event.name,
            delta: event.delta,
          });
          return;
        case "retry":
          call.onRequestAttempt?.({
            provider,
            operation: call.operation,
            attempt,
            elapsedMs: Date.now() - attemptStartedAt,
            ok: false,
            errorName: event.code,
          });
          attempt = event.attempt + 1;
          attemptStartedAt = Date.now() + event.delayMs;
          return;
        default:
          return;
      }
    };
    let result: AiResult;
    try {
      const request: AiRequest = {
        ...this.request(start),
        ...input,
        history: this.history,
        ...(call.signal ? { signal: call.signal } : {}),
        onEvent,
      };
      result = await (this.connection.provider === "local"
        ? runLocalModel(this.connection, request)
        : run(request));
    } catch (error) {
      call.onRequestAttempt?.({
        provider,
        operation: call.operation,
        attempt,
        elapsedMs: Math.max(Date.now() - attemptStartedAt, 0),
        ok: false,
        ...(error instanceof Error
          ? { errorName: error.name, errorMessage: error.message }
          : {}),
      });
      const retracted = answer.retract();
      if (retracted)
        send(stream, { type: "final-answer", provider, snapshot: retracted });
      send(stream, {
        type: "error",
        provider,
        message: error instanceof Error ? error.message : String(error),
        ...(error instanceof Error &&
        "code" in error &&
        typeof error.code === "string"
          ? { code: error.code }
          : {}),
      });
      throw error;
    }
    call.onRequestAttempt?.({
      provider,
      operation: call.operation,
      attempt,
      elapsedMs: Math.max(Date.now() - attemptStartedAt, 0),
      ok: true,
    });
    this.history.push(...result.messages);
    for (const toolCall of result.toolCalls)
      send(stream, {
        type: "tool-call-done",
        provider,
        id: toolCall.id,
        name: toolCall.name,
        argumentsText: JSON.stringify(toolCall.arguments),
      });
    const completed = answer.complete();
    if (completed)
      send(stream, { type: "final-answer", provider, snapshot: completed });
    const usage = agentModelUsage(result.usage);
    this.usedTokens = usage.totalTokens ?? 0;
    send(stream, { type: "usage", provider, usage });
    return {
      text: (start.structuredOutput && result.structured !== null
        ? JSON.stringify(result.structured)
        : result.text
      ).trim(),
      toolCalls: result.toolCalls.map((toolCall) => ({
        id: toolCall.id,
        name: toolCall.name,
        arguments: toolCall.arguments,
        ...(toolCall.argumentError
          ? { argumentError: toolCall.argumentError }
          : {}),
      })),
      stopReason: result.toolCalls.length ? "tool_use" : "end_turn",
      usage,
    };
  }
}
