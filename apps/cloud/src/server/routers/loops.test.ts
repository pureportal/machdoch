import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

async function json(response: Promise<Response>) {
  return (await response).json();
}

it("configures an automation's loop, memory, lessons and kill switch", async () => {
  const { send, teamId } = context;
  const automation = await json(
    send("automations", {
      method: "POST",
      body: {
        name: "Triage",
        teamId,
        trigger: { kind: "manual" },
        actions: [{ kind: "comment", body: "Checked" }],
      },
    }),
  );
  expect((await json(send("loops"))).items).toMatchObject([
    { id: automation.id, kind: "automation", killed: false },
  ]);
  const read = await send(`loops/${automation.id}`);
  const loop = await read.json();
  expect(read.headers.get("etag")).toBe(`"r${loop.revision}"`);

  const configured = await json(
    send(`loops/${automation.id}/config`, {
      method: "PUT",
      body: {
        config: { ...loop.config, description: "Triage new issues" },
        change: { reason: "Clearer purpose", expectedEffect: "" },
      },
      headers: { "if-match": `"r${loop.revision}"` },
    }),
  );
  expect(configured).toMatchObject({
    config: { description: "Triage new issues" },
    revision: loop.revision + 1,
  });

  expect(
    await json(
      send(`loops/${automation.id}/memory`, {
        method: "POST",
        body: { key: "last-label", value: "bug" },
      }),
    ),
  ).toMatchObject({ memory: [{ key: "last-label", value: "bug" }] });
  expect(
    (
      await send(`loops/${automation.id}/memory/last-label`, {
        method: "DELETE",
      })
    ).status,
  ).toBe(204);

  const taught = await json(
    send(`loops/${automation.id}/lessons`, {
      method: "POST",
      body: { version: null, title: "Logs", content: "Read logs first." },
    }),
  );
  const [lesson] = taught.lessons;
  expect(lesson).toMatchObject({ title: "Logs", retired: false });
  expect(
    await json(
      send(`loops/${automation.id}/lessons/${lesson.id}`, {
        method: "PATCH",
        body: { version: lesson.version, retired: true },
      }),
    ),
  ).toMatchObject({ lessons: [{ id: lesson.id, retired: true }] });
  expect(
    await json(
      send(`loops/${automation.id}/lessons/${lesson.id}`, {
        method: "PATCH",
        body: { version: lesson.version, retired: false },
      }),
    ),
  ).toMatchObject({ lessons: [{ id: lesson.id, retired: false }] });

  expect(
    await json(send(`loops/${automation.id}/kill`, { method: "POST" })),
  ).toMatchObject({ killed: true });
  expect(
    await json(send(`loops/${automation.id}/revive`, { method: "POST" })),
  ).toMatchObject({ killed: false });
});

it("reads a run's transcript", async () => {
  const { send, teamId } = context;
  const automation = await json(
    send("automations", {
      method: "POST",
      body: {
        name: "Comment",
        teamId,
        trigger: { kind: "manual" },
        actions: [{ kind: "comment", body: "Checked" }],
      },
    }),
  );
  const issue = await json(
    send("issues", { method: "POST", body: { teamId, title: "Check" } }),
  );
  const { runIds } = await json(
    send(`automations/${automation.id}/run`, {
      method: "POST",
      body: { issueId: issue.id },
    }),
  );
  expect(await json(send(`loop-runs/${runIds[0]}`))).toMatchObject({
    id: runIds[0],
    automationId: automation.id,
    awaitingApproval: false,
    transcript: [],
  });
});

it("changes automation settings and event sources", async () => {
  const { send } = context;
  const response = await send("loop-settings");
  const settings = await response.json();
  expect(response.headers.get("etag")).toBe(`"r${settings.revision}"`);
  const updated = await json(
    send("loop-settings", {
      method: "PUT",
      body: {
        enabled: settings.enabled,
        codeAccess: settings.codeAccess,
        repositoryIds: settings.repositoryIds,
        defaultPlacement: settings.defaultPlacement,
        defaultTargetId: settings.defaultTargetId,
        runBudgetCapCents: settings.runBudgetCapCents,
        monthBudgetCapCents: settings.monthBudgetCapCents,
        retentionDays: 30,
      },
      headers: { "if-match": `"r${settings.revision}"` },
    }),
  );
  expect(updated).toMatchObject({
    retentionDays: 30,
    revision: settings.revision + 1,
  });

  const sources = (await json(send("loop-sources"))).items;
  expect(sources.map((entry: { source: string }) => entry.source)).toContain(
    "webhook",
  );
  expect(
    await json(
      send("loop-sources/webhook", {
        method: "PATCH",
        body: { enabled: true },
      }),
    ),
  ).toMatchObject({ source: "webhook", enabled: true });
  const secret = await json(
    send("loop-sources/sentry/rotate-secret", { method: "POST" }),
  );
  expect(secret.url).toContain("/api/v1/loops/sources/");
  expect(
    (await json(send("loop-sources"))).items.find(
      (entry: { source: string }) => entry.source === "sentry",
    ),
  ).toMatchObject({
    configured: true,
    rotatedAt: expect.stringMatching(/Z$/u),
  });
});

it("creates and reads documents", async () => {
  const { send, teamId } = context;
  const created = await send("documents", {
    method: "POST",
    body: { teamId, title: "Changelog" },
  });
  expect(created.status).toBe(201);
  const document = await created.json();
  expect(created.headers.get("location")).toBe(
    `/api/v1/documents/${document.id}`,
  );
  expect((await json(send(`documents?teamId=${teamId}`))).items).toEqual([
    document,
  ]);
  expect(await json(send(`documents/${document.id}`))).toEqual({
    ...document,
    sections: [],
  });
});
