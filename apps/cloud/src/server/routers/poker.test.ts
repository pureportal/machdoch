import { afterAll, beforeAll, expect, it } from "vitest";
import {
  createApiTestContext,
  testOrigin,
  type ApiTestContext,
} from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("runs a planning poker round to a recorded estimate", async () => {
  const { send, teamId, actor } = context;
  const issue = await (
    await send("issues", {
      method: "POST",
      body: { teamId, title: "Estimate me" },
    })
  ).json();
  const started = await send(`issues/${issue.id}/poker-rounds`, {
    method: "POST",
  });
  expect(started.status).toBe(201);
  const round = await started.json();
  expect(round).toMatchObject({
    title: `Estimate for ${issue.identifier}`,
    issueId: issue.id,
    facilitatorId: actor.userId,
    status: "voting",
    generation: 1,
    stale: false,
    votes: [],
    uri: `machdoch-cloud://poker_round/${round.id}`,
    webUrl: `${testOrigin}/open/poker_round/${round.id}`,
  });
  expect(
    (await send(`issues/${issue.id}/poker-rounds`, { method: "POST" })).status,
  ).toBe(409);

  const voted = await send(`poker-rounds/${round.id}/votes`, {
    method: "POST",
    body: { card: "5" },
  });
  expect((await voted.json()).votes).toMatchObject([
    { userId: actor.userId, card: "5" },
  ]);
  const early = await send(`poker-rounds/${round.id}/decision`, {
    method: "POST",
    body: { card: "5" },
  });
  expect(early.status).toBe(409);

  const stale = await send(`poker-rounds/${round.id}/reveal`, {
    method: "POST",
    headers: { "if-match": '"r9"' },
  });
  expect(stale.status).toBe(412);
  const revealed = await send(`poker-rounds/${round.id}/reveal`, {
    method: "POST",
  });
  expect((await revealed.json()).status).toBe("revealed");
  const decided = await send(`poker-rounds/${round.id}/decision`, {
    method: "POST",
    body: { card: "5", rationale: "Two services" },
  });
  expect(await decided.json()).toMatchObject({
    status: "decided",
    decision: "5",
    rationale: "Two services",
  });
  expect(await (await send(`issues/${issue.id}`)).json()).toMatchObject({
    estimate: "5",
    estimatePoints: 5,
  });

  const listed = await (await send(`issues/${issue.id}/poker-rounds`)).json();
  expect(listed.items.map((entry: { id: string }) => entry.id)).toEqual([
    round.id,
  ]);
  const fetched = await send(`poker-rounds/${round.id}`);
  expect(fetched.headers.get("etag")).toMatch(/^"r\d+"$/);
});
