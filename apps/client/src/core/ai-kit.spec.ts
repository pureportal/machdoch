import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runAiKitCommand } from "./ai-kit.js";

interface RecordedExchange {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  status?: number;
  responseHeaders?: Record<string, string>;
  events?: { event: string; data: unknown }[];
  json?: unknown;
}

interface Fixture {
  input: Record<string, unknown>;
  base: string;
  exchanges: RecordedExchange[];
  output: unknown;
}

const FIXTURES = join(import.meta.dirname, "__test__", "fixtures", "ai-kit");
const API_KEY = "test-key";

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

interface ReceivedRequest {
  method: string | undefined;
  path: string | undefined;
  headers: Record<string, unknown>;
  body: unknown;
}

async function replay(
  exchanges: RecordedExchange[],
): Promise<{ url: string; requests: ReceivedRequest[] }> {
  const requests: ReceivedRequest[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString("utf8");
    requests.push({
      method: request.method,
      path: request.url,
      headers: request.headers,
      body: raw ? JSON.parse(raw) : undefined,
    });
    const exchange = exchanges[requests.length - 1];
    if (!exchange) {
      response.writeHead(599).end();
      return;
    }
    const headers = exchange.responseHeaders ?? {};
    if (exchange.events) {
      response.writeHead(exchange.status ?? 200, {
        ...headers,
        "content-type": "text/event-stream",
      });
      response.end(
        exchange.events
          .map(
            ({ event, data }) => `event: ${event}
data: ${JSON.stringify(data)}

`,
          )
          .join(""),
      );
      return;
    }
    response.writeHead(exchange.status ?? 200, {
      ...headers,
      "content-type": "application/json",
    });
    response.end(JSON.stringify(exchange.json));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
  };
}

async function command(input: unknown): Promise<string> {
  const lines: string[] = [];
  await runAiKitCommand(Readable.from([JSON.stringify(input)]), (line) =>
    lines.push(line),
  );
  expect(lines).toHaveLength(1);
  return lines.join("");
}

describe("ai-kit command", () => {
  const fixtures = readdirSync(FIXTURES).filter((name) =>
    name.endsWith(".json"),
  );

  it.each(fixtures)("replays %s through the kit", async (name) => {
    vi.stubEnv("PUREPORTAL_AI_PRIVATE_NETWORK", "enabled");
    const fixture = JSON.parse(
      readFileSync(join(FIXTURES, name), "utf8"),
    ) as Fixture;
    const provider = await replay(fixture.exchanges);

    const output = await command({
      ...fixture.input,
      connection: {
        apiKey: API_KEY,
        baseUrl: `${provider.url}${fixture.base}`,
      },
    });

    expect(JSON.parse(output)).toEqual(fixture.output);
    expect(output).not.toContain(API_KEY);
    expect(provider.requests).toMatchObject(
      fixture.exchanges.map(({ method, path, headers }) => ({
        method,
        path: `${fixture.base}${path}`,
        headers: headers ?? {},
      })),
    );
    expect(provider.requests.map(({ body }) => body)).toEqual(
      fixture.exchanges.map(({ body }) => body),
    );
  });

  it.each([
    ["an unknown call", { call: "image", provider: "openai", connection: {} }],
    [
      "a subscription provider",
      {
        call: "run",
        provider: "codex",
        connection: {},
        request: { prompt: "Hi" },
      },
    ],
    [
      "workspace access",
      {
        call: "run",
        provider: "openai",
        connection: { apiKey: API_KEY },
        request: { prompt: "Hi", workspace: { root: "C:\\" } },
      },
    ],
    [
      "an unknown connection setting",
      {
        call: "verify",
        provider: "openai",
        connection: { apiKey: API_KEY, region: "eu" },
      },
    ],
  ])("rejects %s before contacting a provider", async (_, input) => {
    expect(JSON.parse(await command(input))).toEqual({
      ok: false,
      error: {
        code: "invalid_request",
        message: expect.any(String),
        uncertain: false,
        status: null,
        requestId: null,
      },
    });
  });

  it("rejects private endpoints unless the kit policy allows them", async () => {
    const provider = await replay([]);

    const output = JSON.parse(
      await command({
        call: "verify",
        provider: "openai",
        connection: { apiKey: API_KEY, baseUrl: `${provider.url}/v1` },
      }),
    );

    expect(output).toMatchObject({
      ok: false,
      error: { code: "blocked_endpoint" },
    });
    expect(provider.requests).toHaveLength(0);
  });
});
