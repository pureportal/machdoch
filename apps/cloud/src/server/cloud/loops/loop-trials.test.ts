import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  automationInputSchema,
  type AutomationAction,
} from "../../../lib/cloud-automation-contract";
import { issueInputSchema } from "../../../lib/cloud-contract";
import { loopTrialStartSchema } from "../../../lib/cloud-loop-contract";
import {
  comments,
  createIssue,
  createLoop,
  database,
  failure,
  loops,
  member,
  modelReplies,
  modelRequests,
  owner,
  providerId,
  run,
  runtime,
  settle,
  teamId,
  useLoopTestRuntime,
} from "./loop-test-harness";

useLoopTestRuntime();

const note = (body: string) => ({ kind: "comment", body });
const askAgent = {
  kind: "ask_agent",
  prompt: "Summarize {{issue.title}}",
  providerId: "",
  model: "fixture-model",
  postAnswer: true,
  applyProposals: true,
};

function candidate(actions: unknown[], name = "Loop") {
  return automationInputSchema.parse({
    name,
    teamId,
    trigger: { kind: "manual" },
    actions: actions as AutomationAction[],
  });
}

async function start(
  id: string,
  actions: unknown[],
  extra: { evidenceRunIds?: string[]; key?: string; name?: string } = {},
) {
  const automation = await runtime.automations.service.get(owner, id);
  return loops().startTrial(
    owner,
    extra.key ?? randomUUID(),
    id,
    loopTrialStartSchema.parse({
      revision: automation.revision,
      automation: candidate(actions, extra.name),
      reason: "Runs 1 and 2 missed the summary",
      expectedEffect: "Every run explains the issue",
      evidenceRunIds: extra.evidenceRunIds ?? [],
    }),
  );
}

const decide = (id: string, trialId: string, publish: boolean) =>
  loops().decideTrial(owner, randomUUID(), id, trialId, publish);

async function markFailed(runId: string) {
  await database.engine.query(
    "UPDATE cloud_automation_runs SET state='failed' WHERE organization_id=$1 AND id=$2",
    [owner.organizationId, runId],
  );
}

it("replays a candidate on held-out runs without effects and publishes it only on approval", async () => {
  await database.engine.query(
    "UPDATE cloud_ai_providers SET daily_token_budget=10000000 WHERE organization_id=$1",
    [owner.organizationId],
  );
  const id = await createLoop([note("Old note")]);
  const issues = [
    await createIssue("First"),
    await createIssue("Second"),
    await createIssue("Third"),
  ];
  const recorded: string[] = [];
  for (const issue of issues) recorded.push(await run(id, issue.id));
  await markFailed(recorded[1]!);
  const commentsBefore = await Promise.all(
    issues.map((issue) => comments(issue.id)),
  );
  const revisionsBefore = (await loops().get(owner, id)).revisions;

  const { trialId } = await start(
    id,
    [{ ...askAgent, providerId }, note("New note")],
    { evidenceRunIds: [recorded[2]!] },
  );
  modelReplies.push("First summary", "Second summary");
  const answered = new Set<string>();
  for (let round = 0; round < 6; round++) {
    await settle();
    const calls = await database.engine.query<{ id: string }>(
      "SELECT id FROM cloud_inference_calls WHERE organization_id=$1 ORDER BY created_at",
      [owner.organizationId],
    );
    for (const call of calls.rows.filter((entry) => !answered.has(entry.id))) {
      answered.add(call.id);
      await runtime.inference.worker.runOne(owner.organizationId, call.id);
    }
  }
  expect(answered.size).toBe(2);

  expect(modelRequests).toHaveLength(2);
  expect(
    await Promise.all(issues.map((issue) => comments(issue.id))),
  ).toEqual(commentsBefore);
  const loop = await loops().get(owner, id);
  const [trial] = loop.trials;
  expect(trial).toMatchObject({
    id: trialId,
    state: "running",
    changes: ["Actions"],
    reason: "Runs 1 and 2 missed the summary",
    createdByName: "owner",
  });
  expect(
    trial!.runs.map(({ heldOutRunId, before, after, heldSteps }) => [
      heldOutRunId,
      before,
      after,
      heldSteps,
    ]),
  ).toEqual([
    [recorded[1], "failed", "succeeded", 1],
    [recorded[0], "succeeded", "succeeded", 1],
  ]);
  const chats = await database.engine.query<{ actions: unknown[] }>(
    "SELECT actions FROM cloud_chat_turns WHERE organization_id=$1",
    [owner.organizationId],
  );
  expect(chats.rows).toHaveLength(2);
  expect(loop.revisions).toEqual(revisionsBefore);
  const stored = await runtime.automations.service.get(owner, id);
  expect(stored.actions).toEqual([note("Old note")]);
  const finishedEvents = await database.engine.query(
    "SELECT 1 FROM cloud_automation_runs WHERE organization_id=$1 AND trial_id IS NOT NULL AND NOT dry_run",
    [owner.organizationId],
  );
  expect(finishedEvents.rows).toEqual([]);

  const published = await decide(id, trialId, true);
  expect(published.trials[0]).toMatchObject({
    state: "published",
    publishedRevision: published.revision,
    decidedByName: "owner",
  });
  expect(published.revisions[0]).toMatchObject({
    revision: published.revision,
    reason: "Runs 1 and 2 missed the summary",
    expectedEffect: "Every run explains the issue",
  });
  expect((await runtime.automations.service.get(owner, id)).actions).toEqual(
    candidate([{ ...askAgent, providerId }, note("New note")]).actions,
  );
  expect(await failure(decide(id, trialId, false))).toMatchObject({
    code: "trial_closed",
  });

  const publishedRun = await run(id, issues[0]!.id);
  const after = await database.engine.query<{ state: string; turn: boolean; trial: boolean }>(
    "SELECT state,turn_id IS NOT NULL AS turn,dry_run AS trial FROM cloud_automation_runs WHERE id=$1",
    [publishedRun],
  );
  expect(after.rows[0]).toEqual({ state: "waiting", turn: true, trial: false });
}, 240_000);

it("rejects trials that cannot be measured and keeps one open trial per automation", async () => {
  const id = await createLoop([note("Old note")]);
  expect(await failure(start(id, [note("New note")]))).toMatchObject({
    code: "trial_runs",
  });
  const issue = await createIssue("Only");
  const only = await run(id, issue.id);
  expect(
    await failure(start(id, [note("New note")], { evidenceRunIds: [only] })),
  ).toMatchObject({ code: "trial_runs" });
  expect(await failure(start(id, [note("Old note")]))).toMatchObject({
    code: "trial_unchanged",
  });
  const loop = await runtime.automations.service.get(owner, id);
  expect(
    await failure(
      loops().startTrial(owner, randomUUID(), id, {
        revision: loop.revision,
        automation: automationInputSchema.parse({
          name: "Loop",
          teamId,
          trigger: { kind: "webhook" },
          actions: [note("New note")],
        }),
        reason: "Other trigger",
        expectedEffect: "",
        evidenceRunIds: [],
      }),
    ),
  ).toMatchObject({ code: "trial_trigger" });
  expect(
    await failure(
      loops().startTrial(owner, randomUUID(), id, {
        revision: loop.revision + 1,
        automation: candidate([note("New note")]),
        reason: "Stale",
        expectedEffect: "",
        evidenceRunIds: [],
      }),
    ),
  ).toMatchObject({ code: "revision_conflict" });
  expect(
    await failure(
      loops().startTrial(member, randomUUID(), id, {
        revision: loop.revision,
        automation: candidate([note("New note")]),
        reason: "Not mine",
        expectedEffect: "",
        evidenceRunIds: [],
      }),
    ),
  ).toMatchObject({ code: "loop_owner_required" });
  expect(() =>
    loopTrialStartSchema.parse({
      revision: 1,
      automation: candidate([note("x")]),
      reason: "   ",
    }),
  ).toThrow();

  const key = randomUUID();
  const { trialId } = await start(id, [note("New note")], { key });
  expect((await start(id, [note("New note")], { key })).trialId).toBe(trialId);
  expect(await failure(start(id, [note("Other note")]))).toMatchObject({
    code: "trial_open",
  });
  expect(await failure(decide(id, trialId, true))).toMatchObject({
    code: "trial_running",
  });
  expect(await failure(decide(id, randomUUID(), true))).toMatchObject({
    code: "not_found",
  });

  const discarded = await decide(id, trialId, false);
  expect(discarded.trials[0]).toMatchObject({
    state: "discarded",
    publishedRevision: null,
    runs: [{ after: "skipped" }],
  });
  await settle();
  expect((await loops().get(owner, id)).trials[0]!.runs[0]!.after).toBe(
    "skipped",
  );
  expect((await runtime.automations.service.get(owner, id)).actions).toEqual([
    note("Old note"),
  ]);
}, 240_000);

async function createProfile() {
  const projectId = (
    await runtime.projects.create(owner, randomUUID(), {
      name: "Project",
      teamId,
      description: "",
    })
  ).id;
  const profileId = (
    await runtime.execution.profiles.create(owner, randomUUID(), {
      name: "Sandbox",
      projectId,
      target: "cloud",
      repository: "https://github.com/example/project",
      autopilot: false,
      providerId,
      model: "fixture-model",
      maxTokens: 10000,
      maxDurationSeconds: 3600,
      requiredChecks: [],
    })
  ).id;
  const issue = (title: string) =>
    runtime.planning.createIssue(
      owner,
      randomUUID(),
      issueInputSchema.parse({ teamId, projectId, title }),
    );
  return { profileId, issue };
}

async function finishTask(taskId: string, state: string) {
  await database.engine.query(
    `UPDATE cloud_runs SET state=$3,base_commit=$4,result=jsonb_build_object('candidateCommit',$5::text)
    WHERE organization_id=$1 AND id=$2`,
    [owner.organizationId, taskId, state, "a".repeat(40), "b".repeat(40)],
  );
}

it("starts real sandbox tasks for delegated issues in a trial but never delivers them", async () => {
  const { profileId, issue } = await createProfile();
  const id = await createLoop([note("Old note")]);
  const issues = [await issue("Closed"), await issue("Open")];
  const recorded: string[] = [];
  for (const issue of issues) recorded.push(await run(id, issue.id));
  await database.engine.query(
    `UPDATE cloud_issues SET state='complete',status_id=(SELECT id FROM cloud_workflow_statuses WHERE organization_id=$1 AND team_id=$2 AND category='complete' LIMIT 1)
    WHERE organization_id=$1 AND id=$3`,
    [owner.organizationId, teamId, issues[0]!.id],
  );

  const { trialId } = await start(id, [
    { kind: "delegate", profileId, task: "fix", instructions: "" },
  ]);
  await settle();
  const tasks = (
    await database.engine.query<{
      id: string;
      issueId: string | null;
      trialRunId: string;
      subjectId: string;
    }>(
      `SELECT id,issue_id AS "issueId",trial_run_id AS "trialRunId",manifest->'subject'->>'id' AS "subjectId"
      FROM cloud_runs WHERE organization_id=$1 ORDER BY created_at`,
      [owner.organizationId],
    )
  ).rows;
  expect(tasks).toHaveLength(2);
  expect(tasks.map((task) => task.issueId)).toEqual([null, null]);
  expect(new Set(tasks.map((task) => task.subjectId))).toEqual(
    new Set(issues.map((issue) => issue.id)),
  );
  let trial = (await loops().get(owner, id)).trials[0]!;
  expect(trial.runs.map((entry) => entry.after)).toEqual([
    "pending",
    "pending",
  ]);
  expect(
    new Set(trial.runs.map((entry) => entry.runId)),
  ).toEqual(new Set(tasks.map((task) => task.trialRunId)));
  expect(await failure(decide(id, trialId, true))).toMatchObject({
    code: "trial_running",
  });
  expect(await comments(issues[1]!.id)).toEqual(["Old note"]);

  const taskFor = (runId: string) =>
    tasks.find((task) => task.trialRunId === runId)!.id;
  await finishTask(taskFor(trial.runs[0]!.runId), "succeeded");
  await finishTask(taskFor(trial.runs[1]!.runId), "failed");
  await runtime.autopilot.deliveries.tick();
  const delivered = await database.engine.query(
    "SELECT 1 FROM cloud_run_deliveries WHERE organization_id=$1",
    [owner.organizationId],
  );
  expect(delivered.rows).toEqual([]);
  trial = (await loops().get(owner, id)).trials[0]!;
  expect(trial.runs.map((entry) => [entry.before, entry.after])).toEqual([
    ["succeeded", "succeeded"],
    ["succeeded", "failed"],
  ]);
  expect((await loops().get(owner, id)).revisions[0]!.runs).toBe(2);
  const published = await decide(id, trialId, true);
  expect(published.trials[0]!.state).toBe("published");
}, 240_000);

it("refuses to publish over a newer revision and ignores trials in loop measurements", async () => {
  const id = await createLoop([note("Old note")]);
  const issue = await createIssue("Base");
  await run(id, issue.id);
  const { trialId } = await start(id, [note("New note")], {
    name: "Renamed loop",
  });
  await settle();
  const measured = await loops().get(owner, id);
  expect(measured.trials[0]!.changes).toEqual(["Name", "Actions"]);
  expect(measured.revisions[0]!.runs).toBe(1);
  expect(measured.lastRunAt).not.toBeNull();
  const daily = await database.engine.query<{ count: number }>(
    "SELECT count(*)::integer AS count FROM cloud_automation_runs WHERE organization_id=$1 AND NOT dry_run",
    [owner.organizationId],
  );
  expect(daily.rows[0]!.count).toBe(1);
  expect((await runtime.automations.service.get(owner, id)).runsToday).toBe(1);

  const current = await runtime.automations.service.get(owner, id);
  await runtime.automations.service.update(owner, randomUUID(), id, {
    revision: current.revision,
    automation: candidate([note("Manual note")]),
    change: { reason: "Edited by hand", expectedEffect: "" },
  });
  expect(await failure(decide(id, trialId, true))).toMatchObject({
    code: "revision_conflict",
  });
  expect((await loops().get(owner, id)).trials[0]!.state).toBe("running");
  expect((await decide(id, trialId, false)).trials[0]!.state).toBe(
    "discarded",
  );
}, 240_000);

it("lets Agent propose a trial that cites evidence runs and starts it only on confirmation", async () => {
  const id = await createLoop([note("Old note")]);
  const issues = [await createIssue("Evidence"), await createIssue("Held out")];
  const recorded: string[] = [];
  for (const issue of issues) recorded.push(await run(id, issue.id));
  const ask = async (calls: { name: string; arguments: Record<string, unknown> }[]) => {
    modelReplies.push(
      {
        text: "",
        toolCalls: calls.map((call, index) => ({ id: `call-${index}`, ...call })),
      },
      "Done.",
    );
    const submission = await runtime.chat.store.submit(owner, randomUUID(), {
      chatId: null,
      revision: null,
      providerId,
      model: "fixture-model",
      prompt: "Fix the failing runs.",
      context: [],
      attachmentIds: [],
    });
    await runtime.inference.worker.runOne(owner.organizationId, submission.requestId);
    return (await runtime.chat.store.get(owner, submission.chatId)).turns[0]!;
  };
  const change = {
    name: "Loop",
    trigger: { kind: "manual" },
    actions: [note("New note")],
    reason: "Run 1 posted the wrong note",
    expectedEffect: "Runs post the new note",
  };
  const turn = await ask([
    { name: "propose_automation", arguments: { ...change, team: "TM", trial: true } },
    {
      name: "propose_automation",
      arguments: { ...change, automation: "Loop", trial: true, trigger: { kind: "webhook" } },
    },
    {
      name: "propose_automation",
      arguments: { ...change, automation: "Loop", trial: true, evidenceRuns: [randomUUID()] },
    },
    {
      name: "propose_automation",
      arguments: { ...change, automation: "Loop", evidenceRuns: [recorded[0]] },
    },
    {
      name: "propose_automation",
      arguments: { ...change, automation: "Loop", trial: true, evidenceRuns: [recorded[0], recorded[0]] },
    },
  ]);
  expect(turn.steps.filter((step) => step.failed).map((step) => step.id)).toEqual([
    "call-0",
    "call-1",
    "call-2",
    "call-3",
  ]);
  expect(turn.actions).toHaveLength(1);
  expect(turn.actions[0]).toMatchObject({
    kind: "automation_trial",
    automationId: id,
    evidenceRunIds: [recorded[0]],
    change: { reason: change.reason, expectedEffect: change.expectedEffect },
  });
  expect((await loops().get(owner, id)).trials).toEqual([]);

  await runtime.chat.actions.apply(owner, turn.id, turn.actions[0]!.id);
  await settle();
  const [trial] = (await loops().get(owner, id)).trials;
  expect(trial).toMatchObject({ state: "running", reason: change.reason });
  expect(trial!.runs.map((entry) => entry.heldOutRunId)).toEqual([recorded[1]]);
  expect((await runtime.automations.service.get(owner, id)).actions).toEqual([
    note("Old note"),
  ]);
}, 240_000);
