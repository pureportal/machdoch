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

it("changes notification preferences and the schedule", async () => {
  const { send } = context;
  const initial = await (await send("notification-settings")).json();
  expect(initial.preferences).toContainEqual({
    kind: "mentioned",
    channel: "in_app",
    enabled: true,
  });
  const changed = await send("notification-settings", {
    method: "PATCH",
    body: {
      preferences: [{ kind: "mentioned", channel: "in_app", enabled: false }],
      schedule: {
        snoozedUntil: null,
        quietHours: { start: 1320, end: 420 },
        timeZone: "Europe/Berlin",
      },
    },
  });
  const settings = await changed.json();
  expect(settings.preferences).toContainEqual({
    kind: "mentioned",
    channel: "in_app",
    enabled: false,
  });
  expect(settings.schedule).toEqual({
    snoozedUntil: null,
    quietHours: { start: 1320, end: 420 },
    timeZone: "Europe/Berlin",
  });
  const invalid = await send("notification-settings", {
    method: "PATCH",
    body: { chatWebhookUrl: "https://example.test/hook" },
  });
  expect(invalid.status).toBe(422);
  expect(
    (await send(`push-devices/${randomUUID()}`, { method: "DELETE" })).status,
  ).toBe(404);
});
