import { randomUUID } from "node:crypto";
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

async function createIssue(body: Record<string, unknown>) {
  const response = await context.send("issues", {
    method: "POST",
    body: { teamId: context.teamId, ...body },
  });
  expect(response.status).toBe(201);
  return response.json();
}

it("creates, reads, updates and searches issues", async () => {
  const { send } = context;
  const created = await send("issues", {
    method: "POST",
    body: { teamId: context.teamId, title: "Ship search", priority: "high" },
  });
  expect(created.status).toBe(201);
  const issue = await created.json();
  expect(issue).toMatchObject({
    title: "Ship search",
    identifier: "TM-1",
    priority: "high",
    revision: 1,
    uri: `machdoch-cloud://issue/${issue.id}`,
    webUrl: `${testOrigin}/open/issue/${issue.id}`,
  });
  expect(created.headers.get("location")).toBe(`/api/v1/issues/${issue.id}`);
  expect((await (await send("issues/TM-1")).json()).id).toBe(issue.id);

  const updated = await send(`issues/${issue.id}`, {
    method: "PATCH",
    body: { title: "Ship issue search", statusCategory: "active" },
    headers: { "if-match": created.headers.get("etag")! },
  });
  expect(updated.status).toBe(200);
  expect(await updated.json()).toMatchObject({
    title: "Ship issue search",
    state: "active",
    revision: 2,
  });
  const stale = await send(`issues/${issue.id}`, {
    method: "PATCH",
    body: { title: "Late" },
    headers: { "if-match": created.headers.get("etag")! },
  });
  expect(stale.status).toBe(412);

  const history = await (await send(`issues/${issue.id}/history`)).json();
  expect(
    history.items.map((entry: { revision: number }) => entry.revision),
  ).toEqual([2, 1]);
  expect(history.items[0].snapshot.title).toBe("Ship issue search");

  await createIssue({ title: "Write docs", priority: "low" });
  await createIssue({ title: "Fix login", priority: "urgent" });
  const first = await (await send("issues?limit=2&sort=-created")).json();
  expect(first.items.map((entry: { title: string }) => entry.title)).toEqual([
    "Ship issue search",
    "Write docs",
  ]);
  const rest = await (
    await send(`issues?limit=2&sort=-created&cursor=${first.nextCursor}`)
  ).json();
  expect(rest).toMatchObject({
    items: [{ title: "Fix login" }],
    nextCursor: null,
  });
  expect(
    (await (await send("issues?query=docs")).json()).items.map(
      (entry: { title: string }) => entry.title,
    ),
  ).toEqual(["Write docs"]);
  expect(
    (await (await send("issues?filter=priority:urgent")).json()).items.map(
      (entry: { title: string }) => entry.title,
    ),
  ).toEqual(["Fix login"]);
  expect(
    (await (await send("issues?scope=active")).json()).items.map(
      (entry: { title: string }) => entry.title,
    ),
  ).toEqual(["Ship issue search"]);

  const batch = await send("issues/batch", {
    method: "POST",
    body: {
      issueIds: rest.items.map((entry: { id: string }) => entry.id),
      changes: { priority: "normal" },
    },
  });
  expect(batch.status).toBe(200);
  expect((await batch.json()).updated).toHaveLength(1);
  const textBatch = await send("issues/batch", {
    method: "POST",
    body: { issueIds: [issue.id], changes: { title: "Bulk" } },
  });
  expect(textBatch.status).toBe(422);
});

it("creates sub-issues and links and unlinks issues", async () => {
  const { send } = context;
  const parent = await createIssue({ title: "Parent" });
  const child = await createIssue({ title: "Child", parentId: parent.id });
  const blocker = await createIssue({ title: "Blocker" });
  const linked = await send(`issues/${parent.id}/relations`, {
    method: "POST",
    body: { kind: "blocked_by", targetId: blocker.id },
  });
  expect(linked.status).toBe(201);
  const relation = await linked.json();
  expect(relation).toMatchObject({
    kind: "blocked_by",
    issue: { id: blocker.id, title: "Blocker" },
  });
  const relations = await (await send(`issues/${parent.id}/relations`)).json();
  expect(relations.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "blocked_by",
        issue: expect.objectContaining({ id: blocker.id }),
      }),
      expect.objectContaining({
        kind: "child",
        issue: expect.objectContaining({ id: child.id }),
      }),
    ]),
  );
  expect(relations.items).toHaveLength(2);
  const removed = await send(`issues/${parent.id}/relations/${relation.id}`, {
    method: "DELETE",
  });
  expect(removed.status).toBe(204);
  expect(
    (await (await send(`issues/${parent.id}/relations`)).json()).items,
  ).toHaveLength(1);
});

it("triages issues and manages subscriptions", async () => {
  const { send, teamId } = context;
  const current = await send(`teams/${teamId}/workflow`);
  const workflow = await current.json();
  const definition = {
    defaultStatusId: workflow.defaultStatusId,
    statuses: [
      {
        id: randomUUID(),
        name: "Triage",
        category: "triage",
        archived: false,
      },
      ...workflow.statuses.map(
        ({ revision: _, ...status }: { revision: number }) => status,
      ),
    ],
  };
  const etag = { "if-match": current.headers.get("etag")! };
  const { digest } = await (
    await send(`teams/${teamId}/workflow-preview`, {
      method: "POST",
      body: definition,
      headers: etag,
    })
  ).json();
  const saved = await send(`teams/${teamId}/workflow`, {
    method: "PATCH",
    body: { ...definition, impactDigest: digest },
    headers: etag,
  });
  const triage = (await saved.json()).statuses.find(
    (status: { category: string }) => status.category === "triage",
  );
  const incoming = await createIssue({
    title: "Incoming",
    status: { id: triage.id, revision: triage.revision },
  });
  const duplicate = await createIssue({
    title: "Incoming again",
    status: { id: triage.id, revision: triage.revision },
  });
  const counts = await (await send("triage-counts")).json();
  expect(counts.teams).toEqual([{ teamId, count: 2 }]);
  expect(
    (await (await send(`triage-issues?teamId=${teamId}`)).json()).items,
  ).toHaveLength(2);

  const accepted = await send(`issues/${incoming.id}/accept`, {
    method: "POST",
    body: {},
    headers: { "if-match": `"r${incoming.revision}"` },
  });
  expect(accepted.status).toBe(200);
  expect((await accepted.json()).state).not.toBe("triage");
  const marked = await send(`issues/${duplicate.id}/mark-duplicate`, {
    method: "POST",
    body: { duplicateOfId: incoming.id },
  });
  expect(marked.status).toBe(200);
  expect((await marked.json()).state).toBe("canceled");
  expect((await (await send("triage-counts")).json()).teams).toEqual([]);

  const subscription = await send(`issues/${incoming.id}/subscription`, {
    method: "PUT",
    body: { subscribed: false },
  });
  expect(await subscription.json()).toMatchObject({ subscribed: false });
  expect(
    await (await send(`issues/${incoming.id}/subscription`)).json(),
  ).toMatchObject({ subscribed: false });
});
