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

it("plans, starts and completes a cycle with carryover", async () => {
  const { send, teamId } = context;
  const created = await send("cycles", {
    method: "POST",
    body: {
      teamId,
      title: "Cycle 1",
      startsOn: "2027-01-04",
      endsOn: "2027-01-18",
      timeZone: "Europe/Berlin",
    },
  });
  expect(created.status).toBe(201);
  const cycle = await created.json();
  expect(cycle).toMatchObject({
    title: "Cycle 1",
    timeZone: "Europe/Berlin",
    capacity: null,
    status: "planned",
    revision: 1,
    uri: `machdoch-cloud://cycle/${cycle.id}`,
    webUrl: `${testOrigin}/open/cycle/${cycle.id}`,
  });
  expect(created.headers.get("location")).toBe(`/api/v1/cycles/${cycle.id}`);
  const next = await (
    await send("cycles", {
      method: "POST",
      body: {
        teamId,
        title: "Cycle 2",
        startsOn: "2027-01-18",
        endsOn: "2027-02-01",
        timeZone: "Europe/Berlin",
        capacity: 20,
      },
    })
  ).json();
  const overlapping = await send("cycles", {
    method: "POST",
    body: {
      teamId,
      title: "Overlap",
      startsOn: "2027-01-10",
      endsOn: "2027-01-20",
      timeZone: "UTC",
    },
  });
  expect(overlapping.status).toBe(409);

  const issue = await (
    await send("issues", {
      method: "POST",
      body: { teamId, title: "Carry me", cycleId: cycle.id },
    })
  ).json();

  const stale = await send(`cycles/${cycle.id}/start`, {
    method: "POST",
    headers: { "if-match": '"r9"' },
  });
  expect(stale.status).toBe(412);
  const started = await send(`cycles/${cycle.id}/start`, {
    method: "POST",
    headers: { "if-match": '"r1"' },
  });
  expect(await started.json()).toMatchObject({
    status: "active",
    revision: 2,
  });

  const detail = await send(`cycles/${cycle.id}`);
  expect(detail.headers.get("etag")).toBe('"r2"');
  expect(await detail.json()).toMatchObject({
    issues: [{ id: issue.id, title: "Carry me" }],
    commitment: [{ id: issue.id }],
    committedTotals: { issues: 1 },
  });

  const closed = await send(`cycles/${cycle.id}/close`, {
    method: "POST",
    body: { carryoverCycleId: next.id },
  });
  expect(await closed.json()).toMatchObject({ status: "closed" });
  expect(
    (await (await send(`cycles/${cycle.id}`)).json()).carriedIssueIds,
  ).toEqual([issue.id]);
  expect((await (await send(`issues/${issue.id}`)).json()).cycleId).toBe(
    next.id,
  );

  const listed = await (await send(`cycles?teamId=${teamId}`)).json();
  expect(listed.items.map((entry: { id: string }) => entry.id)).toEqual([
    next.id,
    cycle.id,
  ]);
  expect(
    (await (await send("cycles?status=closed")).json()).items.map(
      (entry: { id: string }) => entry.id,
    ),
  ).toEqual([cycle.id]);

  const burnup = await (await send(`cycles/${cycle.id}/burnup`)).json();
  expect(burnup.cycleId).toBe(cycle.id);
  expect(Array.isArray(burnup.points)).toBe(true);
});
