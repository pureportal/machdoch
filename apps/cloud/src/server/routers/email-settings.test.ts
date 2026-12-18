import { afterAll, beforeAll, expect, it } from "vitest";
import { SettingsCipher } from "../settings-crypto";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext({
    credentialsCipher: new SettingsCipher(Buffer.alloc(32, 7)),
  });
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

const server = {
  host: "SMTP.example.test",
  port: 587,
  security: "starttls",
  tlsName: null,
  username: "mailer",
  from: "Ops@Example.test",
  enabled: false,
};

it("stores email settings without returning the password", async () => {
  const { send } = context;
  expect(await (await send("email-settings")).json()).toEqual({
    settings: null,
    credentialStorageAvailable: true,
  });

  const saved = await send("email-settings", {
    method: "PUT",
    body: { ...server, password: "secret" },
  });
  expect(saved.status).toBe(200);
  const settings = (await saved.json()).settings;
  expect(settings).toMatchObject({
    host: "smtp.example.test",
    from: "ops@example.test",
    hasPassword: true,
    revision: 1,
  });
  expect(settings).not.toHaveProperty("password");

  const stale = await send("email-settings", {
    method: "PUT",
    body: server,
    headers: { "if-match": '"r0"' },
  });
  expect(stale.status).toBe(412);
  const check = await send("email-settings/check", {
    method: "POST",
    body: {},
    headers: { "if-match": '"r0"' },
  });
  expect(check.status).toBe(412);

  const kept = await send("email-settings", {
    method: "PUT",
    body: { ...server, enabled: true },
    headers: { "if-match": '"r1"' },
  });
  expect((await kept.json()).settings).toMatchObject({
    enabled: true,
    hasPassword: true,
    revision: 2,
  });
});
