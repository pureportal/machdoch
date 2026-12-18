import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  defaultEstimateScale,
  issueInputSchema,
  type CloudActor,
  type CloudRole,
} from "../../lib/cloud-contract";
import { defaultOrganizationBrand } from "../../lib/organization-brand";
import { SettingsCipher } from "../settings-crypto";
import { handleCloudApi } from "./api";
import { readSignInBrand } from "./branding";
import { createCloudRuntime, type CloudRuntime } from "./runtime";
import { createTestCloudDatabase, createTestSession } from "./test-database";

let database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
let runtime: CloudRuntime;
let owner: CloudActor;
let admin: CloudActor;
let member: CloudActor;
let viewer: CloudActor;
let outsider: CloudActor;
const origin = "https://cloud.example.test";

async function addMember(
  organizationId: string,
  role: CloudRole,
): Promise<CloudActor> {
  const userId = randomUUID();
  await database.engine.query(
    "INSERT INTO users (id,email,display_name) VALUES ($1,$2,$3)",
    [userId, `${userId}@example.test`, role],
  );
  await database.engine.query(
    "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,$3)",
    [organizationId, userId, role],
  );
  return { organizationId, userId };
}

beforeAll(async () => {
  database = await createTestCloudDatabase();
  runtime = createCloudRuntime(database, origin, {
    credentialsCipher: new SettingsCipher(Buffer.alloc(32, 17)),
  });
}, 120_000);
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.engine.exec("TRUNCATE organizations,users CASCADE");
  const organizationId = randomUUID();
  const otherOrganizationId = randomUUID();
  await database.engine.query(
    "INSERT INTO organizations (id,name,slug) VALUES ($1,'Organization',gen_random_uuid()::text),($2,'Other',gen_random_uuid()::text)",
    [organizationId, otherOrganizationId],
  );
  owner = await addMember(organizationId, "owner");
  admin = await addMember(organizationId, "admin");
  member = await addMember(organizationId, "member");
  viewer = await addMember(organizationId, "viewer");
  outsider = await addMember(otherOrganizationId, "owner");
});

describe("cloud administration", () => {
  it("shows sign-in branding only for the installation organization after it is enabled", async () => {
    await database.engine.query(
      "INSERT INTO cloud_installation (id,organization_id,credentials_key) VALUES (1,$1,'test')",
      [owner.organizationId],
    );
    expect(await readSignInBrand(runtime.database)).toBeNull();
    const brand = { ...defaultOrganizationBrand, signIn: true };
    await runtime.administration.updateOrganization(owner, randomUUID(), {
      revision: 1,
      name: "Northstar",
      brand,
      logoDark: null,
      logoLight: null,
    });
    expect(await readSignInBrand(runtime.database)).toEqual({
      name: "Northstar",
      brand,
      logoDark: null,
      logoLight: null,
    });
    await runtime.administration.updateOrganization(outsider, randomUUID(), {
      revision: 1,
      name: "Other",
      brand,
      logoDark: null,
      logoLight: null,
    });
    expect((await readSignInBrand(runtime.database))?.name).toBe("Northstar");
  });

  it("stores separate dark and light mode logos", async () => {
    const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString("base64")}`;
    const lightPng = `${png.slice(0, -4)}AAAO`;
    const brand = { ...defaultOrganizationBrand, mark: "image" as const };
    await runtime.administration.updateOrganization(owner, randomUUID(), {
      revision: 1,
      name: "Northstar",
      brand,
      logoDark: png,
      logoLight: lightPng,
    });
    expect(
      (await runtime.planning.workspace(owner)).organization,
    ).toMatchObject({ brand, logoDark: png, logoLight: lightPng, revision: 2 });
    expect(
      (await runtime.administration.get(owner)).organization,
    ).toMatchObject({ logoDark: png, logoLight: lightPng });
  });

  it("authorizes organization settings and rejects stale edits and cross-tenant member changes", async () => {
    const brand = {
      ...defaultOrganizationBrand,
      color: "#a79bff",
      mark: "initials" as const,
      initials: "UP",
    };
    const input = {
      revision: 1,
      name: "Updated",
      brand,
      logoDark: null,
      logoLight: null,
    };
    const key = randomUUID();
    await runtime.administration.updateOrganization(owner, key, input);
    await runtime.administration.updateOrganization(owner, key, input);
    await expect(
      runtime.administration.updateOrganization(admin, randomUUID(), input),
    ).rejects.toMatchObject({ code: "revision_conflict" });
    await expect(runtime.administration.get(member)).rejects.toMatchObject({
      status: 403,
    });
    await expect(runtime.administration.get(viewer)).rejects.toMatchObject({
      status: 403,
    });
    expect(
      (await runtime.planning.workspace(owner)).organization,
    ).toMatchObject({
      name: "Updated",
      brand,
      logoDark: null,
      logoLight: null,
      revision: 2,
    });

    expect((await runtime.planning.workspace(outsider)).organization.name).toBe(
      "Other",
    );
    await expect(
      runtime.administration.updateMember(
        outsider,
        randomUUID(),
        member.userId,
        { revision: 1, role: "owner", active: true },
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("keeps at least one owner and prevents administrators from elevating access", async () => {
    await expect(
      runtime.administration.updateMember(owner, randomUUID(), owner.userId, {
        revision: 1,
        role: "owner",
        active: false,
      }),
    ).rejects.toMatchObject({ code: "last_owner" });
    await expect(
      runtime.administration.updateMember(admin, randomUUID(), member.userId, {
        revision: 1,
        role: "owner",
        active: true,
      }),
    ).rejects.toMatchObject({ code: "owner_required" });
    await expect(
      runtime.administration.updateMember(admin, randomUUID(), owner.userId, {
        revision: 1,
        role: "member",
        active: true,
      }),
    ).rejects.toMatchObject({ code: "owner_required" });
    await runtime.administration.updateMember(
      owner,
      randomUUID(),
      member.userId,
      { revision: 1, role: "owner", active: true },
    );
    const setStatus = (status: string) =>
      database.transaction((sql) =>
        sql.query("UPDATE users SET status=$2 WHERE id=$1", [
          member.userId,
          status,
        ]),
      );
    await setStatus("disabled");
    await expect(
      runtime.administration.updateMember(owner, randomUUID(), owner.userId, {
        revision: 1,
        role: "member",
        active: true,
      }),
    ).rejects.toMatchObject({ code: "last_owner" });
    await setStatus("active");
    await runtime.administration.updateMember(
      owner,
      randomUUID(),
      owner.userId,
      { revision: 1, role: "member", active: true },
    );
    await expect(runtime.administration.get(owner)).rejects.toMatchObject({
      status: 403,
    });
    expect(
      (await runtime.administration.get(member)).members.find(
        (person) => person.id === member.userId,
      )?.role,
    ).toBe("owner");
  });

  it("ends sessions of suspended members without losing issue or poker history", async () => {
    const { cookie } = await createTestSession(database, member.userId);
    const signedIn = () =>
      runtime.identity.session(new Request(origin, { headers: { cookie } }), {
        ip: null,
      });
    expect((await signedIn())?.actor).toEqual(member);
    const team = await runtime.planning.createTeam(owner, randomUUID(), {
      name: "Team",
      key: "TM",
      visibility: "organization",
      estimateScale: defaultEstimateScale,
    });
    const issue = await runtime.planning.createIssue(
      member,
      randomUUID(),
      issueInputSchema.parse({
        teamId: team.id,
        title: "Retain history",
        assigneeId: member.userId,
      }),
    );
    const round = await runtime.poker.create(member, randomUUID(), issue.id, 1);
    await runtime.poker.vote(member, randomUUID(), round.id, 1, "3");
    await runtime.administration.updateMember(
      owner,
      randomUUID(),
      member.userId,
      { revision: 1, role: "member", active: false },
    );
    expect(await signedIn()).toBeNull();
    await expect(
      runtime.planning.getIssue(member, issue.id),
    ).rejects.toMatchObject({ status: 403 });
    expect(await runtime.planning.history(owner, issue.id)).toHaveLength(1);
    expect((await runtime.poker.get(owner, round.id)).votes).toEqual([]);
    await expect(
      runtime.poker.act(viewer, randomUUID(), round.id, {
        kind: "takeover",
        revision: 1,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await runtime.poker.act(owner, randomUUID(), round.id, {
      kind: "takeover",
      revision: 1,
    });
    await runtime.poker.act(owner, randomUUID(), round.id, {
      kind: "close",
      revision: 2,
    });
    expect((await runtime.poker.get(owner, round.id)).status).toBe("closed");
    await runtime.administration.updateMember(
      owner,
      randomUUID(),
      member.userId,
      { revision: 2, role: "member", active: true },
    );
    expect(await signedIn()).toBeNull();
    const fresh = await createTestSession(database, member.userId);
    expect(
      (
        await runtime.identity.session(
          new Request(origin, { headers: { cookie: fresh.cookie } }),
          { ip: null },
        )
      )?.actor,
    ).toEqual(member);
  });

  it("applies team membership and visibility atomically and rejects stale or foreign members", async () => {
    const team = await runtime.planning.createTeam(owner, randomUUID(), {
      name: "Private",
      key: "PV",
      visibility: "private",
      estimateScale: defaultEstimateScale,
    });
    const issue = await runtime.planning.createIssue(
      owner,
      randomUUID(),
      issueInputSchema.parse({ teamId: team.id, title: "Private issue" }),
    );
    await expect(
      runtime.planning.getIssue(member, issue.id),
    ).rejects.toMatchObject({ status: 404 });
    const update = {
      revision: 1,
      name: "Private",
      visibility: "private" as const,
      memberIds: [member.userId],
    };
    const key = randomUUID();
    await runtime.administration.updateTeam(owner, key, team.id, update);
    await runtime.administration.updateTeam(owner, key, team.id, update);
    expect((await runtime.planning.getIssue(member, issue.id)).id).toBe(
      issue.id,
    );
    await expect(
      runtime.administration.updateTeam(owner, randomUUID(), team.id, update),
    ).rejects.toMatchObject({ code: "revision_conflict" });
    await expect(
      runtime.administration.updateTeam(owner, randomUUID(), team.id, {
        ...update,
        revision: 2,
        memberIds: [outsider.userId],
      }),
    ).rejects.toMatchObject({ code: "invalid_member" });
    expect(await runtime.administration.teamMembers(owner, team.id)).toEqual([
      member.userId,
    ]);
    await runtime.administration.updateTeam(owner, randomUUID(), team.id, {
      ...update,
      revision: 2,
      memberIds: [],
    });
    await expect(
      runtime.planning.getIssue(member, issue.id),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("enforces origin and session at the HTTP boundary", async () => {
    const { cookie } = await createTestSession(database, owner.userId);
    const send = (
      headers: Record<string, string>,
      path = `organizations/${owner.organizationId}`,
      method = "PATCH",
    ) =>
      handleCloudApi(
        new Request(`${origin}/api/v1/${path}`, {
          method,
          headers,
          ...(method === "GET"
            ? {}
            : { body: JSON.stringify({ title: "HTTP update" }) }),
        }),
        "127.0.0.1",
        runtime,
      );
    const headers = {
      cookie,
      origin,
      "content-type": "application/json",
      "idempotency-key": randomUUID(),
      "if-match": '"r1"',
    };
    expect((await send({}, "members", "GET")).status).toBe(401);
    expect(
      (await send({ ...headers, origin: "https://evil.example.test" })).status,
    ).toBe(403);
    const response = await send(headers);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      id: owner.organizationId,
      title: "HTTP update",
      revision: 2,
    });
    expect((await send(headers)).status).toBe(200);
    expect((await runtime.planning.workspace(owner)).organization.name).toBe(
      "HTTP update",
    );
  });

  it("requires a recent step-up for administration changes", async () => {
    const { cookie, sessionHash } = await createTestSession(
      database,
      owner.userId,
    );
    await database.transaction((sql) =>
      sql.query(
        "UPDATE auth_sessions SET auth_time=now()-interval '1 hour' WHERE id_hash=$1",
        [sessionHash],
      ),
    );
    const send = (method: string, path: string, body?: unknown) =>
      handleCloudApi(
        new Request(`${origin}/api/v1/${path}`, {
          method,
          headers: {
            cookie,
            origin,
            "content-type": "application/json",
            "idempotency-key": randomUUID(),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        "127.0.0.1",
        runtime,
      );
    expect((await send("GET", "members")).status).toBe(200);
    for (const [method, path, body] of [
      ["PATCH", `organizations/${owner.organizationId}`, { title: "Stale" }],
      ["PATCH", `members/${member.userId}`, { active: false }],
      [
        "POST",
        "roles",
        { title: "Stale", scope: "organization", permissions: [] },
      ],
      ["DELETE", "roles/viewer", undefined],
    ] as const) {
      const refused = await send(method, path, body);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({
        error: "step_up_required",
        methods: expect.any(Object),
      });
    }
    expect(
      (await runtime.planning.workspace(owner)).organization.name,
    ).not.toBe("Stale");
  });
});
