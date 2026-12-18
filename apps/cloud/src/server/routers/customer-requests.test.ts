import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowDefinitionSchema } from "../../lib/cloud-workflow-contract";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

async function addTriageStatus() {
  const { runtime, actor, teamId } = context;
  const workflow = await runtime.workflows.get(actor, teamId);
  const definition = workflowDefinitionSchema.parse({
    revision: workflow.revision,
    defaultStatusId: workflow.defaultStatusId,
    statuses: [
      { id: randomUUID(), name: "Triage", category: "triage", archived: false },
      ...workflow.statuses.map(({ revision: _, ...status }) => status),
    ],
  });
  await runtime.workflows.update(actor, randomUUID(), teamId, {
    definition,
    impactDigest: (await runtime.workflows.preview(actor, teamId, definition))
      .digest,
  });
}

it("manages customers and request intake", async () => {
  const { send, teamId } = context;
  await addTriageStatus();
  const created = await send("customers", {
    method: "POST",
    body: { name: "Acme", domain: "Acme.test" },
  });
  expect(created.status).toBe(201);
  const customer = await created.json();
  expect(customer).toMatchObject({
    name: "Acme",
    domain: "acme.test",
    requestCount: 0,
  });
  expect(created.headers.get("location")).toBe(
    `/api/v1/customers/${customer.id}`,
  );
  expect(await (await send(`customers/${customer.id}`)).json()).toEqual(
    customer,
  );

  const intake = await send("intake-settings", {
    method: "PUT",
    body: { teamId },
  });
  expect((await intake.json()).teamId).toBe(teamId);
  const channel = await send("request-channels/webhook", {
    method: "PATCH",
    body: { enabled: true },
  });
  expect((await channel.json()).channels).toContainEqual(
    expect.objectContaining({ channel: "webhook", enabled: true }),
  );

  const issue = await (
    await send("issues", { method: "POST", body: { teamId, title: "Ask" } })
  ).json();
  expect(
    (await (await send(`customer-requests?issueId=${issue.id}`)).json()).items,
  ).toEqual([]);

  expect(
    (await send(`customers/${customer.id}`, { method: "DELETE" })).status,
  ).toBe(204);
  expect((await send(`customers/${customer.id}`)).status).toBe(404);
});
