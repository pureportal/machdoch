import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  defaultEstimateScale,
  issueInputSchema,
} from "../../lib/cloud-contract";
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
let headers: Record<string, string>;
let teamId: string;
let issueId: string;

function send(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const method = init.method ?? "GET";
  return handleCloudApi(
    new Request(`${origin}/api/v1/${path}`, {
      method,
      headers: {
        ...headers,
        ...(method === "POST" ? { "idempotency-key": randomUUID() } : {}),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
    "127.0.0.1",
    runtime,
  );
}

beforeAll(async () => {
  database = await createTestCloudDatabase();
  runtime = createCloudRuntime(database, origin);
  const organizationId = randomUUID(),
    userId = randomUUID();
  await database.engine.query(
    "INSERT INTO cloud_organizations (id,name) VALUES ($1,'Organization')",
    [organizationId],
  );
  await database.engine.query(
    "INSERT INTO cloud_users (id,email,name,password_hash) VALUES ($1,$2,'Owner',$3)",
    [userId, `${userId}@example.test`, await hashOwnerPasswordAsync(password)],
  );
  await database.engine.query(
    "INSERT INTO cloud_memberships (organization_id,user_id,role) VALUES ($1,$2,'owner')",
    [organizationId, userId],
  );
  const actor = { organizationId, userId };
  teamId = (
    await runtime.planning.createTeam(actor, randomUUID(), {
      name: "Team",
      key: "TM",
      visibility: "organization",
      estimateScale: defaultEstimateScale,
    })
  ).id;
  issueId = (
    await runtime.planning.createIssue(
      actor,
      randomUUID(),
      issueInputSchema.parse({ teamId, title: "Issue" }),
    )
  ).id;
  const session = await runtime.identity.login(
    `${userId}@example.test`,
    password,
  );
  await verifyTestSession(database, session.sessionToken);
  headers = {
    cookie: `${cloudSessionCookie}=${session.sessionToken}; ${cloudCsrfCookie}=${session.csrfToken}`,
    origin,
    "content-type": "application/json",
    [cloudCsrfHeader]: session.csrfToken,
  };
}, 120_000);

afterAll(async () => {
  await database?.close();
});

it("serves labels through the kit contract with ETags and pagination", async () => {
  const created = await send("labels", {
    method: "POST",
    body: { teamId, title: "Bug", color: "red" },
  });
  expect(created.status).toBe(201);
  const bug = await created.json();
  expect(bug).toMatchObject({
    title: "Bug",
    teamId,
    color: "red",
    archived: false,
    uri: `machdoch-cloud://label/${bug.id}`,
    webUrl: `${origin}/open/label/${bug.id}`,
  });
  expect(created.headers.get("location")).toBe(`/api/v1/labels/${bug.id}`);
  await send("labels", {
    method: "POST",
    body: { teamId, title: "UX", color: "purple" },
  });

  const first = await send(`labels?teamId=${teamId}&limit=1`);
  const page = await first.json();
  expect(page.items).toHaveLength(1);
  const rest = await (
    await send(`labels?teamId=${teamId}&limit=1&cursor=${page.nextCursor}`)
  ).json();
  expect(rest).toMatchObject({ items: [{ title: "UX" }], nextCursor: null });

  const duplicate = await send("labels", {
    method: "POST",
    body: { teamId, title: "bug", color: "blue" },
  });
  expect(duplicate.status).toBe(409);

  const renamed = await send(`labels/${bug.id}`, {
    method: "PATCH",
    body: { title: "Defect" },
    headers: { "if-match": created.headers.get("etag")! },
  });
  expect(renamed.status).toBe(200);
  expect((await renamed.json()).title).toBe("Defect");
  const stale = await send(`labels/${bug.id}`, {
    method: "PATCH",
    body: { color: "green" },
    headers: { "if-match": created.headers.get("etag")! },
  });
  expect(stale.status).toBe(412);

  const current = await send(`issues/${issueId}/labels`);
  expect(await current.json()).toEqual({ issueId, labels: [] });
  const assigned = await send(`issues/${issueId}/labels`, {
    method: "PUT",
    body: { labelIds: [bug.id] },
    headers: { "if-match": current.headers.get("etag")! },
  });
  expect(assigned.status).toBe(200);
  expect(
    (await assigned.json()).labels.map((label: { id: string }) => label.id),
  ).toEqual([bug.id]);
  const conflicting = await send(`issues/${issueId}/labels`, {
    method: "PUT",
    body: { labelIds: [] },
    headers: { "if-match": current.headers.get("etag")! },
  });
  expect(conflicting.status).toBe(412);
  expect((await conflicting.json()).code).toBe("precondition_failed");
});

it("rejects requests without a session", async () => {
  const response = await handleCloudApi(
    new Request(`${origin}/api/v1/labels?teamId=${teamId}`),
    "127.0.0.1",
    runtime,
  );
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toContain(
    "resource_metadata=",
  );
});
