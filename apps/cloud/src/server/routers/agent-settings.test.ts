import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

async function connect(): Promise<Client> {
  const server = new McpServer({ name: "docs", version: "1.0.0" });
  server.registerTool("lookup", { description: "Look up a runbook" }, () => ({
    content: [{ type: "text", text: "Runbook" }],
  }));
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "machdoch-test", version: "1.0.0" });
  await client.connect(clientTransport);
  return client;
}

beforeAll(async () => {
  context = await createApiTestContext({ mcpConnect: connect });
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("adds and removes Agent connectors and limits repositories", async () => {
  const { send } = context;
  const added = await send("agent-connectors", {
    method: "POST",
    body: { name: "docs", url: "https://docs.example.test/mcp", token: null },
  });
  expect(added.status).toBe(201);
  const connector = await added.json();
  expect(connector).toMatchObject({ name: "docs", authenticated: false });
  expect(added.headers.get("location")).toBe(
    `/api/v1/agent-connectors/${connector.id}`,
  );
  expect((await (await send("agent-connectors")).json()).items).toEqual([
    connector,
  ]);
  expect(
    (await send(`agent-connectors/${connector.id}`, { method: "DELETE" }))
      .status,
  ).toBe(204);
  expect((await (await send("agent-connectors")).json()).items).toEqual([]);

  expect(await (await send("agent-repositories")).json()).toEqual({
    repositoryIds: [],
  });
  const unknown = await send("agent-repositories", {
    method: "PUT",
    body: { repositoryIds: [randomUUID()] },
  });
  expect(unknown.status).toBe(422);
  const cleared = await send("agent-repositories", {
    method: "PUT",
    body: { repositoryIds: [] },
  });
  expect(await cleared.json()).toEqual({ repositoryIds: [] });
});
