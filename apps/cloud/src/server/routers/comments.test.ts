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

it("comments on issues, pages, edits and deletes comments", async () => {
  const { send } = context;
  const issue = await (
    await send("issues", {
      method: "POST",
      body: { teamId: context.teamId, title: "Discuss" },
    })
  ).json();
  const created = await send(`issues/${issue.id}/comments`, {
    method: "POST",
    body: { body: "  First thought  " },
  });
  expect(created.status).toBe(201);
  const first = await created.json();
  expect(first).toMatchObject({
    issueId: issue.id,
    body: "First thought",
    revision: 1,
    deleted: false,
    agentError: null,
    title: expect.stringMatching(/^Comment by /),
    uri: `machdoch-cloud://comment/${first.id}`,
    webUrl: `${testOrigin}/open/comment/${first.id}`,
  });
  expect(created.headers.get("location")).toBe(`/api/v1/comments/${first.id}`);

  const relayed = await (
    await send(`issues/${issue.id}/comments`, {
      method: "POST",
      body: { body: "@agent summarize this issue" },
    })
  ).json();
  expect(relayed.agentError).toEqual(expect.any(String));

  const newest = await (
    await send(`issues/${issue.id}/comments?limit=1`)
  ).json();
  expect(newest.items.map((entry: { id: string }) => entry.id)).toEqual([
    relayed.id,
  ]);
  const rest = await (
    await send(
      `issues/${issue.id}/comments?limit=1&cursor=${newest.nextCursor}`,
    )
  ).json();
  expect(rest).toMatchObject({ items: [{ id: first.id }], nextCursor: null });

  const read = await send(`comments/${first.id}`);
  expect(read.headers.get("etag")).toBe('"r1"');
  const edited = await send(`comments/${first.id}`, {
    method: "PATCH",
    body: { body: "Second thought" },
    headers: { "if-match": '"r1"' },
  });
  expect(edited.status).toBe(200);
  expect(await edited.json()).toMatchObject({
    body: "Second thought",
    revision: 2,
  });
  const stale = await send(`comments/${first.id}`, {
    method: "PATCH",
    body: { body: "Late thought" },
    headers: { "if-match": '"r1"' },
  });
  expect(stale.status).toBe(412);

  const removed = await send(`comments/${first.id}`, { method: "DELETE" });
  expect(removed.status).toBe(204);
  expect(await (await send(`comments/${first.id}`)).json()).toMatchObject({
    body: "",
    deleted: true,
  });
  const afterDelete = await send(`comments/${first.id}`, {
    method: "PATCH",
    body: { body: "Back again" },
  });
  expect(afterDelete.status).toBe(409);
  expect(
    (await send("comments/00000000-0000-4000-8000-000000000000")).status,
  ).toBe(404);
});
