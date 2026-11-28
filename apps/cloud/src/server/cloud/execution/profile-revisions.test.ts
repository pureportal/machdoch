import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  executionProfileUpdateSchema,
  noRevisionChange,
  type ExecutionProfileUpdate,
  type RevisionChange,
} from "@machdoch/fleet-protocol/cloud-execution";
import { createScheduleFixture } from "../automation/test-fixture";
import { createTestCloudDatabase } from "../test-database";

let database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
let fixture: Awaited<ReturnType<typeof createScheduleFixture>>;

beforeAll(async () => {
  database = await createTestCloudDatabase();
}, 120_000);
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  fixture = await createScheduleFixture(database);
}, 120_000);

async function createRun(): Promise<string> {
  const { runtime, actor, profileId, projectId } = fixture;
  return (
    await runtime.execution.runs.create(actor, randomUUID(), {
      profileId,
      subject: {
        kind: "project",
        id: projectId,
        revision: 1,
        purpose: "maintenance",
        objective: "Review dependency versions",
        acceptanceCriteria: "Produce a report",
      },
    })
  ).id;
}

async function finish(runId: string, state: string) {
  await database.engine.query(
    "UPDATE cloud_runs SET state=$3 WHERE organization_id=$1 AND id=$2",
    [fixture.actor.organizationId, runId, state],
  );
}

async function update(
  change: RevisionChange,
  edit: Partial<ExecutionProfileUpdate> = {},
) {
  const { runtime, actor, profileId } = fixture;
  const profile = (await runtime.execution.profiles.list(actor))[0]!;
  const { id: _id, teamId: _teamId, projectId: _projectId, ...definition } =
    profile;
  await runtime.execution.profiles.update(actor, randomUUID(), profileId, {
    ...definition,
    ...edit,
    change,
  } as ExecutionProfileUpdate);
}

const revisions = () =>
  fixture.runtime.execution.profiles.revisions(
    fixture.actor,
    fixture.profileId,
  );

it("defaults and limits the change at the API boundary", () => {
  const input = {
    name: "Sandbox",
    target: "cloud",
    repository: "https://github.com/example/project",
    providerId: randomUUID(),
    model: "fixture",
    maxTokens: 10000,
    maxDurationSeconds: 3600,
    requiredChecks: [],
    revision: 1,
    enabled: true,
  };
  expect(executionProfileUpdateSchema.parse(input).change).toEqual(
    noRevisionChange,
  );
  expect(
    executionProfileUpdateSchema.parse({
      ...input,
      change: { reason: " Faster model ", expectedEffect: "" },
    }).change,
  ).toEqual({ reason: "Faster model", expectedEffect: "" });
  expect(() =>
    executionProfileUpdateSchema.parse({
      ...input,
      change: { reason: "x".repeat(1_001), expectedEffect: "" },
    }),
  ).toThrow();
});

it("records why each profile revision changed and measures its runs", async () => {
  expect(await revisions()).toMatchObject([
    { revision: 1, reason: "", runs: 0, executorChanged: false },
  ]);
  for (const state of ["succeeded", "succeeded", "succeeded", "failed"])
    await finish(await createRun(), state);
  const fenced = await createRun();

  await update(
    { reason: "Shorter limit", expectedEffect: "Same success rate" },
    { maxDurationSeconds: 1800 },
  );
  const stopped = await database.engine.query<{ state: string }>(
    "SELECT state FROM cloud_runs WHERE id=$1",
    [fenced],
  );
  expect(stopped.rows[0]!.state).toBe("failed");

  await update(noRevisionChange, { target: "client-linux" });
  for (const state of ["failed", "timed_out", "failed", "canceled"])
    await finish(await createRun(), state);

  const history = await revisions();
  expect(history.map((entry) => entry.revision)).toEqual([3, 2, 1]);
  expect(history[2]).toMatchObject({
    runs: 4,
    succeededRuns: 3,
    finishedRuns: 4,
    executorChanged: false,
    successDropped: false,
  });
  expect(history[1]).toMatchObject({
    reason: "Shorter limit",
    expectedEffect: "Same success rate",
    runs: 0,
    executorChanged: false,
  });
  expect(history[0]).toMatchObject({
    reason: "",
    runs: 4,
    succeededRuns: 0,
    finishedRuns: 3,
    executorChanged: true,
    successDropped: true,
  });

  const stored = await database.engine.query<{ definition: object }>(
    "SELECT definition FROM cloud_execution_profiles WHERE id=$1",
    [fixture.profileId],
  );
  expect(stored.rows[0]!.definition).not.toHaveProperty("change");
}, 120_000);

it("hides revisions of profiles the user cannot read", async () => {
  await expect(
    fixture.runtime.execution.profiles.revisions(fixture.actor, randomUUID()),
  ).rejects.toMatchObject({ code: "not_found" });
}, 60_000);
