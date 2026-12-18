import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  defaultEstimateScale,
  type CloudActor,
} from "../../lib/cloud-contract";
import { handleCloudApi } from "../cloud/api";
import { createCloudRuntime, type CloudRuntime } from "../cloud/runtime";
import {
  createTestCloudDatabase,
  createTestOwner,
  createTestSession,
} from "../cloud/test-database";

const origin = "https://cloud.example.test";
const protocol = "2026-07-28";
let database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
let runtime: CloudRuntime;
let owner: CloudActor;
let session: Record<string, string>;
let teamId: string;

function send(path: string, init: RequestInit = {}) {
  return handleCloudApi(
    new Request(`${origin}${path}`, init),
    "127.0.0.1",
    runtime,
  );
}

async function mcp(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
) {
  const response = await send("/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": protocol,
      "mcp-method": method,
      ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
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
  });
  const text = await response.text();
  const data =
    text
      .split("\n")
      .find((line) => line.startsWith("data:"))
      ?.slice(5) ?? text;
  return { status: response.status, body: text ? JSON.parse(data) : null };
}

function bearer(token: string, write = false): RequestInit["headers"] {
  return {
    authorization: `Bearer ${token}`,
    ...(write
      ? { "content-type": "application/json", "idempotency-key": randomUUID() }
      : {}),
  };
}

function createLabel(token: string, title: string) {
  return send("/api/v1/labels", {
    method: "POST",
    headers: bearer(token, true),
    body: JSON.stringify({ teamId, title, color: "blue" }),
  });
}

async function addMember(role: string): Promise<string> {
  const userId = randomUUID();
  await database.engine.query(
    "INSERT INTO users (id,email,display_name) VALUES ($1,$2,'Member')",
    [userId, `${userId}@example.test`],
  );
  await database.engine.query(
    "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,$3)",
    [owner.organizationId, userId, role],
  );
  return userId;
}

async function accessToken(userId: string): Promise<string> {
  return (
    await runtime.identity.oauth.createPersonalAccessToken({
      userId,
      tenantId: owner.organizationId,
      name: "Agent",
      scopes: ["mcp:read", "mcp:write"],
      expiresAt: new Date(Date.now() + 86_400_000),
    })
  ).token;
}

beforeAll(async () => {
  database = await createTestCloudDatabase();
  runtime = createCloudRuntime(database, origin);
  owner = await createTestOwner(database);
  teamId = (
    await runtime.planning.createTeam(owner, randomUUID(), {
      name: "Team",
      key: "TM",
      visibility: "organization",
      estimateScale: defaultEstimateScale,
    })
  ).id;
  const { cookie } = await createTestSession(database, owner.userId);
  session = { cookie, origin, "content-type": "application/json" };
}, 120_000);

afterAll(async () => {
  await database?.close();
});

it("serves MCP and the API to access tokens with annotated tools", async () => {
  const metadata = await send("/.well-known/oauth-protected-resource/mcp");
  expect(await metadata.json()).toMatchObject({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
  });
  expect((await mcp("", "tools/list")).status).toBe(401);

  const created = await send("/api/v1/access-tokens", {
    method: "POST",
    headers: { ...session, "idempotency-key": randomUUID() },
    body: JSON.stringify({
      name: "Agent",
      scopes: ["mcp:write"],
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    }),
  });
  expect(created.status).toBe(201);
  const { token, scopes } = await created.json();
  expect(token).toMatch(/^machdoch-cloud_/);
  expect(scopes).toEqual(["mcp:read", "mcp:write"]);
  const apps = await (
    await send("/api/v1/connected-apps", { headers: session })
  ).json();
  expect(apps.items).toMatchObject([
    { kind: "personal_access_token", name: "Agent" },
  ]);

  const listed = await mcp(token, "tools/list");
  expect(listed.status).toBe(200);
  const tools: {
    name: string;
    annotations?: object;
    outputSchema?: object;
  }[] = listed.body.result.tools;
  expect(tools.map((tool) => tool.name)).toEqual(
    expect.arrayContaining([
      "search_issues",
      "search_operations",
      "run_read_operation",
      "run_write_operation",
      "run_script",
    ]),
  );
  for (const tool of tools) {
    expect(tool.annotations, tool.name).toBeDefined();
    expect(tool.outputSchema, tool.name).toBeDefined();
  }
  expect((await createLabel(token, "Agent")).status).toBe(201);
  const called = await mcp(token, "tools/call", {
    name: "run_read_operation",
    arguments: { operation: "list_labels", input: { teamId } },
  });
  expect(called.body.result.isError).toBeFalsy();
  expect(called.body.result.structuredContent.result.items).toMatchObject([
    { title: "Agent" },
  ]);
});

it("limits delegated access to the member's current role and ends it on deactivation", async () => {
  const memberId = await addMember("member");
  const token = await accessToken(memberId);
  expect((await createLabel(token, "Member")).status).toBe(201);

  await runtime.administration.updateMember(owner, randomUUID(), memberId, {
    revision: 1,
    role: "viewer",
    active: true,
  });
  expect(
    (await send(`/api/v1/labels?teamId=${teamId}`, { headers: bearer(token) }))
      .status,
  ).toBe(200);
  expect((await createLabel(token, "Viewer")).status).toBe(403);

  await runtime.administration.updateMember(owner, randomUUID(), memberId, {
    revision: 2,
    role: "viewer",
    active: false,
  });
  expect(await runtime.identity.oauth.connectedApps(memberId)).toEqual([]);
  expect(
    (await send(`/api/v1/labels?teamId=${teamId}`, { headers: bearer(token) }))
      .status,
  ).toBe(401);
});

it("binds consent to an organization the person may connect", async () => {
  const redirectUri = "http://127.0.0.1/callback";
  const registered = await runtime.identity.handle(
    new Request(`${origin}/oauth/register`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Agent",
        redirect_uris: [redirectUri],
        application_type: "native",
        token_endpoint_auth_method: "none",
      }),
    }),
    { ip: "198.51.100.7" },
  );
  const { client_id: clientId } = (await registered!.json()) as {
    client_id: string;
  };
  const authorize = await runtime.identity.handle(
    new Request(
      `${origin}/oauth/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        state: "state",
        code_challenge: createHash("sha256")
          .update(randomBytes(32).toString("base64url"))
          .digest("base64url"),
        code_challenge_method: "S256",
        resource: `${origin}/mcp`,
        scope: "mcp:read mcp:write",
      })}`,
    ),
    { ip: "198.51.100.7" },
  );
  const location = new URL(authorize!.headers.get("location")!);
  expect(location.pathname).toBe("/oauth/consent");
  const requestId = location.searchParams.get("request")!;
  const consent = await send(`/api/v1/authorization-requests/${requestId}`, {
    headers: session,
  });
  expect(await consent.json()).toMatchObject({
    status: "ready",
    clientName: "Agent",
    trust: { kind: "desktop" },
    scopes: ["mcp:read", "mcp:write"],
  });
  const decide = (tenantId: string) =>
    send(`/api/v1/authorization-requests/${requestId}/decide`, {
      method: "POST",
      headers: { ...session, "idempotency-key": randomUUID() },
      body: JSON.stringify({
        decision: "allow",
        scopes: ["mcp:read"],
        tenantId,
      }),
    });
  expect((await decide(randomUUID())).status).toBe(403);
  const allowed = await decide(owner.organizationId);
  expect(allowed.status).toBe(200);
  const target = new URL((await allowed.json()).location);
  expect(`${target.origin}${target.pathname}`).toBe(redirectUri);
  expect(target.searchParams.get("code")).toBeTruthy();
});
