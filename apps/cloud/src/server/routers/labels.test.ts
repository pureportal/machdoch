import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { issueInputSchema } from "../../lib/cloud-contract";
import { handleCloudApi } from "../cloud/api";
import {
  createApiTestContext,
  testOrigin,
  type ApiTestContext,
} from "./test-api";

let context: ApiTestContext;
let issueId: string;

beforeAll(async () => {
  context = await createApiTestContext();
  issueId = (
    await context.runtime.planning.createIssue(
      context.actor,
      randomUUID(),
      issueInputSchema.parse({ teamId: context.teamId, title: "Issue" }),
    )
  ).id;
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("serves labels through the kit contract with ETags and pagination", async () => {
  const { send, teamId } = context;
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
    webUrl: `${testOrigin}/open/label/${bug.id}`,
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
    new Request(`${testOrigin}/api/v1/labels?teamId=${context.teamId}`),
    "127.0.0.1",
    context.runtime,
  );
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toContain(
    "resource_metadata=",
  );
});
