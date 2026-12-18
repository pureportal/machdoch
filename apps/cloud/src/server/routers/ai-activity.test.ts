import { afterAll, beforeAll, expect, it } from "vitest";
import { SettingsCipher } from "../settings-crypto";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext({
    credentialsCipher: new SettingsCipher(Buffer.alloc(32, 9)),
  });
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("lists AI activity and manages the Mimorii connection", async () => {
  const { send } = context;
  expect(
    await (await send("ai-activity-entries?problems=true&limit=10")).json(),
  ).toEqual({ items: [], nextCursor: null, mimorii: null });

  const saved = await send("mimorii-settings", {
    method: "PUT",
    body: {
      url: "https://mimorii.example.test/",
      token: "mim_log_abcdefghijklmnop",
      enabled: true,
    },
  });
  expect(saved.status).toBe(200);
  const { settings } = await saved.json();
  expect(settings).toMatchObject({
    url: "https://mimorii.example.test",
    tokenPrefix: "mim_log_abcdefgh",
    enabled: true,
    revision: 1,
  });
  expect(
    (await (await send("ai-activity-entries")).json()).mimorii,
  ).toMatchObject({ url: "https://mimorii.example.test", enabled: true });

  const stale = await send("mimorii-settings", {
    method: "DELETE",
    body: {},
    headers: { "if-match": '"r0"' },
  });
  expect(stale.status).toBe(412);
  const removed = await send("mimorii-settings", {
    method: "DELETE",
    body: {},
    headers: { "if-match": '"r1"' },
  });
  expect(removed.status).toBe(204);
  expect((await (await send("mimorii-settings")).json()).settings).toBeNull();
});
