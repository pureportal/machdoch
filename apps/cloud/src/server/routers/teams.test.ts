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

const scale = [
  { label: "1", points: 1 },
  { label: "2", points: 2 },
];

it("creates, reads and updates teams with ETags", async () => {
  const { send, actor } = context;
  const created = await send("teams", {
    method: "POST",
    body: {
      title: "Platform",
      key: "PLAT",
      estimateScale: scale,
    },
  });
  expect(created.status).toBe(201);
  const team = await created.json();
  expect(team).toMatchObject({
    title: "Platform",
    key: "PLAT",
    visibility: "organization",
    parentId: null,
    uri: `machdoch-cloud://team/${team.id}`,
    webUrl: `${testOrigin}/open/team/${team.id}`,
  });
  expect(created.headers.get("location")).toBe(`/api/v1/teams/${team.id}`);

  const listed = await (await send("teams?limit=100")).json();
  expect(listed.items.map((entry: { key: string }) => entry.key)).toEqual([
    "PLAT",
    "TM",
  ]);

  const updated = await send(`teams/${team.id}`, {
    method: "PATCH",
    body: { title: "Platform team", visibility: "private" },
    headers: { "if-match": created.headers.get("etag")! },
  });
  expect(updated.status).toBe(200);
  expect(await updated.json()).toMatchObject({
    title: "Platform team",
    visibility: "private",
  });
  const stale = await send(`teams/${team.id}`, {
    method: "PATCH",
    body: { title: "Late" },
    headers: { "if-match": created.headers.get("etag")! },
  });
  expect(stale.status).toBe(412);

  expect(await (await send(`teams/${team.id}/members`)).json()).toEqual({
    items: [{ userId: actor.userId }],
    nextCursor: null,
  });

  const rescaled = await send(`teams/${team.id}/estimate-scale`, {
    method: "PUT",
    body: { estimateScale: [...scale, { label: "?", points: null }] },
  });
  expect(rescaled.status).toBe(200);
  expect((await rescaled.json()).estimateScale).toHaveLength(3);
});

it("previews and saves a team workflow", async () => {
  const { send, teamId } = context;
  const current = await send(`teams/${teamId}/workflow`);
  const workflow = await current.json();
  const statuses = workflow.statuses.map(
    ({ revision: _, ...status }: { revision: number; name: string }) => status,
  );
  statuses[0] = { ...statuses[0], name: "Inbox" };
  const definition = { defaultStatusId: workflow.defaultStatusId, statuses };
  const preview = await send(`teams/${teamId}/workflow-preview`, {
    method: "POST",
    body: definition,
    headers: { "if-match": current.headers.get("etag")! },
  });
  expect(preview.status).toBe(200);
  const { digest } = await preview.json();
  const saved = await send(`teams/${teamId}/workflow`, {
    method: "PATCH",
    body: { ...definition, impactDigest: digest },
    headers: { "if-match": current.headers.get("etag")! },
  });
  expect(saved.status).toBe(200);
  const next = await saved.json();
  expect(next.revision).toBe(workflow.revision + 1);
  expect(next.statuses[0].name).toBe("Inbox");
});

it("adds, lists and removes team resources", async () => {
  const { send, teamId } = context;
  const added = await send(`teams/${teamId}/resources`, {
    method: "POST",
    body: { title: "Runbook", url: "https://example.test/runbook" },
  });
  expect(added.status).toBe(201);
  const resource = await added.json();
  expect(resource).toMatchObject({
    title: "Runbook",
    url: "https://example.test/runbook",
  });
  expect(
    (await (await send(`teams/${teamId}/resources`)).json()).items,
  ).toHaveLength(1);
  const removed = await send(`teams/${teamId}/resources/${resource.id}`, {
    method: "DELETE",
  });
  expect(removed.status).toBe(204);
  expect(
    (await (await send(`teams/${teamId}/resources`)).json()).items,
  ).toEqual([]);
});
