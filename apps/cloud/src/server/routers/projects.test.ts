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

it("creates, lists and updates projects", async () => {
  const { send, teamId } = context;
  const created = await send("projects", {
    method: "POST",
    body: { teamId, title: "Launch", targetOn: "2027-03-01" },
  });
  expect(created.status).toBe(201);
  const project = await created.json();
  expect(project).toMatchObject({
    title: "Launch",
    description: "",
    status: "planned",
    targetOn: "2027-03-01",
    revision: 1,
    uri: `machdoch-cloud://project/${project.id}`,
    webUrl: `${testOrigin}/open/project/${project.id}`,
  });
  expect(created.headers.get("location")).toBe(
    `/api/v1/projects/${project.id}`,
  );

  const updated = await send(`projects/${project.id}`, {
    method: "PATCH",
    body: { title: "Launch v2", status: "active" },
    headers: { "if-match": '"r1"' },
  });
  expect(await updated.json()).toMatchObject({
    title: "Launch v2",
    status: "active",
    targetOn: "2027-03-01",
    revision: 2,
  });
  const stale = await send(`projects/${project.id}`, {
    method: "PATCH",
    body: { title: "Late" },
    headers: { "if-match": '"r1"' },
  });
  expect(stale.status).toBe(412);

  const listed = await (await send(`projects?teamId=${teamId}`)).json();
  expect(listed.items.map((entry: { id: string }) => entry.id)).toContain(
    project.id,
  );
  expect(
    (await (await send("projects?status=completed")).json()).items,
  ).toEqual([]);
});

it("manages milestones and project updates", async () => {
  const { send, teamId } = context;
  const project = await (
    await send("projects", { method: "POST", body: { teamId, title: "Beta" } })
  ).json();
  const milestone = await (
    await send(`projects/${project.id}/milestones`, {
      method: "POST",
      body: { title: "Private beta", targetOn: "2027-01-15" },
    })
  ).json();
  expect(milestone).toMatchObject({
    projectId: project.id,
    title: "Private beta",
    completed: false,
  });
  const completed = await send(`milestones/${milestone.id}`, {
    method: "PATCH",
    body: { completed: true },
  });
  expect(await completed.json()).toMatchObject({
    title: "Private beta",
    targetOn: "2027-01-15",
    completed: true,
    revision: 2,
  });
  expect(
    (await (await send(`projects/${project.id}/milestones`)).json()).items,
  ).toHaveLength(1);
  expect(
    (await send(`milestones/${milestone.id}`, { method: "DELETE" })).status,
  ).toBe(204);
  expect((await send(`milestones/${milestone.id}`)).status).toBe(404);

  const posted = await send(`projects/${project.id}/updates`, {
    method: "POST",
    body: { health: "at_risk", summary: "Slipping", body: "Two blockers." },
  });
  expect(posted.status).toBe(201);
  const update = await posted.json();
  expect(update).toMatchObject({
    projectId: project.id,
    health: "at_risk",
    title: "Slipping",
    draft: false,
  });
  expect(
    (await (await send(`project-updates?projectId=${project.id}`)).json())
      .items,
  ).toMatchObject([{ id: update.id }]);
  expect(
    (await (await send("project-updates")).json()).items.map(
      (entry: { id: string }) => entry.id,
    ),
  ).toContain(update.id);
  expect(
    (await (await send(`projects/${project.id}/update-drafts`)).json()).items,
  ).toEqual([]);
  expect(
    (await send(`project-updates/${update.id}`, { method: "DELETE" })).status,
  ).toBe(404);
});

it("manages project statuses", async () => {
  const { send } = context;
  const statuses = (await (await send("project-statuses")).json()).items;
  const planned = statuses.find(
    (status: { category: string }) => status.category === "planned",
  );
  const created = await send("project-statuses", {
    method: "POST",
    body: { name: "Scoping", category: "planned" },
  });
  expect(created.status).toBe(201);
  const scoping = await created.json();
  expect(scoping).toMatchObject({ name: "Scoping", category: "planned" });
  const renamed = await send(`project-statuses/${scoping.id}`, {
    method: "PATCH",
    body: { name: "Discovery" },
  });
  expect(await renamed.json()).toMatchObject({
    id: scoping.id,
    name: "Discovery",
    position: scoping.position,
  });
  const removed = await send(`project-statuses/${scoping.id}`, {
    method: "DELETE",
    body: { replacementId: planned.id },
  });
  expect(removed.status).toBe(204);
  expect(
    (await (await send("project-statuses")).json()).items.map(
      (status: { id: string }) => status.id,
    ),
  ).not.toContain(scoping.id);
});
