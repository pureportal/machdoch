import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("creates, changes and deletes SLA policies", async () => {
  const { send, teamId } = context;
  const missing = await send("sla-policies", {
    method: "POST",
    body: { teamId, hours: 4 },
  });
  expect(missing.status).toBe(422);

  const created = await send("sla-policies", {
    method: "POST",
    body: { teamId, priority: "urgent", hours: 4 },
  });
  expect(created.status).toBe(201);
  const policy = await created.json();
  expect(policy).toMatchObject({
    teamId,
    priority: "urgent",
    labelId: null,
    hours: 4,
  });
  expect(created.headers.get("location")).toBe(
    `/api/v1/sla-policies/${policy.id}`,
  );

  const changed = await send(`sla-policies/${policy.id}`, {
    method: "PATCH",
    body: { hours: 8 },
  });
  expect(await changed.json()).toMatchObject({ id: policy.id, hours: 8 });
  expect(
    (await (await send(`sla-policies?teamId=${teamId}`)).json()).items,
  ).toMatchObject([{ id: policy.id, hours: 8 }]);

  expect(
    (await send(`sla-policies/${policy.id}`, { method: "DELETE" })).status,
  ).toBe(204);
  expect((await (await send("sla-policies")).json()).items).toEqual([]);
});
