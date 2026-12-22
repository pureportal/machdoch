import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { handleCloudApi } from "../cloud/api";
import {
  createApiTestContext,
  testOrigin,
  type ApiTestContext,
} from "../routers/test-api";
import { cloudPrompts } from "./prompts";

const protocol = "2026-07-28";
let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(
    await readFile(new URL(path, import.meta.url), "utf8"),
  ) as T;
}

it("offers three to six prompts", () => {
  expect(cloudPrompts.length).toBeGreaterThanOrEqual(3);
  expect(cloudPrompts.length).toBeLessThanOrEqual(6);
});

it.each(cloudPrompts.map((prompt) => [prompt.name, prompt] as const))(
  "%s names only operations machdoch.cloud offers",
  async (_name, prompt) => {
    const document = await readJson<{
      paths: Record<string, Record<string, { operationId?: string }>>;
    }>("../../../../../openapi/machdoch-cloud.openapi.json");
    const operations = new Set(
      Object.values(document.paths).flatMap((methods) =>
        Object.values(methods).map((operation) => operation.operationId),
      ),
    );
    const values = Object.fromEntries(
      prompt.arguments.map((argument) => [argument.name, "Example"]),
    );
    const messages = await prompt.messages(values, {
      userId: "user",
      tenantId: "organization",
      scopes: ["mcp:read"],
      via: "mcp",
      grantId: null,
      clientId: null,
    });
    const text = messages
      .map((message) =>
        message.content.type === "text" ? message.content.text : "",
      )
      .join("\n");
    const named = text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
    expect(named.filter((name) => !operations.has(name))).toEqual([]);
  },
);

it("lists the prompts over MCP", async () => {
  const { actor, runtime } = context;
  const { token } = await runtime.identity.oauth.createPersonalAccessToken({
    userId: actor.userId,
    tenantId: actor.organizationId,
    name: "Prompt reader",
    scopes: ["mcp:read"],
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  const response = await handleCloudApi(
    new Request(`${testOrigin}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": protocol,
        "mcp-method": "prompts/list",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "prompts/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": protocol,
            "io.modelcontextprotocol/clientInfo": {
              name: "machdoch-cloud-test",
              version: "1.0.0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
    "127.0.0.1",
    runtime,
  );
  const body = (await response.json()) as {
    result: { prompts: { name: string }[] };
  };
  expect(body.result.prompts.map((prompt) => prompt.name)).toEqual([
    "start_issue",
    "triage_inbox",
    "review_cycle",
  ]);
});
