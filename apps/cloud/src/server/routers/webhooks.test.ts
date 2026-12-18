import { verifyWebhook } from "@pureportal/webhooks";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  createApiTestContext,
  testOrigin,
  type ApiTestContext,
} from "./test-api";

interface Sent {
  url: string;
  headers: Record<string, string>;
  raw: string;
  body: {
    type: string;
    subject: { uri: string; webUrl: string; title: string };
    data: Record<string, unknown>;
  };
}

let api: ApiTestContext;
const sent: Sent[] = [];

beforeAll(async () => {
  api = await createApiTestContext({
    webhookSend: async (url, headers, body) => {
      sent.push({
        url,
        headers,
        raw: body,
        body: JSON.parse(body) as Sent["body"],
      });
      return 200;
    },
  });
}, 120_000);

afterAll(async () => {
  await api?.database.close();
});

async function json<T>(response: Promise<Response>, status = 200): Promise<T> {
  const result = await response;
  expect(result.status, await result.clone().text()).toBe(status);
  return (await result.json()) as T;
}

it("delivers issue events to a subscription and redelivers them", async () => {
  const types = await json<{ items: { type: string }[] }>(
    api.send("event-types"),
  );
  expect(types.items.map((entry) => entry.type).sort()).toEqual([
    "machdoch-cloud.issue.closed",
    "machdoch-cloud.issue.created",
    "machdoch-cloud.pull_request.opened",
    "machdoch-cloud.task.completed",
    "machdoch-cloud.task.failed",
  ]);

  const created = await api.send("webhook-subscriptions", {
    method: "POST",
    body: {
      url: "https://hooks.example.test/cloud",
      eventTypes: [
        "machdoch-cloud.issue.created",
        "machdoch-cloud.issue.closed",
      ],
    },
  });
  expect(created.status).toBe(201);
  const subscription = (await created.json()) as { id: string; secret: string };
  expect(subscription.secret).toMatch(/^whsec_/);

  const issueResponse = await api.send("issues", {
    method: "POST",
    body: { teamId: api.teamId, title: "Ship webhooks" },
  });
  expect(issueResponse.status).toBe(201);
  const issue = (await issueResponse.json()) as {
    id: string;
    identifier: string;
  };
  await api.runtime.webhooks.service.tick();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    url: "https://hooks.example.test/cloud",
    body: {
      type: "machdoch-cloud.issue.created",
      subject: {
        uri: `machdoch-cloud://issue/${issue.id}`,
        webUrl: `${testOrigin}/open/issue/${issue.id}`,
        title: `${issue.identifier} Ship webhooks`,
      },
      data: { issueId: issue.id, teamId: api.teamId, projectId: null },
    },
  });
  verifyWebhook(
    subscription.secret,
    new Headers(sent[0]!.headers),
    sent[0]!.raw,
  );

  const closed = await api.send(`issues/${issue.id}`, {
    method: "PATCH",
    body: { statusCategory: "complete" },
    headers: { "if-match": issueResponse.headers.get("etag")! },
  });
  expect(closed.status).toBe(200);
  const renamed = await api.send(`issues/${issue.id}`, {
    method: "PATCH",
    body: { title: "Ship webhooks today" },
    headers: { "if-match": closed.headers.get("etag")! },
  });
  expect(renamed.status).toBe(200);
  await api.runtime.webhooks.service.tick();
  expect(sent.map((entry) => entry.body.type)).toEqual([
    "machdoch-cloud.issue.created",
    "machdoch-cloud.issue.closed",
  ]);

  expect(
    (
      await json<{ items: { id: string }[] }>(api.send("webhook-subscriptions"))
    ).items.map((entry) => entry.id),
  ).toEqual([subscription.id]);
  const deliveries = await json<{ items: { id: string; status: string }[] }>(
    api.send(`webhook-subscriptions/${subscription.id}/deliveries`),
  );
  expect(deliveries.items.map((entry) => entry.status)).toEqual([
    "delivered",
    "delivered",
  ]);
  await json(
    api.send(`webhook-deliveries/${deliveries.items[1]!.id}/redeliver`, {
      method: "POST",
    }),
  );
  await api.runtime.webhooks.service.tick();
  expect(sent).toHaveLength(3);
  expect(sent[2]!.body.type).toBe("machdoch-cloud.issue.created");

  const removed = await api.send(`webhook-subscriptions/${subscription.id}`, {
    method: "DELETE",
  });
  expect(removed.status).toBe(204);
  await api.send("issues", {
    method: "POST",
    body: { teamId: api.teamId, title: "Unheard" },
  });
  await api.runtime.webhooks.service.tick();
  expect(sent).toHaveLength(3);
});
