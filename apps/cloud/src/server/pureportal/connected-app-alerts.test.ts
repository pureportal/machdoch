import { afterAll, beforeAll, expect, it } from "vitest";
import type { InboxEntry } from "../../lib/cloud-inbox-contract";
import { handleCloudApi } from "../cloud/api";
import {
  createApiTestContext,
  testOrigin,
  type ApiTestContext,
} from "../routers/test-api";

const protocol = "2026-07-28";
let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

async function callTool(token: string, name: string): Promise<void> {
  const response = await handleCloudApi(
    new Request(`${testOrigin}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": protocol,
        "mcp-method": "tools/call",
        "mcp-name": name,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name,
          arguments: {},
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
    context.runtime,
  );
  expect(response.status).toBe(200);
}

it("notifies the owner once a day per alert kind", async () => {
  const { actor, runtime, send } = context;
  const { token } = await runtime.identity.oauth.createPersonalAccessToken({
    userId: actor.userId,
    tenantId: actor.organizationId,
    name: "Night agent",
    scopes: ["mcp:read"],
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  const [app] = await runtime.identity.oauth.connectedApps(actor.userId);

  await callTool(token, "list_teams");
  await callTool(token, "list_projects");

  const inbox: { items: InboxEntry[] } = await (
    await send("notifications")
  ).json();
  expect(
    inbox.items.filter((entry) => entry.kind === "connected_app"),
  ).toMatchObject([
    {
      actor: "Night agent",
      detail: "Called list_teams for the first time.",
      connectionId: app!.id,
    },
  ]);
});
