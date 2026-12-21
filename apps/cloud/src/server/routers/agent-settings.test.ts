import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("limits Agent repositories", async () => {
  const { send } = context;
  expect(await (await send("agent-repositories")).json()).toEqual({
    repositoryIds: [],
  });
  const unknown = await send("agent-repositories", {
    method: "PUT",
    body: { repositoryIds: [randomUUID()] },
  });
  expect(unknown.status).toBe(422);
  const cleared = await send("agent-repositories", {
    method: "PUT",
    body: { repositoryIds: [] },
  });
  expect(await cleared.json()).toEqual({ repositoryIds: [] });
});
