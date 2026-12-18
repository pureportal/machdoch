import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { defaultPulseInstructions } from "../../lib/cloud-pulse-contract";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("changes Pulse instructions and lists draft jobs", async () => {
  const { send } = context;
  expect(await (await send("pulse-instructions")).json()).toEqual({
    instructions: defaultPulseInstructions,
    custom: false,
  });
  const changed = await send("pulse-instructions", {
    method: "PUT",
    body: { instructions: "# Pulse\n\nOne line per project." },
  });
  expect(await changed.json()).toEqual({
    instructions: "# Pulse\n\nOne line per project.",
    custom: true,
  });
  const restored = await send("pulse-instructions", {
    method: "PUT",
    body: { instructions: "" },
  });
  expect((await restored.json()).custom).toBe(false);

  expect(await (await send("pulse-jobs")).json()).toEqual({
    items: [],
    nextCursor: null,
  });
  expect((await send(`pulse-jobs/${randomUUID()}`)).status).toBe(404);
  expect((await (await send("ai-models")).json()).items).toEqual([]);
});
