import { afterAll, beforeAll, expect, it } from "vitest";
import {
  createApiTestContext,
  testOrigin,
  type ApiTestContext,
} from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("creates, lists and updates initiatives", async () => {
  const { send, teamId, actor } = context;
  const project = await (
    await send("projects", {
      method: "POST",
      body: { teamId, title: "Onboarding" },
    })
  ).json();
  const created = await send("initiatives", {
    method: "POST",
    body: { title: "Growth", projectIds: [project.id] },
  });
  expect(created.status).toBe(201);
  const initiative = await created.json();
  expect(initiative).toMatchObject({
    title: "Growth",
    description: "",
    status: "planned",
    ownerId: null,
    projectIds: [project.id],
    issues: 0,
    health: null,
    revision: 1,
    uri: `machdoch-cloud://initiative/${initiative.id}`,
    webUrl: `${testOrigin}/open/initiative/${initiative.id}`,
  });
  expect(created.headers.get("location")).toBe(
    `/api/v1/initiatives/${initiative.id}`,
  );

  const updated = await send(`initiatives/${initiative.id}`, {
    method: "PATCH",
    body: { status: "active", ownerId: actor.userId },
    headers: { "if-match": '"r1"' },
  });
  expect(await updated.json()).toMatchObject({
    title: "Growth",
    status: "active",
    ownerId: actor.userId,
    projectIds: [project.id],
    revision: 2,
  });
  const stale = await send(`initiatives/${initiative.id}`, {
    method: "PATCH",
    body: { title: "Late" },
    headers: { "if-match": '"r1"' },
  });
  expect(stale.status).toBe(412);

  const fetched = await send(`initiatives/${initiative.id}`);
  expect(fetched.headers.get("etag")).toBe('"r2"');
  expect(
    (await (await send("initiatives?status=active")).json()).items.map(
      (entry: { id: string }) => entry.id,
    ),
  ).toEqual([initiative.id]);
  expect(
    (await (await send("initiatives?status=completed")).json()).items,
  ).toEqual([]);
});
