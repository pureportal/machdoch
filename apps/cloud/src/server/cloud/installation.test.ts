import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  completeTestSetup,
  createTestCloudDatabase,
  createTestOwner,
  createTestSession,
} from "./test-database";
import { initializeInstallation } from "./installation-storage";
import { cloudCredentialsCipher } from "./credential-storage";
import {
  createCloudRuntime,
  closeCloudRuntime,
  setCloudRuntimeForTests,
  type CloudRuntime,
} from "./runtime";
import { cloudSessionCookie } from "./identity";
import {
  authenticateRequest,
  requireManager,
  requireMutation,
  isRemoteSessionActive,
} from "../request-auth";
import { runtimeConfig } from "../config";
import type { FleetRuntime } from "../runtime";

let runtime: CloudRuntime;
const origin = "https://cloud.example.test";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

beforeEach(async () => {
  vi.stubEnv("MACHDOCH_CLOUD_ORIGIN", origin);
  vi.stubEnv("AUTH_SECRET", "machdoch-cloud-test-secret-with-32-bytes");
  vi.stubEnv("PASSWORD_BREACH_CHECK", "off");
  const database = await createTestCloudDatabase();
  const installation = await initializeInstallation(database);
  runtime = createCloudRuntime(database, origin, {
    credentialsCipher: cloudCredentialsCipher(installation.credentials_key),
  });
  setCloudRuntimeForTests(runtime);
});
afterEach(async () => {
  await closeCloudRuntime();
  vi.unstubAllEnvs();
});

function post(path: string, body: Record<string, unknown>) {
  return runtime.identity.handle(
    new Request(`${origin}${path}`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/146.0",
      },
      body: JSON.stringify(body),
    }),
    { ip: "198.51.100.7" },
  );
}

function call(method: string, path: string, cookie: string, body?: unknown) {
  return runtime.identity.handle(
    new Request(`${origin}${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: cookie,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { ip: "198.51.100.7" },
  );
}

async function addMember(
  organizationId: string,
  role: string,
): Promise<string> {
  const memberId = randomUUID();
  await runtime.database.transaction((sql) =>
    sql.query(
      `WITH member AS (INSERT INTO users (id,email,display_name) VALUES ($1,$2,'Member') RETURNING id)
       INSERT INTO organization_members (organization_id,user_id,role) SELECT $3,id,$4 FROM member`,
      [memberId, `${role}@example.test`, organizationId, role],
    ),
  );
  return memberId;
}

async function signInMember(
  organizationId: string,
  role: string,
): Promise<string> {
  const memberId = await addMember(organizationId, role);
  return (await createTestSession(runtime.database, memberId)).cookie;
}

async function connectAgent(
  userId: string,
  organizationId: string,
): Promise<string> {
  const redirectUri = "http://127.0.0.1/callback";
  const registered = await post("/oauth/register", {
    client_name: "Agent",
    redirect_uris: [redirectUri],
    application_type: "native",
    token_endpoint_auth_method: "none",
  });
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
        scope: "mcp:write",
      })}`,
    ),
    { ip: "198.51.100.7" },
  );
  const requestId = new URL(
    authorize!.headers.get("location")!,
  ).searchParams.get("request")!;
  const redirect = await runtime.identity.oauth.decideConsent({
    requestId,
    userId,
    decision: "allow",
    tenantId: organizationId,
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
    { ip: "198.51.100.7" },
  );
  return ((await token!.json()) as { access_token: string }).access_token;
}

function setup(token: string, email: string) {
  return post("/auth/setup", {
    token,
    email,
    displayName: "Owner",
    password: "glacier rivers whisper softly",
  });
}

function sessionCookie(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${cloudSessionCookie}=`));
  if (!cookie) throw new Error("Missing session cookie.");
  return cookie.split(";")[0]!;
}

describe("Cloud installation and remote authentication", () => {
  it("creates the owner and installation organization once from the setup token", async () => {
    const token = (await runtime.identity.issueSetupToken())!;
    const created = (await setup(token, "owner@example.test"))!;
    expect(created.status).toBe(200);
    expect((await setup(token, "second@example.test"))!.status).toBe(400);
    expect(await runtime.identity.issueSetupToken()).toBeNull();
    const stored = await initializeInstallation(runtime.database);
    expect(stored.origin).toBe(origin);
    expect(stored.organization_id).not.toBeNull();
    const session = await runtime.identity.session(
      new Request(origin, { headers: { Cookie: sessionCookie(created) } }),
      { ip: null },
    );
    expect(session).toMatchObject({
      actor: { organizationId: stored.organization_id },
      role: "owner",
      mfaRequired: true,
    });
  });

  it("keeps the owner in setup until the sign-in settings are saved", async () => {
    expect(await runtime.identity.setupPending(null)).toBe(false);
    const token = (await runtime.identity.issueSetupToken())!;
    expect(await runtime.identity.setupPending(null)).toBe(true);
    const cookie = sessionCookie((await setup(token, "owner@example.test"))!);
    expect(await runtime.identity.setupPending(null)).toBe(false);
    const session = await runtime.identity.session(
      new Request(origin, { headers: { Cookie: cookie } }),
      { ip: null },
    );
    expect(await runtime.identity.setupPending(session)).toBe(true);
    const config = await (await call("GET", "/auth/config", cookie))!.json();
    expect(config).toMatchObject({ setup: "settings", registration: "closed" });
    const saved = (await call("PUT", "/auth/settings", cookie, {
      operator: "household",
    }))!;
    expect(saved.status).toBe(200);
    expect(await runtime.identity.setupPending(session)).toBe(false);
    expect(
      await (await call("GET", "/auth/config", cookie))!.json(),
    ).toMatchObject({ setup: null });
  });

  it("asks only installation admins who uses a server set up earlier", async () => {
    const { organizationId } = await createTestOwner(
      runtime.database,
      "installer@example.test",
    );
    await completeTestSetup(runtime.database);
    await runtime.database.pool.query("UPDATE auth_settings SET operator=NULL");
    const otherOrganizationId = randomUUID();
    await runtime.database.pool.query(
      "INSERT INTO organizations (id,name,slug) VALUES ($1,'Other','other')",
      [otherOrganizationId],
    );
    const signedIn = async (cookie: string) =>
      runtime.identity.session(
        new Request(origin, { headers: { Cookie: cookie } }),
        { ip: null },
      );
    const admin = await signedIn(await signInMember(organizationId, "admin"));
    const otherOwner = await signedIn(
      await signInMember(otherOrganizationId, "owner"),
    );
    expect(await runtime.identity.setupPending(admin)).toBe(true);
    expect(otherOwner).toMatchObject({ role: "owner" });
    expect(await runtime.identity.setupPending(otherOwner)).toBe(false);
  });

  it("lets only installation owners and admins change sign-in settings", async () => {
    const { organizationId } = await createTestOwner(runtime.database);
    const member = await signInMember(organizationId, "member");
    expect((await call("GET", "/auth/settings", member))!.status).toBe(403);
    const admin = await signInMember(organizationId, "admin");
    const refused = (await call("PUT", "/auth/settings", admin, {
      registration: "open",
    }))!;
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: "operator_required" });
    const opened = (await call("PUT", "/auth/settings", admin, {
      registration: "open",
      registrationDomains: ["example.test"],
      pureportal: true,
      operator: {
        name: "Example Operator",
        address: "Example Street 1, 12345 Example",
        email: "operator@example.test",
        phone: null,
        details: null,
        terms: { url: "https://example.test/terms" },
        privacy: { url: "https://example.test/privacy" },
      },
    }))!;
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({
      registration: "open",
      registrationDomains: ["example.test"],
      capabilities: { passkey: true, password: true, email: true },
      mail: { source: "app", active: false },
      pureportal: true,
      pureportalMode: "instance",
    });
    expect(await (await call("GET", "/auth/config", ""))!.json()).toMatchObject(
      { registration: "open", methods: { email: false } },
    );
  });

  it("signs an owner in once through an operator recovery link", async () => {
    const setupToken = (await runtime.identity.issueSetupToken())!;
    expect((await setup(setupToken, "owner@example.test"))!.status).toBe(200);
    expect(
      await runtime.identity.issueRecoveryToken("nobody@example.test"),
    ).toBeNull();
    const token =
      (await runtime.identity.issueRecoveryToken("Owner@Example.test"))!;
    const recovered = (await post("/auth/setup/recover", { token }))!;
    expect(recovered.status).toBe(200);
    const session = await runtime.identity.session(
      new Request(origin, { headers: { Cookie: sessionCookie(recovered) } }),
      { ip: null },
    );
    expect(session).toMatchObject({ role: "owner" });
    expect((await post("/auth/setup/recover", { token }))!.status).toBe(400);
  });

  it("makes the first owner a member of an imported organization", async () => {
    const organizationId = randomUUID();
    await runtime.database.transaction(async (sql) => {
      await sql.query(
        "INSERT INTO organizations (id,name,slug) VALUES ($1,'Imported','imported')",
        [organizationId],
      );
      await sql.query(
        "UPDATE cloud_installation SET organization_id=$1 WHERE id=1",
        [organizationId],
      );
    });
    const token = (await runtime.identity.issueSetupToken())!;
    expect((await setup(token, "owner@example.test"))!.status).toBe(200);
    const members = await runtime.database.transaction(
      async (sql) =>
        (
          await sql.query<{ role: string }>(
            "SELECT role FROM organization_members WHERE organization_id=$1",
            [organizationId],
          )
        ).rows,
    );
    expect(members).toEqual([{ role: "owner" }]);
    expect(
      (
        await runtime.database.transaction((sql) =>
          sql.query("SELECT 1 FROM organizations"),
        )
      ).rows,
    ).toHaveLength(1);
  });

  it("revokes a removed member's app access to the organization", async () => {
    const owner = await createTestOwner(runtime.database);
    await runtime.database.transaction((sql) =>
      sql.query(
        "INSERT INTO auth_totp (user_id,secret_encrypted,key_version,confirmed_at) VALUES ($1,'enrolled',1,now())",
        [owner.userId],
      ),
    );
    const { cookie } = await createTestSession(runtime.database, owner.userId);
    const memberId = await addMember(owner.organizationId, "member");
    const accessToken = await connectAgent(memberId, owner.organizationId);
    expect(await runtime.identity.oauth.verifyToken(accessToken)).toMatchObject(
      { userId: memberId, tenantId: owner.organizationId },
    );
    const removed = await call(
      "DELETE",
      `/auth/organizations/${owner.organizationId}/members/${memberId}`,
      cookie,
    );
    expect(removed!.status).toBe(204);
    expect(await runtime.identity.oauth.verifyToken(accessToken)).toBeNull();
  });

  it("shares Cloud sessions with remote controls and follows membership changes", async () => {
    const actor = await createTestOwner(runtime.database);
    const { cookie, sessionHash } = await createTestSession(
      runtime.database,
      actor.userId,
    );
    const remote = { config: runtimeConfig(origin) } as FleetRuntime;
    const request = new Request(`${origin}/api/instances`, {
      method: "POST",
      headers: { Origin: origin, Cookie: cookie },
    });
    expect((await requireMutation(remote, request)).userId).toBe(actor.userId);
    await expect(
      requireMutation(
        remote,
        new Request(request, {
          headers: { Origin: "https://elsewhere.example", Cookie: cookie },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await isRemoteSessionActive(sessionHash)).toBe(true);

    const single = await createTestSession(runtime.database, actor.userId, {
      mfa: false,
    });
    await expect(
      authenticateRequest(
        remote,
        new Request(`${origin}/api/instances`, {
          headers: { Cookie: single.cookie },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });

    await runtime.database.transaction(async (sql) => {
      await sql.query(
        "UPDATE organization_members SET role='member' WHERE organization_id=$1 AND user_id=$2",
        [actor.organizationId, actor.userId],
      );
    });
    await expect(
      authenticateRequest(
        remote,
        new Request(`${origin}/api/instances`, { headers: { Cookie: cookie } }),
      ),
    ).resolves.toMatchObject({ userId: actor.userId, manager: false });
    await expect(requireManager(remote, request)).rejects.toMatchObject({
      status: 403,
    });

    await runtime.database.transaction(async (sql) => {
      await sql.query(
        "UPDATE organization_members SET active=false WHERE organization_id=$1 AND user_id=$2",
        [actor.organizationId, actor.userId],
      );
    });
    expect(await isRemoteSessionActive(sessionHash)).toBe(false);
    await expect(
      authenticateRequest(
        remote,
        new Request(`${origin}/api/instances`, { headers: { Cookie: cookie } }),
      ),
    ).resolves.toBeNull();
  });
});
