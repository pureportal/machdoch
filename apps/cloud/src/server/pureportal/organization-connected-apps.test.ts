import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { CloudActor } from "../../lib/cloud-contract";
import { handleCloudApi } from "../cloud/api";
import { createCloudRuntime, type CloudRuntime } from "../cloud/runtime";
import {
  createTestCloudDatabase,
  createTestOwner,
  createTestSession,
} from "../cloud/test-database";

const origin = "https://cloud.example.test";
const client = { ip: "198.51.100.7" };
let database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
let runtime: CloudRuntime;
let owner: CloudActor;
let ownerCookie: string;

function auth(method: string, path: string, cookie: string) {
  return runtime.identity.handle(
    new Request(`${origin}${path}`, {
      method,
      headers: { Origin: origin, Cookie: cookie },
    }),
    client,
  );
}

async function addMember(role: string): Promise<string> {
  const userId = randomUUID();
  await database.engine.query(
    "INSERT INTO users (id,email,display_name) VALUES ($1,$2,'Robin')",
    [userId, `${role}@example.test`],
  );
  await database.engine.query(
    "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,$3)",
    [owner.organizationId, userId, role],
  );
  return userId;
}

async function connectAgent(userId: string): Promise<string> {
  const redirectUri = "http://127.0.0.1/callback";
  const registered = await runtime.identity.handle(
    new Request(`${origin}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Review agent",
        redirect_uris: [redirectUri],
        application_type: "native",
        token_endpoint_auth_method: "none",
      }),
    }),
    client,
  );
  const { client_id: clientId } = (await registered!.json()) as {
    client_id: string;
  };
  const verifier = randomBytes(32).toString("base64url");
  const authorize = await runtime.identity.handle(
    new Request(
      `${origin}/oauth/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        state: "state",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
        resource: `${origin}/mcp`,
        scope: "mcp:read",
      })}`,
    ),
    client,
  );
  const redirect = await runtime.identity.oauth.decideConsent({
    requestId: new URL(authorize!.headers.get("location")!).searchParams.get(
      "request",
    )!,
    userId,
    decision: "allow",
    tenantId: owner.organizationId,
  });
  const token = await runtime.identity.handle(
    new Request(`${origin}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: new URL(redirect).searchParams.get("code")!,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id: clientId,
      }),
    }),
    client,
  );
  return ((await token!.json()) as { access_token: string }).access_token;
}

async function callTool(token: string) {
  const protocol = "2026-07-28";
  const response = await handleCloudApi(
    new Request(`${origin}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": protocol,
        "mcp-method": "tools/call",
        "mcp-name": "search_operations",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "search_operations",
          arguments: { query: "labels" },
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
  expect(response.status).toBe(200);
  await response.text();
}

beforeAll(async () => {
  database = await createTestCloudDatabase();
  runtime = createCloudRuntime(database, origin);
  owner = await createTestOwner(database);
  await database.engine.query(
    "INSERT INTO auth_totp (user_id,secret_encrypted,key_version,confirmed_at) VALUES ($1,'enrolled',1,now())",
    [owner.userId],
  );
  ownerCookie = (await createTestSession(database, owner.userId)).cookie;
}, 120_000);

afterAll(async () => {
  await database?.close();
});

it("lets organization admins list and revoke every app bound to the organization", async () => {
  const memberId = await addMember("member");
  const memberCookie = (await createTestSession(database, memberId)).cookie;
  const agentToken = await connectAgent(memberId);
  await callTool(agentToken);
  const { record: tokenRecord } =
    await runtime.identity.oauth.createPersonalAccessToken({
      userId: memberId,
      tenantId: owner.organizationId,
      name: "Nightly sync",
      scopes: ["mcp:read", "mcp:write"],
      expiresAt: new Date(Date.now() + 86_400_000),
    });
  await runtime.identity.oauth.createPersonalAccessToken({
    userId: memberId,
    name: "Personal script",
    scopes: ["mcp:read"],
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  const path = `/auth/organizations/${owner.organizationId}/connected-apps`;

  expect((await auth("GET", path, memberCookie))!.status).toBe(403);

  const listed = await auth("GET", path, ownerCookie);
  expect(listed!.status).toBe(200);
  const { apps } = (await listed!.json()) as {
    apps: {
      kind: string;
      id: string;
      name: string;
      scopes: string[];
      createdAt: string;
      lastUsedAt: string | null;
      toolCalls: number;
      member: { userId: string; email: string };
    }[];
  };
  const member = { userId: memberId, email: "member@example.test" };
  expect(apps).toHaveLength(2);
  expect(apps).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "oauth",
        name: "Review agent",
        scopes: ["mcp:read"],
        lastUsedAt: expect.any(String),
        toolCalls: 1,
        member: expect.objectContaining(member),
      }),
      expect.objectContaining({
        kind: "personal_access_token",
        id: tokenRecord.id,
        name: "Nightly sync",
        scopes: ["mcp:read", "mcp:write"],
        createdAt: expect.any(String),
        lastUsedAt: null,
        toolCalls: 0,
        member: expect.objectContaining(member),
      }),
    ]),
  );

  const grant = apps.find((app) => app.kind === "oauth")!;
  expect(
    (await auth(
      "DELETE",
      `${path}/${memberId}/oauth/${grant.id}`,
      memberCookie,
    ))!.status,
  ).toBe(403);
  const revoked = await Promise.all(
    apps.map((app) =>
      auth("DELETE", `${path}/${memberId}/${app.kind}/${app.id}`, ownerCookie),
    ),
  );
  expect(revoked.map((response) => response!.status)).toEqual([204, 204]);
  expect(await runtime.identity.oauth.verifyToken(agentToken)).toBeNull();
  expect(
    ((await (await auth("GET", path, ownerCookie))!.json()) as { apps: [] })
      .apps,
  ).toEqual([]);
});
