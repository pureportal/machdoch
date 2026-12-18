import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AgentModelTurn } from "@machdoch/model-runtime/types";
import { SettingsCipher } from "../settings-crypto";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let api: ApiTestContext;
let providerId: string;
const answer: AgentModelTurn = {
  text: "Done",
  toolCalls: [],
  usage: { inputTokens: 10, outputTokens: 6, totalTokens: 16 },
};

beforeAll(async () => {
  api = await createApiTestContext({
    credentialsCipher: new SettingsCipher(randomBytes(32)),
    modelAdapterFactory: async () => ({
      startTurn: async () => answer,
      continueTurn: async () => answer,
    }),
  });
  providerId = (
    await api.runtime.aiProviders.create(api.actor, randomUUID(), {
      name: "Provider",
      provider: "openai",
      region: null,
      models: ["fixture-model"],
      apiKey: "private-fixture-key",
      maxOutputTokens: 256,
      dailyTokenBudget: 1_000_000,
      maxConcurrentRequests: 20,
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await api?.runtime.inference.worker.close();
  await api?.database.close();
});

async function json<T>(response: Promise<Response>, status = 200): Promise<T> {
  const result = await response;
  expect(result.status).toBe(status);
  return (await result.json()) as T;
}

interface Submission {
  chatId: string;
  turnId: string;
  requestId: string;
}

async function answered(submission: Submission) {
  await api.runtime.inference.worker.runOne(
    api.actor.organizationId,
    submission.requestId,
  );
  return submission;
}

it("runs a conversation through the chat operations", async () => {
  const started = await api.send("chats", {
    method: "POST",
    body: { providerId, model: "fixture-model", prompt: "Summarize" },
  });
  expect(started.status).toBe(201);
  const first = await answered((await started.json()) as Submission);
  expect(started.headers.get("location")).toBe(`/api/v1/chats/${first.chatId}`);
  const second = await answered(
    await json<Submission>(
      api.send("chats", {
        method: "POST",
        body: { providerId, model: "fixture-model", prompt: "Plan" },
      }),
      201,
    ),
  );

  const newest = await json<{
    items: { id: string }[];
    nextCursor: string | null;
  }>(api.send("chats?limit=1"));
  expect(newest.items.map((chat) => chat.id)).toEqual([second.chatId]);
  const older = await json<{ items: { id: string }[]; nextCursor: null }>(
    api.send(`chats?limit=1&cursor=${newest.nextCursor}`),
  );
  expect(older).toEqual({
    items: [expect.objectContaining({ id: first.chatId })],
    nextCursor: null,
  });

  const read = await api.send(`chats/${first.chatId}`);
  const detail = (await read.json()) as {
    chat: { revision: number };
    turns: { id: string; state: string; answer: string; requestId: string }[];
  };
  expect(read.headers.get("etag")).toBe(`"r${detail.chat.revision}"`);
  expect(detail.turns).toMatchObject([{ state: "complete", answer: "Done" }]);
  const turn = detail.turns[0]!;

  const message = { providerId, model: "fixture-model", prompt: "And now?" };
  expect(
    (
      await api.send(`chats/${first.chatId}/messages`, {
        method: "POST",
        headers: { "if-match": `"r${detail.chat.revision + 5}"` },
        body: message,
      })
    ).status,
  ).toBe(412);
  await answered(
    await json<Submission>(
      api.send(`chats/${first.chatId}/messages`, {
        method: "POST",
        headers: { "if-match": `"r${detail.chat.revision}"` },
        body: message,
      }),
      201,
    ),
  );

  expect(
    (await api.send(`chats/${first.chatId}`, { method: "PATCH", body: {} }))
      .status,
  ).toBe(422);
  const renamed = await api.send(`chats/${first.chatId}`, {
    method: "PATCH",
    body: { title: "Renamed" },
  });
  expect(renamed.status).toBe(200);
  expect(renamed.headers.get("etag")).toMatch(/^"r\d+"$/);

  const sessions = await json<{
    running: unknown[];
    recent: { id: string; title: string }[];
  }>(api.send("agent-sessions"));
  expect(sessions.running).toEqual([]);
  expect(sessions.recent).toContainEqual(
    expect.objectContaining({ id: first.chatId, title: "Renamed" }),
  );

  expect(
    await json<{ subject: null }>(
      api.send(`chat-turns/${turn.id}/handoff-options`),
    ),
  ).toMatchObject({ subject: null });
  expect(
    await json(
      api.send(`chat-turns/${turn.id}/cancel`, {
        method: "POST",
        body: { requestId: turn.requestId },
      }),
    ),
  ).toEqual({ id: turn.id });
  expect(
    (
      await api.send(`chat-turns/${turn.id}/retry`, {
        method: "POST",
        body: { providerId, model: "fixture-model" },
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await api.send(`chat-turns/${turn.id}/action-decisions`, {
        method: "POST",
        body: { actionId: randomUUID(), decision: "apply" },
      })
    ).status,
  ).toBe(404);

  const budget = await json<{ providerId: string; usedTokens: number }>(
    api.send(`inference-budgets/${providerId}`),
  );
  expect(budget.providerId).toBe(providerId);
  expect(budget.usedTokens).toBeGreaterThan(0);

  await json(
    api.send(`chats/${second.chatId}`, {
      method: "PATCH",
      body: { archived: true },
    }),
  );
  expect(
    (await json<{ items: { id: string }[] }>(api.send("chats"))).items.map(
      (chat) => chat.id,
    ),
  ).toEqual([first.chatId]);
});
