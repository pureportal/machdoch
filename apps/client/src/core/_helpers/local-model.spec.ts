import { createServer as createHttpServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer as createSocketServer } from "node:net";
import type {
  AgentModelAdapter,
  AgentModelStreamEvent,
} from "@machdoch/model-runtime/types";
import { createModelAdapter } from "@machdoch/model-runtime/connections";
import {
  isLocalModelInstalled,
  isProviderReachable,
  openLocalModelEndpoint,
} from "./local-model.js";

const tool = {
  name: "read_file",
  description: "Read a file.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: { path: { type: "string" } },
    required: ["path"],
  },
};

const chunk = (delta: object, finish_reason: string | null = null): string =>
  `data: ${JSON.stringify({
    id: "chat",
    object: "chat.completion.chunk",
    created: 1,
    model: "qwen4-35b-a3b",
    choices: [{ index: 0, delta, finish_reason }],
  })}\n\n`;

const toolCallReply = (id: string, totalTokens = 100): string[] => [
  chunk({ role: "assistant", reasoning_content: `thoughts ${id}` }),
  chunk({
    tool_calls: [
      {
        index: 0,
        id,
        type: "function",
        function: { name: "read_file", arguments: '{"path":"a.txt"}' },
      },
    ],
  }),
  chunk({}, "tool_calls"),
  `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: totalTokens, completion_tokens: 0 } })}\n\n`,
];

interface ChatRequest {
  authorization: string;
  messages: Array<Record<string, unknown>>;
}

const readBody = async (request: IncomingMessage): Promise<string> => {
  let body = "";
  for await (const part of request) body += String(part);
  return body;
};

describe("local model", () => {
  const servers: Array<{ close: () => unknown }> = [];

  const listen = async (
    server: Server | ReturnType<typeof createSocketServer>,
  ): Promise<string> => {
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    return `127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  const startRunControl = async (
    respond: (request: Record<string, unknown>) => object,
  ): Promise<void> => {
    const address = await listen(
      createSocketServer((socket) => {
        socket.on("error", () => {});
        socket.once("data", (data) =>
          socket.end(
            `${JSON.stringify(respond(JSON.parse(String(data)) as Record<string, unknown>))}\n`,
          ),
        );
      }),
    );
    vi.stubEnv("MACHDOCH_RUN_CONTROL_ADDRESS", address);
    vi.stubEnv("MACHDOCH_RUN_CONTROL_TOKEN", "control-token");
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const server of servers.splice(0)) server.close();
  });

  it("is available only inside the desktop app with the model installed", () => {
    vi.stubEnv("MACHDOCH_RUN_CONTROL_ADDRESS", "127.0.0.1:1");
    vi.stubEnv("MACHDOCH_RUN_CONTROL_TOKEN", "control-token");
    vi.stubEnv("MACHDOCH_LOCAL_MODEL", "0");
    expect(isLocalModelInstalled()).toBe(false);
    vi.stubEnv("MACHDOCH_LOCAL_MODEL", "1");
    expect(isLocalModelInstalled()).toBe(true);
    vi.stubEnv("MACHDOCH_RUN_CONTROL_TOKEN", "");
    expect(isLocalModelInstalled()).toBe(false);
  });

  it("keeps working in offline mode", () => {
    expect(isProviderReachable({ offline: true, provider: "local" })).toBe(
      true,
    );
    expect(isProviderReachable({ offline: true, provider: "openai" })).toBe(
      false,
    );
  });

  const startChatServer = async (
    replies: Array<string[] | "stopped">,
    requests: ChatRequest[],
  ): Promise<string> => {
    const address = await listen(
      createHttpServer((request, response) => {
        void readBody(request).then((body) => {
          requests.push({
            authorization: String(request.headers.authorization),
            messages: (JSON.parse(body) as Pick<ChatRequest, "messages">)
              .messages,
          });
          const reply = replies.shift();
          response.writeHead(200, { "content-type": "text/event-stream" });
          if (!reply || reply === "stopped") {
            response.write(chunk({ role: "assistant", content: "Half" }));
            setImmediate(() => response.destroy());
            return;
          }
          response.end(`${reply.join("")}data: [DONE]\n\n`);
        });
      }),
    );
    return `http://${address}`;
  };

  const createLocalAdapter = (): AgentModelAdapter =>
    createModelAdapter({
      provider: "local",
      model: "qwen4-35b-a3b",
      openEndpoint: (signal) => openLocalModelEndpoint("C:/workspace", signal),
    });

  const startParams = {
    model: "qwen4-35b-a3b",
    systemPrompt: "System.",
    userPrompt: "What does a.txt say?",
    tools: [tool],
    toolChoice: "auto" as const,
  };

  const resultFor = (callId: string, output: string) => ({
    toolResults: [{ callId, name: "read_file", output }],
  });

  it("follows the server when it restarts and keeps the reasoning between turns", async () => {
    const requests: ChatRequest[] = [];
    const origins = [
      await startChatServer([toolCallReply("call_1")], requests),
      await startChatServer(
        [[chunk({ role: "assistant", content: "It says hello." }, "stop")]],
        requests,
      ),
    ];
    let starts = 0;
    await startRunControl((request) => {
      expect(request).toMatchObject({
        action: "localModel",
        token: "control-token",
      });
      const result = { origin: origins[starts], apiKey: `key-${starts}` };
      starts += 1;
      return { ok: true, result };
    });
    const events: AgentModelStreamEvent[] = [];
    const onStreamEvent = (event: AgentModelStreamEvent): void => {
      events.push(event);
    };
    const adapter = createLocalAdapter();

    const first = await adapter.startTurn({ ...startParams, onStreamEvent });
    expect(first.toolCalls).toMatchObject([
      { id: "call_1", name: "read_file", arguments: { path: "a.txt" } },
    ]);
    const second = await adapter.continueTurn({
      ...resultFor("call_1", "hello"),
      onStreamEvent,
    });

    expect(second.text).toBe("It says hello.");
    expect(requests.map((request) => request.authorization)).toEqual([
      "Bearer key-0",
      "Bearer key-1",
    ]);
    expect(requests[1]!.messages[2]).toMatchObject({
      role: "assistant",
      reasoning_content: "thoughts call_1",
    });
    expect(
      events.flatMap((event) =>
        event.type === "reasoning-delta" ? [event.delta] : [],
      ),
    ).toEqual(["thoughts call_1"]);
  });

  it("repeats a request after the server was stopped", async () => {
    const requests: ChatRequest[] = [];
    const origins = [
      await startChatServer(["stopped"], requests),
      await startChatServer([toolCallReply("call_1")], requests),
    ];
    await startRunControl(() => ({
      ok: true,
      result: { origin: origins.shift(), apiKey: "key" },
    }));
    await expect(
      createLocalAdapter().startTurn(startParams),
    ).resolves.toMatchObject({ toolCalls: [{ id: "call_1" }] });
    expect(requests).toHaveLength(2);
  });

  it("removes the oldest tool results before the context is full", async () => {
    const requests: ChatRequest[] = [];
    const origin = await startChatServer(
      [
        toolCallReply("first", 5_000),
        toolCallReply("second", 35_000),
        toolCallReply("third", 60_000),
        toolCallReply("fourth", 40_000),
      ],
      requests,
    );
    await startRunControl(() => ({
      ok: true,
      result: { origin, apiKey: "key" },
    }));
    const adapter = createLocalAdapter();
    await adapter.startTurn(startParams);
    await adapter.continueTurn(resultFor("first", "a".repeat(90_000)));
    await adapter.continueTurn(resultFor("second", "b".repeat(30_000)));
    await adapter.continueTurn(resultFor("third", "latest"));

    expect(requests[2]!.messages[3]!.content).toBe("a".repeat(90_000));
    const shortened = requests[3]!.messages;
    expect(shortened).toHaveLength(8);
    expect(shortened[3]!.content).toContain("Removed to save space");
    expect(shortened[2]).not.toHaveProperty("reasoning_content");
    expect(shortened[5]!.content).toBe("b".repeat(30_000));
    expect(shortened[7]!.content).toBe("latest");
  });

  it("reports why the desktop app could not start the model", async () => {
    await startRunControl(() => ({
      ok: false,
      error: "Qwen4 35B-A3B is not installed.",
    }));
    await expect(createLocalAdapter().startTurn(startParams)).rejects.toThrow(
      "Qwen4 35B-A3B is not installed.",
    );
  });
});
