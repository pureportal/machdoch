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

const secret = "sk-route-secret";
const configuration = {
  name: "OpenAI",
  models: ["gpt-5.5"],
  maxOutputTokens: 4096,
  dailyTokenBudget: 200000,
  maxConcurrentRequests: 4,
};

it("manages AI providers without returning keys", async () => {
  const { send } = context;
  const created = await send("ai-providers", {
    method: "POST",
    body: {
      ...configuration,
      provider: "openai",
      region: null,
      apiKey: secret,
    },
  });
  expect(created.status).toBe(201);
  const { id } = await created.json();

  const managed = await (await send("ai-providers?view=manage")).text();
  expect(managed).not.toContain(secret);
  expect(JSON.parse(managed)).toEqual({
    providers: [
      expect.objectContaining({ id, provider: "openai", revision: 1 }),
    ],
    credentialStorageAvailable: true,
    cliAvailable: true,
  });

  const stale = await send(`ai-providers/${id}`, {
    method: "PATCH",
    body: { ...configuration, region: null, enabled: false },
    headers: { "if-match": '"r0"' },
  });
  expect(stale.status).toBe(412);
  const disabled = await send(`ai-providers/${id}`, {
    method: "PATCH",
    body: { ...configuration, region: null, enabled: false },
    headers: { "if-match": '"r1"' },
  });
  expect(await disabled.json()).toEqual({ id });
  expect((await (await send("ai-providers")).json()).providers).toEqual([]);

  expect((await send(`ai-provider-logins/${id}`)).status).toBe(404);
  const cliWithKey = await send("ai-providers", {
    method: "POST",
    body: {
      ...configuration,
      provider: "claude-code-cli",
      region: null,
      models: ["sonnet"],
      apiKey: secret,
    },
  });
  expect(cliWithKey.ok).toBe(false);
  expect(cliWithKey.status).toBeLessThan(500);
});
