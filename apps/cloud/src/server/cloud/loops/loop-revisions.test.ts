import {
  noRevisionChange,
  revisionChangeSchema,
  type RevisionChange,
} from "@machdoch/fleet-protocol/cloud-execution";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { automationInputSchema } from "../../../lib/cloud-automation-contract";
import {
  loopConfigSchema,
  loopConfigUpdateSchema,
  type LoopConfig,
} from "../../../lib/cloud-loop-contract";
import {
  createIssue,
  createLoop,
  database,
  loops,
  modelReplies,
  modelRequests,
  owner,
  providerId,
  run,
  runtime,
  teamId,
  useLoopTestRuntime,
} from "./loop-test-harness";

useLoopTestRuntime();

const commentAction = { kind: "comment", body: "Checked" };

async function changeConfig(
  id: string,
  change: RevisionChange,
  edit: (config: LoopConfig) => LoopConfig = (config) => config,
) {
  const loop = await loops().get(owner, id);
  return loops().updateConfig(owner, randomUUID(), id, {
    revision: loop.revision,
    config: loopConfigSchema.parse(edit(loop.config)),
    change,
  });
}

async function updateAutomation(
  id: string,
  change: RevisionChange,
  actions: unknown[],
) {
  const current = await runtime.automations.service.get(owner, id);
  await runtime.automations.service.update(owner, randomUUID(), id, {
    revision: current.revision,
    automation: automationInputSchema.parse({
      name: "Loop",
      teamId,
      trigger: { kind: "manual" },
      actions,
    }),
    change,
  });
}

async function insertRuns(
  automationId: string,
  revision: number,
  states: string[],
  { dryRun = false, costCents = 0 } = {},
) {
  const ids: string[] = [];
  for (const state of states) {
    const runId = randomUUID();
    ids.push(runId);
    await database.engine.query(
      `INSERT INTO cloud_automation_runs (organization_id,id,automation_id,dedupe_key,trigger,state,loop_revision,dry_run,cost_cents)
      VALUES ($1,$2,$3,$4,'manual',$5,$6,$7,$8)`,
      [
        owner.organizationId,
        runId,
        automationId,
        randomUUID(),
        state,
        revision,
        dryRun,
        costCents,
      ],
    );
  }
  return ids;
}

async function notifyRun(runId: string, kind: string) {
  await database.engine.query(
    `INSERT INTO cloud_notifications (organization_id,id,user_id,team_id,kind,automation_run_id)
    VALUES ($1,$2,$3,$4,$5,$6)`,
    [owner.organizationId, randomUUID(), owner.userId, teamId, kind, runId],
  );
}

it("validates and defaults change reasons at the API boundary", () => {
  const config = loopConfigSchema.parse({
    executor: {},
    guardrails: {},
  });
  expect(loopConfigUpdateSchema.parse({ revision: 1, config }).change).toEqual(
    noRevisionChange,
  );
  expect(
    loopConfigUpdateSchema.parse({
      revision: 1,
      config,
      change: { reason: "  Fix timeouts  ", expectedEffect: "   " },
    }).change,
  ).toEqual({ reason: "Fix timeouts", expectedEffect: "" });
  expect(() =>
    loopConfigUpdateSchema.parse({
      revision: 1,
      config,
      change: { reason: "x".repeat(1001), expectedEffect: "" },
    }),
  ).toThrow();
  expect(() =>
    revisionChangeSchema.parse({
      reason: "Fix",
      expectedEffect: "",
      extra: true,
    }),
  ).toThrow();
});

it("records why each revision changed and measures its runs, flagging a success drop after a model change", async () => {
  const id = await createLoop([commentAction]);
  const created = await loops().get(owner, id);
  const baseline = created.revision;
  expect(created.revisions[0]).toMatchObject({
    revision: baseline,
    reason: "",
    expectedEffect: "",
    runs: 0,
    finishedRuns: 0,
    executorChanged: false,
    successDropped: false,
  });

  await insertRuns(
    id,
    baseline,
    ["succeeded", "succeeded", "succeeded", "succeeded"],
    {
      costCents: 5,
    },
  );
  await insertRuns(id, baseline, ["skipped"]);
  await insertRuns(id, baseline, ["failed", "failed"], { dryRun: true });

  const changed = await changeConfig(
    id,
    {
      reason: "Try a cheaper model",
      expectedEffect: "Same success rate at lower cost",
    },
    (config) => ({
      ...config,
      executor: { ...config.executor, model: "cheaper-model" },
    }),
  );
  expect(changed.revision).toBe(baseline + 1);
  const [waited, approved, messaged] = await insertRuns(
    id,
    baseline + 1,
    ["succeeded", "failed", "failed", "failed"],
    { costCents: 25 },
  );
  await notifyRun(waited!, "loop_input");
  await notifyRun(waited!, "loop_approval");
  await notifyRun(approved!, "loop_approval");
  await notifyRun(messaged!, "loop_message");

  await updateAutomation(
    id,
    { reason: "Shorter comment", expectedEffect: "" },
    [{ kind: "comment", body: "Checked again" }],
  );
  await updateAutomation(id, noRevisionChange, [
    {
      kind: "ask_agent",
      prompt: "Review {{issue.title}}",
      providerId,
      model: "fixture-model",
    },
  ]);

  const loop = await loops().get(owner, id);
  const byRevision = new Map(
    loop.revisions.map((entry) => [entry.revision, entry]),
  );
  expect(loop.revisions.map((entry) => entry.revision)).toEqual(
    [...loop.revisions.map((entry) => entry.revision)].sort((a, b) => b - a),
  );
  expect(byRevision.get(baseline)).toMatchObject({
    runs: 4,
    succeededRuns: 4,
    finishedRuns: 4,
    costCents: 20,
    attentionRuns: 0,
    executorChanged: false,
    successDropped: false,
  });
  expect(byRevision.get(baseline + 1)).toMatchObject({
    reason: "Try a cheaper model",
    expectedEffect: "Same success rate at lower cost",
    runs: 4,
    succeededRuns: 1,
    finishedRuns: 4,
    costCents: 100,
    attentionRuns: 2,
    executorChanged: true,
    successDropped: true,
  });
  expect(byRevision.get(baseline + 2)).toMatchObject({
    reason: "Shorter comment",
    expectedEffect: "",
    runs: 0,
    executorChanged: false,
    successDropped: false,
  });
  expect(byRevision.get(baseline + 3)).toMatchObject({
    reason: "",
    executorChanged: true,
    successDropped: false,
  });
}, 120_000);

it("shows each earlier run's revision and the changes since the oldest listed run", async () => {
  const id = await createLoop([commentAction], (config) => ({
    ...config,
    contextSources: [{ kind: "previous_runs", runCount: 1 }],
  }));
  await changeConfig(id, { reason: "Excluded change", expectedEffect: "" });
  const old = await changeConfig(id, {
    reason: "Old change",
    expectedEffect: "Fewer retries",
  });
  const issue = await createIssue("Context");
  const first = await run(id, issue.id);
  const firstContext = (await loops().runDetail(owner, first)).resolvedContext;
  expect(firstContext?.[0]?.items).toEqual([
    `Revision ${old.revision} change: Old change · Expected: Fewer retries`,
  ]);

  const latest = await changeConfig(id, {
    reason: "",
    expectedEffect: "Shorter comments",
  });
  await changeConfig(id, noRevisionChange);
  const second = await run(id, issue.id);
  const items = (await loops().runDetail(owner, second)).resolvedContext?.[0]
    ?.items;
  expect(items).toEqual([
    expect.stringMatching(
      new RegExp(`revision ${old.revision} · succeeded · Comment added$`),
    ),
    `Revision ${latest.revision} change · Expected: Shorter comments`,
    `Revision ${old.revision} change: Old change · Expected: Fewer retries`,
  ]);
}, 120_000);

it("requires a reason when Agent proposes a change and carries it into the revision", async () => {
  const id = await createLoop([commentAction]);
  await changeConfig(id, {
    reason: "Earlier fix for duplicate comments",
    expectedEffect: "One comment per run",
  });
  const definition = {
    automation: id,
    name: "Loop",
    trigger: { kind: "manual" },
    actions: [{ kind: "comment", body: "Checked once" }],
  };
  modelReplies.push(
    {
      text: "",
      toolCalls: [
        { id: "read", name: "get_automation", arguments: { automation: id } },
      ],
    },
    {
      text: "",
      toolCalls: [
        {
          id: "unexplained",
          name: "propose_automation",
          arguments: definition,
        },
        {
          id: "explained",
          name: "propose_automation",
          arguments: {
            ...definition,
            reason: "Runs still post two comments",
            expectedEffect: "Each run posts exactly one comment",
          },
        },
      ],
    },
    "Proposed the change.",
  );
  const submission = await runtime.chat.store.submit(owner, randomUUID(), {
    chatId: null,
    revision: null,
    providerId,
    model: "fixture-model",
    prompt: "Fix the duplicate comments in Loop.",
    context: [],
    attachmentIds: [],
  });
  await runtime.inference.worker.runOne(
    owner.organizationId,
    submission.requestId,
  );

  expect(modelRequests[1]?.userPrompt).toContain(
    "Earlier fix for duplicate comments",
  );
  expect(modelRequests[1]?.userPrompt).toContain("One comment per run");

  const [turn] = (await runtime.chat.store.get(owner, submission.chatId)).turns;
  expect(turn!.steps.find((step) => step.id === "unexplained")).toMatchObject({
    failed: true,
  });
  expect(turn!.actions).toHaveLength(1);
  const proposal = turn!.actions[0]!;
  expect(proposal).toMatchObject({
    kind: "automation",
    automationId: id,
    change: {
      reason: "Runs still post two comments",
      expectedEffect: "Each run posts exactly one comment",
    },
    fields: expect.arrayContaining([
      { label: "Why", value: "Runs still post two comments" },
      { label: "Expected", value: "Each run posts exactly one comment" },
    ]),
  });
  await runtime.chat.actions.apply(owner, turn!.id, proposal.id);
  expect((await loops().get(owner, id)).revisions[0]).toMatchObject({
    reason: "Runs still post two comments",
    expectedEffect: "Each run posts exactly one comment",
  });
}, 120_000);
