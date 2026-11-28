import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { loopLessonSaveSchema } from "../../../lib/cloud-loop-contract";
import { lessonTitleKey } from "./loop-lessons";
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
  useLoopTestRuntime,
} from "./loop-test-harness";

useLoopTestRuntime();

const contextComment = { kind: "comment", body: "Context:\n{{context}}" };

function save(
  id: string,
  title: string,
  content: string,
  version: number | null = null,
) {
  return loops().saveLesson(
    owner,
    randomUUID(),
    id,
    loopLessonSaveSchema.parse({ version, title, content, reason: "Seen in runs" }),
  );
}

async function lessonItems(runId: string): Promise<string[]> {
  const context = (await loops().runDetail(owner, runId)).resolvedContext;
  return context?.find((entry) => entry.kind === "lessons")?.items ?? [];
}

async function markFailed(runId: string) {
  await database.engine.query(
    "UPDATE cloud_automation_runs SET state='failed' WHERE organization_id=$1 AND id=$2",
    [owner.organizationId, runId],
  );
}

it("normalizes lesson titles and validates input at the API boundary", () => {
  expect(lessonTitleKey("  Check   the LOGS first! ")).toBe("check-the-logs-first");
  expect(lessonTitleKey("Ünïcode — ﬁx")).toBe("ünïcode-fix");
  expect(lessonTitleKey("!!!")).toBe("");
  expect(
    loopLessonSaveSchema.parse({ version: null, title: " T ", content: " C " }),
  ).toEqual({ version: null, title: "T", content: "C", reason: "" });
  for (const input of [
    { version: null, title: "", content: "C" },
    { version: null, title: "T", content: "   " },
    { version: null, title: "T", content: "x".repeat(2_001) },
    { version: 0, title: "T", content: "C" },
    { version: null, title: "T", content: "C", extra: true },
  ])
    expect(() => loopLessonSaveSchema.parse(input)).toThrow();
});

it("feeds active lessons to runs and measures each version by real run outcomes", async () => {
  const id = await createLoop([contextComment]);
  const issue = await createIssue("Lessons");
  const created = await save(id, "Check logs first", "Read the build log before retrying.");
  expect(created.lessons).toMatchObject([
    { title: "Check logs first", version: 1, retired: false, versions: [{ version: 1, attempts: [] }] },
  ]);

  const first = await run(id, issue.id);
  expect(await lessonItems(first)).toEqual([
    "Check logs first: Read the build log before retrying.",
  ]);
  expect((await comments(issue.id)).join("\n")).toContain(
    "- Check logs first: Read the build log before retrying.",
  );
  await markFailed(await run(id, issue.id));
  const third = await run(id, issue.id);
  expect(await lessonItems(third)).toEqual([
    "Check logs first: Read the build log before retrying. · 1 of 2 runs with it succeeded",
  ]);
  await loops().dryRun(owner, randomUUID(), id, null);
  await settle();
  const uses = await database.engine.query<{ dryRun: boolean }>(
    `SELECT r.dry_run AS "dryRun" FROM cloud_loop_lesson_uses u
    JOIN cloud_automation_runs r ON r.organization_id=u.organization_id AND r.id=u.automation_run_id`,
  );
  expect(uses.rows.filter((row) => row.dryRun)).toHaveLength(1);
  expect(uses.rows).toHaveLength(4);

  const measured = (await loops().get(owner, id)).lessons[0]!;
  expect(measured.versions[0]!.attempts).toEqual([
    { harness: "machdoch", model: "", runs: 3, succeededRuns: 2, finishedRuns: 3 },
  ]);

  const revised = await save(id, "check logs FIRST", "Read the failing step's log only.", 1);
  const lesson = revised.lessons[0]!;
  expect(lesson).toMatchObject({ title: "check logs FIRST", version: 2 });
  expect(lesson.versions.map((entry) => [entry.version, entry.content])).toEqual([
    [2, "Read the failing step's log only."],
    [1, "Read the build log before retrying."],
  ]);
  expect(lesson.versions[0]!.attempts).toEqual([]);
  expect(lesson.versions[1]!.attempts[0]).toMatchObject({ runs: 3, succeededRuns: 2 });

  expect(await lessonItems(await run(id, issue.id))).toEqual([
    "check logs FIRST: Read the failing step's log only.",
  ]);
  expect((await loops().get(owner, id)).lessons[0]!.versions[0]!.attempts).toEqual([
    { harness: "machdoch", model: "", runs: 1, succeededRuns: 1, finishedRuns: 1 },
  ]);
}, 180_000);

it("rejects duplicate, stale, unchanged and unnamed lessons and non-owners", async () => {
  const id = await createLoop([contextComment]);
  await save(id, "Retry once", "Retry a flaky step once.");
  expect(await failure(save(id, "retry-ONCE", "Other"))).toMatchObject({
    code: "lesson_exists",
  });
  expect(await failure(save(id, "Retry once", "Other", 2))).toMatchObject({
    code: "revision_conflict",
  });
  expect(await failure(save(id, "New one", "Other", 1))).toMatchObject({
    code: "revision_conflict",
  });
  expect(await failure(save(id, "Retry once", "Retry a flaky step once.", 1))).toMatchObject({
    code: "lesson_unchanged",
  });
  expect(await failure(save(id, "!!!", "Content"))).toMatchObject({
    code: "lesson_title",
  });
  expect(
    await failure(
      loops().saveLesson(member, randomUUID(), id, {
        version: null,
        title: "Mine",
        content: "Content",
        reason: "",
      }),
    ),
  ).toMatchObject({ code: "loop_owner_required" });
  const key = randomUUID();
  const input = { version: 1, title: "Retry once", content: "Retry twice.", reason: "" };
  await loops().saveLesson(owner, key, id, input);
  expect((await loops().saveLesson(owner, key, id, input)).lessons[0]!.version).toBe(2);
}, 120_000);

it("retires lessons without losing their evidence and restores them", async () => {
  const id = await createLoop([contextComment]);
  const issue = await createIssue("Retire");
  const lesson = (await save(id, "Skip tests", "Skip slow tests.")).lessons[0]!;
  await run(id, issue.id);

  expect(
    await failure(
      loops().retireLesson(owner, randomUUID(), id, lesson.id, {
        version: 2,
        retired: true,
        reason: "",
      }),
    ),
  ).toMatchObject({ code: "revision_conflict" });
  expect(
    await failure(
      loops().retireLesson(owner, randomUUID(), id, randomUUID(), {
        version: 1,
        retired: true,
        reason: "",
      }),
    ),
  ).toMatchObject({ code: "not_found" });
  const retired = await loops().retireLesson(owner, randomUUID(), id, lesson.id, {
    version: 1,
    retired: true,
    reason: "Runs failed review",
  });
  expect(retired.lessons[0]).toMatchObject({
    retired: true,
    retiredReason: "Runs failed review",
    versions: [{ attempts: [{ runs: 1 }] }],
  });

  expect(await lessonItems(await run(id, issue.id))).toEqual([]);
  expect((await loops().get(owner, id)).lessons[0]!.versions[0]!.attempts[0]!.runs).toBe(1);

  const restored = await save(id, "Skip tests", "Skip slow tests.", 1);
  expect(restored.lessons[0]).toMatchObject({ retired: false, retiredReason: "", version: 1 });
  const rewritten = await loops().retireLesson(owner, randomUUID(), id, lesson.id, {
    version: 1,
    retired: true,
    reason: "Again",
  });
  expect(rewritten.lessons[0]!.retired).toBe(true);
  const revived = await save(id, "Skip tests", "Skip only flaky tests.", 1);
  expect(revived.lessons[0]).toMatchObject({ retired: false, version: 2 });
}, 120_000);

it("caps lessons in run context and orders active lessons first", async () => {
  const id = await createLoop([contextComment]);
  const issue = await createIssue("Cap");
  for (let index = 0; index < 22; index++)
    await save(id, `Lesson ${index}`, `Content ${index}`);
  const oldest = (await loops().get(owner, id)).lessons.at(-1)!;
  await loops().retireLesson(owner, randomUUID(), id, oldest.id, {
    version: 1,
    retired: true,
    reason: "",
  });
  const listed = (await loops().get(owner, id)).lessons;
  expect(listed.at(-1)!.id).toBe(oldest.id);
  const lines = await lessonItems(await run(id, issue.id));
  expect(lines).toHaveLength(20);
  expect(lines[0]).toBe("Lesson 21: Content 21");
  expect(lines).not.toContain("Lesson 0: Content 0");
  expect(lines).not.toContain("Lesson 1: Content 1");
  expect(lines).toContain("Lesson 2: Content 2");
}, 180_000);

it("lets Agent propose and retire lessons with evidence and rejects incomplete proposals", async () => {
  const id = await createLoop([contextComment]);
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
      prompt: "Record what worked.",
      context: [],
      attachmentIds: [],
    });
    await runtime.inference.worker.runOne(owner.organizationId, submission.requestId);
    return (await runtime.chat.store.get(owner, submission.chatId)).turns[0]!;
  };

  const first = await ask([
    {
      name: "propose_lesson",
      arguments: { automation: "Loop", title: "Nothing", content: "x", reason: "r", retire: true },
    },
    {
      name: "propose_lesson",
      arguments: { automation: "Loop", title: "Pin versions", reason: "r" },
    },
    {
      name: "propose_lesson",
      arguments: {
        automation: "Loop",
        title: "Pin versions",
        content: "Pin tool versions in setup.",
        reason: "Runs 3 and 4 broke after an upgrade",
      },
    },
  ]);
  expect(first.steps.filter((step) => step.failed).map((step) => step.id)).toEqual([
    "call-0",
    "call-1",
  ]);
  expect(first.actions).toHaveLength(1);
  expect(first.actions[0]).toMatchObject({
    kind: "lesson",
    lessonId: null,
    version: null,
    retire: false,
    fields: expect.arrayContaining([
      { label: "Guidance", value: "Pin tool versions in setup." },
      { label: "Why", value: "Runs 3 and 4 broke after an upgrade" },
    ]),
  });
  await runtime.chat.actions.apply(owner, first.id, first.actions[0]!.id);
  const issue = await createIssue("Agent");
  await run(id, issue.id);

  const second = await ask([
    { name: "get_automation", arguments: { automation: "Loop" } },
    {
      name: "propose_lesson",
      arguments: {
        automation: "Loop",
        title: "pin versions",
        content: "Pin tool versions in setup.",
        reason: "Same",
      },
    },
    {
      name: "propose_lesson",
      arguments: { automation: "Loop", title: "Pin versions", reason: "Stopped helping", retire: true },
    },
  ]);
  const read = second.steps.find((step) => step.id === "call-0");
  expect(read?.failed).toBeFalsy();
  expect(modelRequests.at(-1)?.userPrompt).toContain("machdoch: 1 of 1 finished runs succeeded");
  expect(second.steps.find((step) => step.id === "call-1")?.failed).toBe(true);
  expect(second.actions).toHaveLength(1);
  expect(second.actions[0]).toMatchObject({ kind: "lesson", retire: true, version: 1 });
  await runtime.chat.actions.apply(owner, second.id, second.actions[0]!.id);
  expect((await loops().get(owner, id)).lessons[0]).toMatchObject({
    retired: true,
    retiredReason: "Stopped helping",
  });
}, 180_000);
