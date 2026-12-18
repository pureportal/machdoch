import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { SettingsCipher } from "../settings-crypto";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext({
    credentialsCipher: new SettingsCipher(randomBytes(32)),
  });
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

async function json(response: Promise<Response>) {
  return (await response).json();
}

const rules = {
  maxLength: 2_000,
  hashtags: false,
  emoji: "none",
  includeLink: true,
  media: "none",
};

async function createProduct(key: string) {
  const created = await context.send("products", {
    method: "POST",
    body: {
      name: "Machdoch",
      key,
      brand: {
        primary: "#112233",
        accent: "#445566",
        background: "#ffffff",
        foreground: "#000000",
      },
      teamIds: [context.teamId],
    },
  });
  expect(created.status).toBe(201);
  return created;
}

it("edits products and their channels", async () => {
  const { send } = context;
  const created = await createProduct("machdoch");
  const product = await created.json();
  expect(created.headers.get("location")).toBe(
    `/api/v1/products/${product.id}`,
  );
  expect(product).toMatchObject({
    name: "Machdoch",
    video: { introMs: 2_500, outroMs: 3_000 },
    archived: false,
  });

  const updated = await json(
    send(`products/${product.id}`, {
      method: "PATCH",
      body: { tagline: "Ship it" },
      headers: { "if-match": `"r${product.revision}"` },
    }),
  );
  expect(updated).toMatchObject({
    name: "Machdoch",
    tagline: "Ship it",
    revision: product.revision + 1,
  });
  expect(
    (
      await send(`products/${product.id}`, {
        method: "PATCH",
        body: { tagline: "Stale" },
        headers: { "if-match": `"r${product.revision}"` },
      })
    ).status,
  ).toBe(412);

  const channel = await send(`products/${product.id}/channels`, {
    method: "POST",
    body: {
      channel: {
        kind: "webhook",
        name: "Changelog",
        url: "https://hooks.example.test/release",
        format: "json",
        rules,
      },
    },
  });
  expect(channel.status).toBe(201);
  const { channel: webhook } = await channel.json();
  expect(webhook).toMatchObject({
    kind: "webhook",
    productId: product.id,
    webhookHost: "hooks.example.test",
  });
  expect(
    await json(
      send(`products/${product.id}/channels/${webhook.id}`, {
        method: "PATCH",
        body: {
          channel: {
            kind: "webhook",
            name: "Changelog feed",
            url: "https://feed.example.test/release",
            format: "json",
            rules,
          },
        },
      }),
    ),
  ).toMatchObject({
    channel: { name: "Changelog feed", webhookHost: "feed.example.test" },
  });
  expect((await json(send(`products/${product.id}`))).channels).toHaveLength(1);
  expect(
    (
      await send(`products/${product.id}/channels/${webhook.id}`, {
        method: "DELETE",
      })
    ).status,
  ).toBe(204);

  expect(
    await json(send(`products/${product.id}/archive`, { method: "POST" })),
  ).toMatchObject({ archived: true });
  expect((await json(send("products?archived=true"))).items).toMatchObject([
    { id: product.id },
  ]);
  expect(
    await json(send(`products/${product.id}/restore`, { method: "POST" })),
  ).toMatchObject({ archived: false });
  expect((await json(send("social-apps"))).items).toMatchObject([
    { network: "linkedin", configured: false },
    { network: "reddit", configured: false },
  ]);
  expect((await json(send("social-accounts"))).items).toEqual([]);
});

it("plans and archives a release", async () => {
  const { send } = context;
  const product = await (await createProduct("planner")).json();
  const created = await send("releases", {
    method: "POST",
    body: { productId: product.id, version: "1.0" },
  });
  expect(created.status).toBe(201);
  const release = await created.json();
  expect(release).toMatchObject({
    productId: product.id,
    version: "1.0",
    status: "draft",
    posts: [],
  });
  const read = await send(`releases/${release.id}`);
  expect(read.headers.get("etag")).toBe(`"r${release.revision}"`);

  const updated = await json(
    send(`releases/${release.id}`, {
      method: "PATCH",
      body: { summary: "First release" },
    }),
  );
  expect(updated).toMatchObject({
    version: "1.0",
    summary: "First release",
    revision: release.revision + 1,
  });
  expect(
    await json(
      send(`releases/${release.id}/items`, {
        method: "PUT",
        body: { excludedIssueIds: [] },
      }),
    ),
  ).toMatchObject({ id: release.id });
  expect(
    (await json(send(`releases?productId=${product.id}`))).items,
  ).toMatchObject([{ id: release.id, version: "1.0" }]);
  expect(
    await json(send(`releases/${release.id}/archive`, { method: "POST" })),
  ).toMatchObject({ archived: true });
  expect(
    await json(send(`releases/${release.id}/restore`, { method: "POST" })),
  ).toMatchObject({ archived: false });
  expect(
    (await json(send(`release-assets?productId=${product.id}`))).items,
  ).toEqual([]);
  expect(await json(send("release-assets/capabilities"))).toEqual({
    video: expect.any(Boolean),
  });
});

it("records deployments through a webhook pipeline", async () => {
  const { send, teamId } = context;
  const created = await send("release-pipelines", {
    method: "POST",
    body: {
      name: "Production",
      teamIds: [teamId],
      repositoryId: null,
      paths: [],
      type: "continuous",
      source: "webhook",
      environments: ["production"],
    },
  });
  expect(created.status).toBe(201);
  const pipeline = await created.json();
  expect(pipeline).toMatchObject({
    name: "Production",
    source: "webhook",
    webhookToken: expect.any(String),
  });

  expect(
    await json(
      send(`release-pipelines/${pipeline.id}`, {
        method: "PATCH",
        body: { name: "Prod" },
      }),
    ),
  ).toMatchObject({ name: "Prod", environments: ["production"] });
  const rotated = await json(
    send(`release-pipelines/${pipeline.id}/rotate-webhook`, { method: "POST" }),
  );
  expect(rotated.webhookToken).not.toBe(pipeline.webhookToken);
  expect((await json(send("release-pipelines"))).items).toMatchObject([
    { id: pipeline.id, name: "Prod" },
  ]);

  expect(
    await json(
      send(`teams/${teamId}/release-policy`, {
        method: "PUT",
        body: { completeOnRelease: true },
      }),
    ),
  ).toEqual({ teamId, completeOnRelease: true });
  expect(await json(send(`teams/${teamId}/release-policy`))).toEqual({
    teamId,
    completeOnRelease: true,
  });
});
