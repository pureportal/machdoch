import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

const recurrence = {
  kind: "calendar",
  start: "2026-01-05T08:00:00.000Z",
  timezone: "Europe/Berlin",
  gap: "shift_forward",
  rules: [{ frequency: "weekly", times: ["09:00"], weekdays: [{ day: 1 }] }],
};

it("creates, edits and archives a schedule", async () => {
  const { send, teamId, runtime, actor } = context;
  const created = await send("schedules", {
    method: "POST",
    body: {
      name: "Weekly review",
      teamId,
      action: { kind: "create-issue", issue: { teamId, title: "Review" } },
      recurrence,
      missed: "bounded_all",
      catchUpLimit: 2,
      lookbackHours: 24,
    },
  });
  expect(created.status).toBe(201);
  const schedule = await created.json();
  expect(schedule).toMatchObject({
    name: "Weekly review",
    enabled: false,
    missed: "bounded_all",
    recurrence: { kind: "calendar", gap: "shift_forward" },
  });
  expect(schedule.nextAt).toMatch(/^2\d{3}-/u);
  expect(
    (await runtime.schedules.get(actor, schedule.id)).recurrence,
  ).toMatchObject({ gap: "shift-forward" });
  expect(created.headers.get("location")).toBe(
    `/api/v1/schedules/${schedule.id}`,
  );

  const read = await send(`schedules/${schedule.id}`);
  expect(read.headers.get("etag")).toBe(`"r${schedule.revision}"`);
  expect(
    (await (await send(`schedules?teamId=${teamId}&limit=1`)).json()).items,
  ).toEqual([schedule]);
  expect(
    await (await send(`schedules/${schedule.id}/occurrences`)).json(),
  ).toEqual({ items: [], nextCursor: null });

  const renamed = await send(`schedules/${schedule.id}`, {
    method: "PATCH",
    body: { name: "Monday review" },
    headers: { "if-match": `"r${schedule.revision}"` },
  });
  expect(await renamed.json()).toMatchObject({
    name: "Monday review",
    recurrence: { gap: "shift_forward" },
    revision: schedule.revision + 1,
  });
  const stale = await send(`schedules/${schedule.id}/archive`, {
    method: "POST",
    headers: { "if-match": `"r${schedule.revision}"` },
  });
  expect(stale.status).toBe(412);
  const archived = await send(`schedules/${schedule.id}/archive`, {
    method: "POST",
  });
  expect(await archived.json()).toMatchObject({ archived: true });
  expect(
    (await (await send("schedules?archived=true")).json()).items,
  ).toHaveLength(1);
  const restored = await send(`schedules/${schedule.id}/restore`, {
    method: "POST",
  });
  expect(await restored.json()).toMatchObject({
    archived: false,
    enabled: false,
  });
});

it("previews recurrence dates", async () => {
  const preview = await context.send("recurrence-previews", {
    method: "POST",
    body: { recurrence, count: 2, after: "2026-01-01T00:00:00.000Z" },
  });
  expect(preview.status).toBe(200);
  const result = await preview.json();
  expect(result.occurrences).toHaveLength(2);
  expect(result.occurrences[0]).toMatchObject({
    at: "2026-01-05T08:00:00.000Z",
    offset: "+01:00",
  });
});
