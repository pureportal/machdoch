import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { defaultEstimateScale } from "../../lib/cloud-contract";
import { hashOwnerPasswordAsync } from "../crypto";
import { handleCloudApi } from "../cloud/api";
import {
  cloudCsrfCookie,
  cloudCsrfHeader,
  cloudSessionCookie,
} from "../cloud/identity";
import { createCloudRuntime, type CloudRuntime } from "../cloud/runtime";
import {
  createTestCloudDatabase,
  verifyTestSession,
} from "../cloud/test-database";

const origin = "https://cloud.example.test";
const password = "cloud-verification-password-47";
let database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
let runtime: CloudRuntime;
let session: Record<string, string>;
let owner: { organizationId: string; userId: string };
let viewerId: string;
let teamId: string;

function send(path: string, init: RequestInit = {}) {
  return handleCloudApi(
    new Request(`${origin}${path}`, init),
    "127.0.0.1",
    runtime,
  );
}

async function mcp(token: string, method: string) {
  const response = await send("/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": method,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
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
  return { status: response.status, body: JSON.parse(data) };
}

async function addUser(role: string) {
  const userId = randomUUID();
  await database.engine.query(
    "INSERT INTO cloud_users (id,email,name,password_hash) VALUES ($1,$2,'Person',$3)",
    [userId, `${userId}@example.test`, await hashOwnerPasswordAsync(password)],
  );
  await database.engine.query(
    "INSERT INTO cloud_memberships (organization_id,user_id,role) VALUES ($1,$2,$3)",
    [owner.organizationId, userId, role],
  );
  return userId;
}

beforeAll(async () => {
  database = await createTestCloudDatabase();
  runtime = createCloudRuntime(database, origin);
  owner = { organizationId: randomUUID(), userId: randomUUID() };
  await database.engine.query(
    "INSERT INTO cloud_organizations (id,name) VALUES ($1,'Organization')",
    [owner.organizationId],
  );
  await database.engine.query(
    "INSERT INTO cloud_users (id,email,name,password_hash) VALUES ($1,$2,'Owner',$3)",
    [
      owner.userId,
      `${owner.userId}@example.test`,
      await hashOwnerPasswordAsync(password),
    ],
  );
  await database.engine.query(
    "INSERT INTO cloud_memberships (organization_id,user_id,role) VALUES ($1,$2,'owner')",
    [owner.organizationId, owner.userId],
  );
  viewerId = await addUser("viewer");
  teamId = (
    await runtime.planning.createTeam(owner, randomUUID(), {
      name: "Team",
      key: "TM",
      visibility: "organization",
      estimateScale: defaultEstimateScale,
    })
  ).id;
  const signedIn = await runtime.identity.login(
    `${owner.userId}@example.test`,
    password,
  );
  await verifyTestSession(database, signedIn.sessionToken);
  session = {
    cookie: `${cloudSessionCookie}=${signedIn.sessionToken}; ${cloudCsrfCookie}=${signedIn.csrfToken}`,
    origin,
    "content-type": "application/json",
    [cloudCsrfHeader]: signedIn.csrfToken,
  };
}, 120_000);

afterAll(async () => {
  await database?.close();
});

it("serves OAuth discovery and accepts access tokens on /mcp and /api/v1", async () => {
  const metadata = await send("/.well-known/oauth-protected-resource/mcp");
  expect(metadata.status).toBe(200);
  expect(await metadata.json()).toMatchObject({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
  });
  const anonymous = await mcp("", "tools/list");
  expect(anonymous.status).toBe(401);

  const created = await send("/api/v1/access-tokens", {
    method: "POST",
    headers: { ...session, "idempotency-key": randomUUID() },
    body: JSON.stringify({
      name: "Agent",
      scopes: ["mcp:read", "mcp:write"],
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    }),
  });
  expect(created.ok).toBe(true);
  const { token } = await created.json();
  expect(token).toMatch(/^machdoch-cloud_/);

  const apps = await (
    await send("/api/v1/connected-apps", { headers: session })
  ).json();
  expect(apps.items).toMatchObject([
    { kind: "personal_access_token", name: "Agent" },
  ]);

  const tools = await mcp(token, "tools/list");
  expect(tools.status).toBe(200);
  expect(tools.body.result.tools.length).toBeGreaterThan(0);

  const labels = await send(`/api/v1/labels?teamId=${teamId}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(labels.status).toBe(200);
  const created201 = await send("/api/v1/labels", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "idempotency-key": randomUUID(),
    },
    body: JSON.stringify({ teamId, title: "Agent", color: "blue" }),
  });
  expect(created201.status).toBe(201);
});

it("limits a viewer's token to reading and revokes it on deactivation", async () => {
  const { token } = await runtime.appAccess.server.createPersonalAccessToken({
    userId: viewerId,
    tenantId: owner.organizationId,
    name: "Viewer agent",
    scopes: ["mcp:read", "mcp:write"],
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  const bearer = { authorization: `Bearer ${token}` };
  expect(
    (await send(`/api/v1/labels?teamId=${teamId}`, { headers: bearer })).status,
  ).toBe(200);
  const write = await send("/api/v1/labels", {
    method: "POST",
    headers: {
      ...bearer,
      "content-type": "application/json",
      "idempotency-key": randomUUID(),
    },
    body: JSON.stringify({ teamId, title: "Viewer", color: "red" }),
  });
  expect(write.status).toBe(403);

  await runtime.administration.updateMember(owner, randomUUID(), viewerId, {
    revision: 1,
    role: "viewer",
    active: false,
  });
  expect(await runtime.appAccess.server.connectedApps(viewerId)).toEqual([]);
  expect(
    (await send(`/api/v1/labels?teamId=${teamId}`, { headers: bearer })).status,
  ).toBe(401);
});
