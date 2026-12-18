import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("creates, edits, toggles, runs and deletes an automation", async () => {
  const { send, teamId } = context;
  const created = await send("automations", {
    method: "POST",
    body: {
      name: "Triage",
      teamId,
      trigger: { kind: "manual" },
      actions: [{ kind: "comment", body: "Checked" }],
    },
  });
  expect(created.status).toBe(201);
  const { webhookUrl, ...automation } = await created.json();
  expect(webhookUrl).toBeNull();
  expect(automation).toMatchObject({ name: "Triage", enabled: true });
  expect(created.headers.get("location")).toBe(
    `/api/v1/automations/${automation.id}`,
  );

  const read = await send(`automations/${automation.id}`);
  expect(read.headers.get("etag")).toBe(`"r${automation.revision}"`);
  expect(
    (await (await send(`automations?teamId=${teamId}`)).json()).items,
  ).toEqual([automation]);

  const renamed = await send(`automations/${automation.id}`, {
    method: "PATCH",
    body: {
      name: "Triage v2",
      change: { reason: "Clearer", expectedEffect: "" },
    },
    headers: { "if-match": `"r${automation.revision}"` },
  });
  expect(await renamed.json()).toMatchObject({
    name: "Triage v2",
    actions: [{ kind: "comment", body: "Checked" }],
    revision: automation.revision + 1,
  });
  const stale = await send(`automations/${automation.id}/disable`, {
    method: "POST",
    headers: { "if-match": `"r${automation.revision}"` },
  });
  expect(stale.status).toBe(412);
  const disabled = await send(`automations/${automation.id}/disable`, {
    method: "POST",
  });
  expect(await disabled.json()).toMatchObject({ enabled: false });
  const enabled = await send(`automations/${automation.id}/enable`, {
    method: "POST",
  });
  expect(await enabled.json()).toMatchObject({ enabled: true });

  const issue = await (
    await send("issues", { method: "POST", body: { teamId, title: "Check" } })
  ).json();
  expect(
    (await (await send(`manual-automations?issueId=${issue.id}`)).json()).items,
  ).toMatchObject([{ id: automation.id }]);
  const run = await send(`automations/${automation.id}/run`, {
    method: "POST",
    body: { issueId: issue.id },
  });
  const { runIds } = await run.json();
  expect(runIds).toHaveLength(1);
  expect(
    (await (await send(`automation-runs?automationId=${automation.id}`)).json())
      .items,
  ).toMatchObject([{ id: runIds[0], issueId: issue.id }]);

  const rotate = await send(`automations/${automation.id}/rotate-webhook`, {
    method: "POST",
  });
  expect(rotate.status).toBe(409);
  const removed = await send(`automations/${automation.id}`, {
    method: "DELETE",
  });
  expect(removed.status).toBe(204);
  expect((await send(`automations/${automation.id}`)).status).toBe(404);
});
