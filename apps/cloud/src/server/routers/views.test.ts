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

it("saves, pins, updates and deletes views", async () => {
  const { send, teamId } = context;
  const missingTeam = await send("views", {
    method: "POST",
    body: { title: "Team board", scope: "team", filters: {} },
  });
  expect(missingTeam.status).toBe(422);

  const created = await send("views", {
    method: "POST",
    body: {
      title: "Team board",
      scope: "team",
      teamId,
      filters: { view: "board", priority: "urgent" },
    },
  });
  expect(created.status).toBe(201);
  const view = await created.json();
  expect(view).toMatchObject({
    title: "Team board",
    description: "",
    icon: "bookmark",
    scope: "team",
    teamId,
    filters: { view: "board", priority: "urgent" },
    owned: true,
    uri: `machdoch-cloud://view/${view.id}`,
    webUrl: `${testOrigin}/open/view/${view.id}`,
  });

  const updated = await send(`views/${view.id}`, {
    method: "PATCH",
    body: { title: "Urgent board", filters: { priority: "urgent" } },
  });
  expect(await updated.json()).toMatchObject({
    title: "Urgent board",
    scope: "team",
    teamId,
    filters: { priority: "urgent" },
  });

  const pinned = await send(`teams/${teamId}/pinned-views`, {
    method: "PUT",
    body: { viewIds: [view.id] },
  });
  expect(await pinned.json()).toEqual({ viewIds: [view.id] });
  expect(
    (await (await send(`teams/${teamId}/pinned-views`)).json()).items.map(
      (entry: { id: string }) => entry.id,
    ),
  ).toEqual([view.id]);
  expect((await (await send("views?scope=personal")).json()).items).toEqual([]);

  const deleted = await send(`views/${view.id}`, { method: "DELETE" });
  expect(deleted.status).toBe(204);
  expect((await send(`views/${view.id}`)).status).toBe(404);
});

it("adds and removes favorites", async () => {
  const { send, teamId } = context;
  const issue = await (
    await send("issues", {
      method: "POST",
      body: { teamId, title: "Star me" },
    })
  ).json();
  const added = await send("favorites", {
    method: "POST",
    body: { kind: "issue", id: issue.id },
  });
  expect(added.status).toBe(201);
  expect(await added.json()).toMatchObject({
    kind: "issue",
    id: issue.id,
    label: `${issue.identifier} Star me`,
  });
  expect(
    (await (await send("favorites")).json()).items.map(
      (entry: { id: string }) => entry.id,
    ),
  ).toEqual([issue.id]);
  const removed = await send(`favorites/${issue.id}`, { method: "DELETE" });
  expect(removed.status).toBe(204);
  expect((await (await send("favorites")).json()).items).toEqual([]);
});
