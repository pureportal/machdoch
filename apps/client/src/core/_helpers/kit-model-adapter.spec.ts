import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { createModelAdapter } from "@machdoch/model-runtime/connections";
import type {
  AgentModelRequestAttempt,
  AgentModelStreamEvent,
  AgentModelToolSpec,
} from "@machdoch/model-runtime/types";

type ProviderEvent = Record<string, unknown> & { type: string };
type Exchange = { status: number } | { events: ProviderEvent[] };
interface Recorded {
  path: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

const servers: Server[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function provider(
  exchanges: Exchange[],
): Promise<{ url: string; requests: Recorded[] }> {
  const requests: Recorded[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({
      path: request.url ?? "",
      headers: request.headers,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    });
    const exchange = exchanges[requests.length - 1];
    if (!exchange) {
      response.writeHead(500).end();
      return;
    }
    if ("status" in exchange) {
      response
        .writeHead(exchange.status, { "content-type": "application/json" })
        .end(JSON.stringify({ error: { message: "Unavailable" } }));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(
      exchange.events
        .map(
          (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
        )
        .join(""),
    );
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
  };
}

const screenshot: AgentModelToolSpec = {
  name: "take_screenshot",
  description: "Captures a display.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["display"],
    properties: { display: { type: "integer" } },
  },
};

const answerMessage = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  status: "completed",
  phase: "final_answer",
  content: [
    {
      type: "output_text",
      text: "The screen shows a terminal.",
      annotations: [],
    },
  ],
};

it("streams an OpenAI tool turn and continues with an image tool result", async () => {
  vi.stubEnv("OPENAI_ORG_ID", "ambient-organization");
  vi.stubEnv("OPENAI_PROJECT_ID", "ambient-project");
  const call = {
    id: "fc_1",
    type: "function_call",
    call_id: "call_1",
    name: "take_screenshot",
    arguments: '{"display":1}',
    status: "completed",
  };
  const { url, requests } = await provider([
    {
      events: [
        { type: "response.created", response: { id: "resp_1", output: [] } },
        { type: "response.reasoning_summary_text.delta", delta: "Look first." },
        {
          type: "response.output_item.added",
          item: { ...call, arguments: "" },
        },
        {
          type: "response.function_call_arguments.delta",
          item_id: "fc_1",
          delta: '{"display":1}',
        },
        {
          type: "response.completed",
          response: {
            id: "resp_1",
            status: "completed",
            output: [
              {
                id: "rs_1",
                type: "reasoning",
                encrypted_content: "sealed",
                summary: [],
              },
              call,
            ],
            usage: {
              input_tokens: 120,
              input_tokens_details: { cached_tokens: 20 },
              output_tokens: 30,
              output_tokens_details: { reasoning_tokens: 12 },
            },
          },
        },
      ],
    },
    {
      events: [
        {
          type: "response.output_item.added",
          item: { ...answerMessage, status: "in_progress", content: [] },
        },
        {
          type: "response.output_text.delta",
          item_id: "msg_1",
          delta: "The screen ",
        },
        {
          type: "response.output_text.delta",
          item_id: "msg_1",
          delta: "shows a terminal.",
        },
        {
          type: "response.completed",
          response: {
            id: "resp_2",
            status: "completed",
            output: [answerMessage],
            usage: { input_tokens: 200, output_tokens: 9 },
          },
        },
      ],
    },
  ]);
  const adapter = createModelAdapter({
    provider: "openai",
    model: "gpt-5.6-sol",
    apiKey: "explicit-key",
    baseUrl: `${url}/v1`,
    reasoningMode: "pro",
    allowPrivateNetwork: true,
  });
  const events: AgentModelStreamEvent[] = [];
  const attempts: AgentModelRequestAttempt[] = [];

  const first = await adapter.startTurn({
    model: "gpt-5.6-sol",
    reasoning: "ultra",
    parallelAgentMode: "native",
    systemPrompt: "Inspect the screen.",
    userPrompt: "What is on screen?",
    tools: [screenshot],
    onStreamEvent: (event) => events.push(event),
    onRequestAttempt: (attempt) => attempts.push(attempt),
  });

  expect(first).toMatchObject({
    text: "",
    toolCalls: [
      { id: "call_1", name: "take_screenshot", arguments: { display: 1 } },
    ],
    stopReason: "tool_use",
    usage: {
      inputTokens: 120,
      cachedInputTokens: 20,
      outputTokens: 30,
      reasoningTokens: 12,
    },
  });
  expect(requests[0]!.path).toBe("/v1/responses");
  expect(requests[0]!.headers.authorization).toBe("Bearer explicit-key");
  expect(requests[0]!.headers["openai-organization"]).toBeUndefined();
  expect(requests[0]!.headers["openai-project"]).toBeUndefined();
  expect(requests[0]!.headers["openai-beta"]).toBe("responses_multi_agent=v1");
  expect(requests[0]!.body).toMatchObject({
    model: "gpt-5.6-sol",
    store: false,
    instructions: "Inspect the screen.",
    reasoning: { effort: "max", mode: "pro" },
    multi_agent: { enabled: true, max_concurrent_subagents: 4 },
    tool_choice: "required",
  });
  expect(requests[0]!.body).not.toHaveProperty("parallel_tool_calls", false);
  expect(String(requests[0]!.body.prompt_cache_key)).toMatch(
    /^machdoch-[0-9a-f]{48}$/,
  );
  expect(events.map((event) => event.type)).toEqual([
    "reasoning-delta",
    "tool-call-start",
    "tool-call-arguments-delta",
    "tool-call-done",
    "usage",
  ]);
  expect(events[3]).toMatchObject({
    id: "call_1",
    name: "take_screenshot",
    argumentsText: '{"display":1}',
  });
  expect(attempts).toMatchObject([
    { operation: "startTurn", attempt: 1, ok: true },
  ]);

  events.length = 0;
  const second = await adapter.continueTurn({
    toolResults: [
      {
        callId: "call_1",
        name: "take_screenshot",
        output: "Captured display 1.",
        content: [
          { type: "text", text: "Captured display 1." },
          { type: "image", mediaType: "image/png", data: "iVBORw0KGgo=" },
        ],
      },
    ],
    onStreamEvent: (event) => events.push(event),
  });

  expect(second).toMatchObject({
    text: "The screen shows a terminal.",
    toolCalls: [],
    stopReason: "end_turn",
  });
  expect(requests[1]!.body.input).toEqual([
    {
      role: "user",
      content: [{ type: "input_text", text: "What is on screen?" }],
    },
    { id: "rs_1", type: "reasoning", encrypted_content: "sealed", summary: [] },
    call,
    {
      type: "function_call_output",
      call_id: "call_1",
      output: [
        { type: "input_text", text: "Captured display 1." },
        {
          type: "input_image",
          image_url: "data:image/png;base64,iVBORw0KGgo=",
          detail: "original",
        },
      ],
    },
  ]);
  const answers = events.flatMap((event) =>
    event.type === "final-answer" ? [event.snapshot] : [],
  );
  expect(answers.map(({ status, text }) => ({ status, text }))).toEqual([
    { status: "streaming", text: "The screen " },
    { status: "streaming", text: "The screen shows a terminal." },
    { status: "completed", text: "The screen shows a terminal." },
  ]);
  expect(new Set(answers.map((answer) => answer.answerId)).size).toBe(1);
  expect(events[0]).toMatchObject({ type: "tool-result", id: "call_1" });
});

it("routes a Langdock Claude model to the regional Anthropic route", async () => {
  const { url, requests } = await provider([
    {
      events: [
        {
          type: "message_start",
          message: {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-5",
            content: [],
            usage: { input_tokens: 10, output_tokens: 1 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Nothing to capture." },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 4 },
        },
        { type: "message_stop" },
      ],
    },
  ]);
  const adapter = createModelAdapter({
    provider: "langdock",
    model: "claude-sonnet-5",
    apiKey: "langdock-key",
    baseUrl: url,
    region: "us",
    allowPrivateNetwork: true,
  });

  const turn = await adapter.startTurn({
    model: "claude-sonnet-5",
    systemPrompt: "Inspect the screen.",
    userPrompt: "Anything to capture?",
    tools: [screenshot],
  });

  expect(turn).toMatchObject({
    text: "Nothing to capture.",
    stopReason: "end_turn",
  });
  expect(requests[0]!.path).toBe("/anthropic/us/v1/messages");
  expect(requests[0]!.headers.authorization).toBe("Bearer langdock-key");
  expect(requests[0]!.headers["x-api-key"]).toBeUndefined();
  expect(requests[0]!.body).toMatchObject({
    model: "claude-sonnet-5",
    thinking: { type: "adaptive", display: "summarized" },
  });
  expect(requests[0]!.body).not.toHaveProperty(
    "tool_choice.disable_parallel_tool_use",
  );
});

const claudeAnswer = (
  content: Record<string, unknown>[],
  stopReason: string,
  inputTokens = 10,
): Exchange => ({
  events: [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-haiku-4-5",
        content: [],
        usage: { input_tokens: inputTokens, output_tokens: 1 },
      },
    },
    ...content.flatMap((block, index): ProviderEvent[] => [
      {
        type: "content_block_start",
        index,
        content_block:
          block.type === "tool_use"
            ? { ...block, input: {} }
            : block.type === "thinking"
              ? { type: "thinking", thinking: "", signature: "" }
              : { type: "text", text: "" },
      },
      ...(block.type === "thinking"
        ? [
            {
              type: "content_block_delta",
              index,
              delta: { type: "thinking_delta", thinking: block.thinking },
            },
          ]
        : []),
      {
        type: "content_block_delta",
        index,
        delta:
          block.type === "tool_use"
            ? {
                type: "input_json_delta",
                partial_json: JSON.stringify(block.input),
              }
            : block.type === "thinking"
              ? { type: "signature_delta", signature: block.signature }
              : { type: "text_delta", text: block.text },
      },
      { type: "content_block_stop", index },
    ]),
    {
      type: "message_delta",
      delta: { stop_reason: stopReason },
      usage: { output_tokens: 4 },
    },
    { type: "message_stop" },
  ],
});

const claudeAdapter = (url: string, model: string) =>
  createModelAdapter({
    provider: "anthropic",
    model,
    apiKey: "explicit-test-key",
    baseUrl: url,
    allowPrivateNetwork: true,
  });

const captureCall = (id: string) => ({
  type: "tool_use",
  id,
  name: "take_screenshot",
  input: { display: 1 },
});

it("asks Claude again when an answer broke its schema and drops the broken tool calls", async () => {
  const { url, requests } = await provider([
    claudeAnswer(
      [{ type: "text", text: "Capturing" }, captureCall("broken")],
      "schema_enforcement_failed",
    ),
    claudeAnswer([captureCall("valid")], "tool_use"),
  ]);
  const events: AgentModelStreamEvent[] = [];

  const turn = await claudeAdapter(url, "claude-opus-5-6").startTurn({
    model: "claude-opus-5-6",
    systemPrompt: "Inspect the screen.",
    userPrompt: "Capture it.",
    tools: [screenshot],
    onStreamEvent: (event) => events.push(event),
  });

  expect(requests).toHaveLength(2);
  expect(turn.toolCalls).toEqual([
    { id: "valid", name: "take_screenshot", arguments: { display: 1 } },
  ]);
  expect(events).toContainEqual({
    type: "text-retracted",
    provider: "anthropic",
    characters: "Capturing".length,
  });
  const [tool] = requests[0]!.body.tools as Record<string, unknown>[];
  expect(tool).toMatchObject({ name: "take_screenshot" });
  expect(tool).not.toHaveProperty("strict", true);
});

it("sends Claude user messages after the tool results and shortens a full history", async () => {
  const { url, requests } = await provider([
    claudeAnswer(
      [
        { type: "thinking", thinking: "Look.", signature: "sealed" },
        captureCall("call_1"),
      ],
      "tool_use",
    ),
    claudeAnswer([captureCall("call_2")], "tool_use", 170_000),
    claudeAnswer([{ type: "text", text: "Done." }], "end_turn"),
  ]);
  const adapter = claudeAdapter(url, "claude-haiku-4-5");
  const result = (callId: string, output: string) => ({
    callId,
    name: "take_screenshot",
    output,
  });
  await adapter.startTurn({
    model: "claude-haiku-4-5",
    systemPrompt: "Inspect the screen.",
    userPrompt: "Capture it twice.",
    tools: [screenshot],
  });
  await adapter.continueTurn({
    toolResults: [result("call_1", "first ".repeat(1_000))],
    userMessages: ["Only the left half."],
  });
  const steered = JSON.stringify(requests[1]!.body.messages);
  expect(steered).toContain('"signature":"sealed"');
  expect(steered.indexOf("Only the left half.")).toBeGreaterThan(
    steered.indexOf('"tool_use_id":"call_1"'),
  );

  const last = await adapter.continueTurn({
    toolResults: [result("call_2", "second")],
  });

  expect(last.text).toBe("Done.");
  const shortened = JSON.stringify(requests[2]!.body.messages);
  expect(shortened).not.toContain("first first");
  expect(shortened).toContain("Removed to save space");
  expect(shortened).not.toContain("sealed");
  for (const id of ["call_1", "call_2"]) {
    expect(shortened).toContain(`"id":"${id}"`);
    expect(shortened).toContain(`"tool_use_id":"${id}"`);
  }
  expect(shortened).toContain("Only the left half.");
  expect(shortened).toContain("second");
});

it("bounds Anthropic output, caches instructions and sends only the configured key", async () => {
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "ambient-token");
  const { url, requests } = await provider([
    {
      events: [
        {
          type: "message_start",
          message: {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-6",
            content: [],
            usage: { input_tokens: 4, output_tokens: 1 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Bounded answer" },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 3 },
        },
        { type: "message_stop" },
      ],
    },
  ]);
  const adapter = createModelAdapter({
    provider: "anthropic",
    model: "claude-sonnet-4-6",
    apiKey: "explicit-test-key",
    baseUrl: url,
    allowPrivateNetwork: true,
  });

  const turn = await adapter.startTurn({
    model: "claude-sonnet-4-6",
    systemPrompt: "System",
    userPrompt: "Question",
    tools: [],
    maxOutputTokens: 64,
  });

  expect(turn.text).toBe("Bounded answer");
  expect(requests[0]!.headers["x-api-key"]).toBe("explicit-test-key");
  expect(requests[0]!.headers.authorization).toBeUndefined();
  expect(requests[0]!.body).toMatchObject({
    max_tokens: 64,
    system: [
      { type: "text", text: "System", cache_control: { type: "ephemeral" } },
    ],
  });
});

it("reports each provider retry as a failed request attempt", async () => {
  const { url, requests } = await provider([
    { status: 503 },
    {
      events: [
        {
          type: "response.completed",
          response: {
            id: "resp_1",
            status: "completed",
            output: [
              {
                id: "msg_1",
                type: "message",
                role: "assistant",
                content: [
                  { type: "output_text", text: "Recovered", annotations: [] },
                ],
              },
            ],
            usage: { input_tokens: 4, output_tokens: 1 },
          },
        },
      ],
    },
  ]);
  const adapter = createModelAdapter({
    provider: "openai",
    model: "gpt-5.5",
    apiKey: "test-key",
    baseUrl: `${url}/v1`,
    allowPrivateNetwork: true,
  });
  const attempts: AgentModelRequestAttempt[] = [];

  const turn = await adapter.startTurn({
    model: "gpt-5.5",
    systemPrompt: "System",
    userPrompt: "Question",
    tools: [],
    onRequestAttempt: (attempt) => attempts.push(attempt),
  });

  expect(turn.text).toBe("Recovered");
  expect(requests).toHaveLength(2);
  expect(attempts).toMatchObject([
    { attempt: 1, ok: false, errorName: expect.any(String) },
    { attempt: 2, ok: true },
  ]);
});
