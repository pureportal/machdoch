import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertEventually,
  cloudApi,
  cloudBrowserFixture,
} from "./cloud-browser-fixture.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "../../.tmp/cloud-loop-trials");
const seededRuns = Number(process.env.LOOP_TRIAL_SEEDED_RUNS ?? 40_000);
const fixture = await cloudBrowserFixture();
const { origin, ownerContext, database } = fixture;
const logs = () => fixture.logs();
const api = (path, method, data) =>
  cloudApi(fixture, ownerContext, path, method, data);
const pageErrors = fixture.pageErrors;
const measurements = {};
const median = (values) =>
  [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)];
async function timed(name, action, repeat = 5) {
  const durations = [];
  let result;
  for (let index = 0; index < repeat; index++) {
    const started = performance.now();
    result = await action();
    durations.push(Math.round(performance.now() - started));
  }
  measurements[name] = { medianMs: median(durations), runs: durations };
  return result;
}
const loop = (id) => api(`loops/${id}`);
const hydrated = (page) =>
  page.waitForFunction(() =>
    [...document.querySelectorAll("time")].every(
      (time) => !time.textContent.endsWith(" UTC"),
    ),
  );
const finished = (state) => ["succeeded", "failed", "skipped"].includes(state);
async function runOn(automationId, issueId) {
  const { runIds } = await api(`automations/${automationId}/run`, "POST", {
    issueId,
  });
  await assertEventually(
    async () =>
      (await api(`automations/runs?automationId=${automationId}`)).some(
        (run) => run.id === runIds[0] && finished(run.state),
      ),
    () => `Run ${runIds[0]} did not finish. ${logs()}`,
    120_000,
  );
  return runIds[0];
}
async function commentCount(issueIds) {
  return Number(
    (
      await database.query(
        "SELECT count(*) FROM cloud_comments WHERE issue_id=ANY($1::uuid[])",
        [issueIds],
      )
    ).rows[0].count,
  );
}

try {
  await mkdir(output, { recursive: true });
  const team = await api("teams", "POST", {
    title: "Engineering",
    key: "ENG",
    visibility: "organization",
    estimateScale: [
      { label: "1", points: 1 },
      { label: "2", points: 2 },
    ],
  });
  const definition = {
    name: "Triage notes",
    teamId: team.id,
    trigger: { kind: "manual" },
    actions: [{ kind: "comment", body: "Checked {{issue.title}}" }],
  };
  const { id } = await api("automations", "POST", definition);
  const issues = [];
  for (const title of ["Login loop", "Export stalls", "Avatar upload"])
    issues.push(await api("issues", "POST", { teamId: team.id, title }));
  const recorded = [];
  for (const issue of issues.slice(0, 2))
    recorded.push(await runOn(id, issue.id));

  const automation = await api(`automations/${id}`);
  await api(`automations/${id}`, "PATCH", {
    revision: automation.revision,
    automation: { ...definition, dailyLimit: 200 },
    change: {
      reason: "Two runs a day were not enough",
      expectedEffect: "No run is skipped for the daily limit",
    },
  });
  await api(`loops/${id}/lessons`, "POST", {
    version: null,
    title: "Name the failing step",
    content: "Quote the failing step before suggesting a fix.",
    reason: "Runs 1 and 2 left the cause unclear",
  });
  recorded.push(await runOn(id, issues[2].id));
  await database.query(
    "UPDATE cloud_automation_runs SET state='failed',error='Comment was rejected.' WHERE id=$1",
    [recorded[0]],
  );

  const page = await ownerContext.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });
  page.setDefaultTimeout(60_000);
  await page.goto(`${origin}/cloud/automations/${id}`, { timeout: 600_000 });
  await page
    .getByRole("heading", { name: "Lessons" })
    .waitFor({ timeout: 600_000 });
  await hydrated(page);
  await timed(
    "automation page load (3 runs)",
    async () => {
      await page.goto(`${origin}/cloud/automations/${id}`);
      await page.getByRole("heading", { name: "Lessons" }).waitFor();
      await hydrated(page);
    },
    1,
  );
  const lessons = page.locator("section", {
    has: page.getByRole("heading", { name: "Lessons" }),
  });
  await lessons.getByText("Name the failing step").waitFor();
  await lessons.getByText(/1 of 1 succeeded/).waitFor();
  await lessons.screenshot({ path: join(output, "lessons.png") });
  const revisions = page.locator("section", {
    has: page.getByRole("heading", { name: "Revisions" }),
  });
  await revisions.getByText("Two runs a day were not enough").waitFor();
  await revisions
    .getByText("Expected: No run is skipped for the daily limit")
    .waitFor();
  await revisions.screenshot({ path: join(output, "revisions-before.png") });
  assert.equal(
    await page.getByRole("heading", { name: "Trials" }).count(),
    0,
  );

  const commentsBefore = await commentCount(issues.map((issue) => issue.id));
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Triage notes v2");
  await dialog.getByLabel("Reason for change").fill("Run 1 failed to comment");
  await dialog.getByLabel("Expected effect").fill("Every replay comments");
  await dialog.getByLabel("Try on earlier runs first").check();
  const startTrial = dialog.getByRole("button", { name: "Start trial" });
  assert.equal(await startTrial.isEnabled(), true);
  await startTrial.click();
  await dialog.waitFor({ state: "detached" });
  await assertEventually(
    async () => {
      const [trial] = (await loop(id)).trials;
      return (
        trial?.runs.length === 3 &&
        trial.runs.every((run) => run.after !== "pending")
      );
    },
    () => `The trial did not finish. ${logs()}`,
    120_000,
  );
  const [trial] = (await loop(id)).trials;
  assert.deepEqual(trial.changes, ["Name"]);
  assert.deepEqual(
    trial.runs.map((run) => [run.issueIdentifier, run.before, run.after]),
    [
      ["ENG-3", "succeeded", "succeeded"],
      ["ENG-2", "succeeded", "succeeded"],
      ["ENG-1", "failed", "succeeded"],
    ],
  );
  assert.ok(trial.runs.every((run) => run.heldSteps === 1));
  assert.equal(await commentCount(issues.map((issue) => issue.id)), commentsBefore);
  assert.equal((await api(`automations/${id}`)).name, "Triage notes");

  await page.reload();
  await hydrated(page);
  const trials = page.locator("section", {
    has: page.getByRole("heading", { name: "Trials" }),
  });
  await trials.getByText("Run 1 failed to comment").waitFor();
  assert.equal(await trials.locator("tbody tr").count(), 3);
  await trials.screenshot({ path: join(output, "trial-finished.png") });
  const runList = page.locator("section", {
    has: page.getByRole("heading", { name: "Runs", exact: true }),
  });
  await runList.getByText("Trial", { exact: true }).first().waitFor();

  await trials.getByRole("button", { name: "Publish" }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByText("Every later run uses them.").waitFor();
  await confirm.getByRole("button", { name: "Publish" }).click();
  await trials.getByText(/Published as #\d+/).waitFor();
  assert.equal(await trials.getByRole("button", { name: "Publish" }).count(), 0);
  await revisions.getByText("Run 1 failed to comment").waitFor();
  assert.equal((await api(`automations/${id}`)).name, "Triage notes v2");
  await page.screenshot({ path: join(output, "published.png"), fullPage: true });

  const lessonId = (await loop(id)).lessons[0].id;
  await timed(
    `seed ${seededRuns} finished runs with lesson uses`,
    async () => {
      await database.query(
        `INSERT INTO cloud_automation_runs
        SELECT (jsonb_populate_record(NULL::cloud_automation_runs, to_jsonb(r) || jsonb_build_object(
          'id', gen_random_uuid(), 'dedupe_key', 'seed-' || g,
          'created_at', clock_timestamp() - interval '3 days' - g * interval '1 second',
          'finished_at', clock_timestamp() - interval '3 days' - g * interval '1 second'))).*
        FROM cloud_automation_runs r, generate_series(1, $2::integer) g WHERE r.id=$1`,
        [recorded[2], seededRuns],
      );
      await database.query(
        `INSERT INTO cloud_loop_lesson_uses (organization_id,lesson_id,version,automation_run_id)
        SELECT r.organization_id,$1,1,r.id FROM cloud_automation_runs r WHERE r.dedupe_key LIKE 'seed-%'`,
        [lessonId],
      );
      await database.query("ANALYZE");
    },
    1,
  );
  const measured = await timed(`GET loop with ${seededRuns} runs`, () =>
    loop(id),
  );
  assert.ok(
    measured.lessons[0].versions[0].attempts.some(
      (attempt) => attempt.finishedRuns > seededRuns,
    ),
  );
  await timed(
    `automation page load (${seededRuns} runs)`,
    async () => {
      await page.reload();
      await page.getByRole("heading", { name: "Trials" }).waitFor();
      await hydrated(page);
    },
    3,
  );
  const current = await api(`automations/${id}`);
  await timed(
    `start trial over ${seededRuns} runs`,
    () =>
      api(`loops/${id}/trials`, "POST", {
        revision: current.revision,
        automation: { ...definition, name: "Triage notes v3", dailyLimit: 200 },
        reason: "Measure held-out selection",
        expectedEffect: "",
      }),
    1,
  );
  const open = (await loop(id)).trials[0];
  assert.equal(open.runs.length, 5);
  await api(`loops/${id}/trials/${open.id}/decision`, "POST", {
    publish: false,
  });
  await timed(
    `run start with ${seededRuns} lesson uses`,
    async () => {
      const issue = await api("issues", "POST", {
        teamId: team.id,
        title: `Measured ${randomUUID().slice(0, 8)}`,
      });
      await runOn(id, issue.id);
    },
    3,
  );
  assert.deepEqual(pageErrors, []);
  process.stdout.write(`${JSON.stringify({ output, measurements }, null, 2)}\n`);
} finally {
  await fixture.close();
}
