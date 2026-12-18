import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let api: ApiTestContext;
let projectId: string;

beforeAll(async () => {
  api = await createApiTestContext();
  projectId = (
    await api.runtime.projects.create(api.actor, randomUUID(), {
      name: "Project",
      teamId: api.teamId,
      description: "",
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await api?.database.close();
});

async function json<T>(response: Promise<Response>, status = 200): Promise<T> {
  const result = await response;
  expect(result.status).toBe(status);
  return (await result.json()) as T;
}

const definition = {
  name: "Sandbox",
  target: "client",
  agent: "codex-cli",
  repository: "https://github.com/example/project",
  maxDurationSeconds: 3600,
  maxTokens: 10_000,
  requiredChecks: [],
};

it("manages execution profiles, runners and tasks", async () => {
  const createdProfile = await api.send("execution-profiles", {
    method: "POST",
    body: { ...definition, projectId },
  });
  expect(createdProfile.status).toBe(201);
  const { id: profileId } = (await createdProfile.json()) as { id: string };
  expect(createdProfile.headers.get("location")).toBe(
    `/api/v1/execution-profiles/${profileId}`,
  );

  const listed = await json<{ items: { id: string }[] }>(
    api.send(`execution-profiles?projectId=${projectId}`),
  );
  expect(listed.items.map((profile) => profile.id)).toEqual([profileId]);
  const read = await api.send(`execution-profiles/${profileId}`);
  expect(read.headers.get("etag")).toBe('"r1"');

  const update = (revision: number) =>
    api.send(`execution-profiles/${profileId}`, {
      method: "PATCH",
      headers: { "if-match": `"r${revision}"` },
      body: {
        ...definition,
        maxDurationSeconds: 1800,
        enabled: true,
        change: { reason: "Shorter limit", expectedEffect: "" },
      },
    });
  expect((await update(9)).status).toBe(412);
  const updated = await update(1);
  expect(updated.status).toBe(200);
  expect(updated.headers.get("etag")).toBe('"r2"');
  expect(await updated.json()).toMatchObject({ maxDurationSeconds: 1800 });
  const revisions = await json<{
    items: { revision: number; reason: string }[];
  }>(api.send(`execution-profiles/${profileId}/revisions`));
  expect(revisions.items.map((entry) => entry.revision)).toEqual([2, 1]);
  expect(revisions.items[0]!.reason).toBe("Shorter limit");

  const runner = await json<{ id: string; token: string }>(
    api.send("execution-workers", {
      method: "POST",
      body: { profileId, name: "Laptop" },
    }),
  );
  const workers = await json<{ items: { id: string }[] }>(
    api.send(`execution-workers?profileId=${profileId}`),
  );
  expect(workers.items.map((worker) => worker.id)).toEqual([runner.id]);
  const rotated = await json<{ token: string }>(
    api.send(`execution-workers/${runner.id}/rotate`, { method: "POST" }),
  );
  expect(rotated.token).not.toBe(runner.token);

  const createdRun = await api.send("runs", {
    method: "POST",
    body: {
      profileId,
      subject: {
        kind: "project",
        id: projectId,
        revision: 1,
        purpose: "maintenance",
        objective: "Review dependency versions",
        acceptanceCriteria: "Produce a report",
      },
    },
  });
  expect(createdRun.status).toBe(201);
  const { id: runId } = (await createdRun.json()) as { id: string };
  expect(createdRun.headers.get("location")).toBe(`/api/v1/runs/${runId}`);
  const runs = await json<{ items: { id: string }[] }>(api.send("runs"));
  expect(runs.items.map((run) => run.id)).toEqual([runId]);
  const run = await api.send(`runs/${runId}`);
  const { revision } = (await run.json()) as { revision: number };
  expect(run.headers.get("etag")).toBe(`"r${revision}"`);

  const cancel = (expected: number) =>
    api.send(`runs/${runId}/cancel`, {
      method: "POST",
      headers: { "if-match": `"r${expected}"` },
    });
  expect((await cancel(revision + 5)).status).toBe(412);
  expect((await cancel(revision)).status).toBe(200);

  expect(
    await json(
      api.send(`execution-workers/${runner.id}/revoke`, { method: "POST" }),
    ),
  ).toEqual({ id: runner.id });
  expect(await json(api.send("execution-repositories"))).toEqual({
    items: [],
    nextCursor: null,
  });
  expect(await json(api.send("execution-settings"))).toHaveProperty("sandbox");
  expect(
    (await api.send(`runs/${runId}/artifacts/${randomUUID()}`)).status,
  ).toBe(404);
}, 120_000);
