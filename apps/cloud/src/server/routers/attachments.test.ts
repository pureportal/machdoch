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

it("lists, serves and deletes issue attachments", async () => {
  const { send, runtime, actor } = context;
  const issue = await (
    await send("issues", {
      method: "POST",
      body: { teamId: context.teamId, title: "Broken button" },
    })
  ).json();
  const stored = await runtime.attachments.upload(
    actor,
    issue.id,
    { name: "notes.txt", mime: "text/plain" },
    new Blob(["overlap"]).stream(),
  );

  const listed = await (
    await send(`issues/${issue.id}/attachments?limit=1`)
  ).json();
  expect(listed).toMatchObject({
    items: [{ id: stored.id, name: "notes.txt", kind: "document" }],
    nextCursor: null,
  });

  const file = await send(`attachments/${stored.id}`);
  expect(file.status).toBe(200);
  expect(await file.text()).toBe("overlap");

  const link = await send(`issues/${issue.id}/attachment-links`, {
    method: "POST",
    body: {},
  });
  expect(link.status).toBe(200);
  expect((await link.json()).url).toMatch(
    new RegExp(`^${testOrigin}/api/v1/attachment-uploads/[A-Za-z0-9_-]{43}$`),
  );

  expect(
    (await send(`attachments/${stored.id}`, { method: "DELETE" })).status,
  ).toBe(204);
  expect(
    await (await send(`issues/${issue.id}/attachments`)).json(),
  ).toMatchObject({ items: [] });
});
