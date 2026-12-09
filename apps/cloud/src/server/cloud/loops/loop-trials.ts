import { randomUUID } from "node:crypto";
import type { CloudActor } from "../../../lib/cloud-contract";
import type {
  AutomationInput,
  CloudAutomation,
} from "../../../lib/cloud-automation-contract";
import {
  maximumTrialRuns,
  type LoopTrial,
  type LoopTrialStart,
} from "../../../lib/cloud-loop-contract";
import { checkRevision, CloudError, requireTeam } from "../access";
import type { CloudSql } from "../database";
import {
  insertAutomationRun,
  readAutomation,
} from "../automation/automation-records";
import {
  runRejected,
  writeAutomationDefinition,
} from "../automation/automations";
import { validateAutomation } from "../automation/automation-validation";
import { heldStepPrefix } from "../../../lib/loop-outputs";

const shownTrials = 10;

function trialOutcome(alias: string): string {
  const tasks = (states: string) =>
    `EXISTS (SELECT 1 FROM jsonb_array_elements(${alias}.steps) trial_step JOIN cloud_runs t ON t.organization_id=${alias}.organization_id
      AND t.id::text=substring(trial_step->>'link' from '^/cloud/tasks/([0-9a-f-]{36})$') WHERE t.state ${states})`;
  return `CASE WHEN ${alias}.state IN ('queued','running','waiting') THEN 'pending'
    WHEN ${alias}.state='skipped' THEN 'skipped'
    WHEN ${alias}.state<>'succeeded' THEN 'failed'
    WHEN ${tasks("NOT IN ('succeeded','failed','canceled','timed_out')")} THEN 'pending'
    WHEN ${tasks("IN ('failed','canceled','timed_out')")} THEN 'failed'
    ELSE 'succeeded' END`;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

export function sameDefinition(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right);
}

function describeChanges(
  current: CloudAutomation,
  candidate: AutomationInput,
): string[] {
  const fields: Array<[string, unknown, unknown]> = [
    ["Name", current.name, candidate.name],
    ["Conditions", current.conditions, candidate.conditions],
    ["Actions", current.actions, candidate.actions],
    ["Runs per day", current.dailyLimit, candidate.dailyLimit],
  ];
  return fields
    .filter(([, before, after]) => !sameDefinition(before, after))
    .map(([label]) => label);
}

export async function startLoopTrial(
  sql: CloudSql,
  actor: CloudActor,
  loopId: string,
  input: LoopTrialStart,
): Promise<{ trialId: string }> {
  const current = await readAutomation(sql, actor, loopId, true);
  checkRevision(current.revision, input.revision);
  const candidate = input.automation;
  if (candidate.teamId !== current.teamId)
    throw new CloudError(
      422,
      "automation_team",
      "An automation stays in its original team.",
    );
  if (!sameDefinition(candidate.trigger, current.trigger))
    throw new CloudError(
      422,
      "trial_trigger",
      "A trial replays recorded runs, so it keeps the automation's trigger.",
    );
  const team = await requireTeam(
    sql,
    actor,
    current.teamId,
    "automations.edit",
  );
  await validateAutomation(sql, actor, team, candidate);
  const changes = describeChanges(current, candidate);
  if (!changes.length)
    throw new CloudError(
      422,
      "trial_unchanged",
      "Change the automation before trying it.",
    );
  const open = await sql.query(
    "SELECT 1 FROM cloud_loop_trials WHERE organization_id=$1 AND loop_id=$2 AND state='running'",
    [actor.organizationId, loopId],
  );
  if (open.rows.length)
    throw new CloudError(
      409,
      "trial_open",
      "Publish or discard the open trial first.",
    );
  const heldOut = (
    await sql.query<{
      id: string;
      trigger: string;
      issueId: string | null;
      payload: Record<string, unknown>;
      triggerVariables: Record<string, unknown>;
    }>(
      `SELECT id,trigger,issue_id AS "issueId",payload,trigger_variables AS "triggerVariables" FROM cloud_automation_runs
      WHERE organization_id=$1 AND automation_id=$2 AND NOT dry_run AND state IN ('succeeded','failed') AND NOT (id=ANY($3::uuid[]))
      ORDER BY created_at DESC,id LIMIT ${maximumTrialRuns}`,
      [actor.organizationId, loopId, input.evidenceRunIds],
    )
  ).rows;
  if (!heldOut.length)
    throw new CloudError(
      422,
      "trial_runs",
      "This automation has no other finished runs to try the change on.",
    );
  const trialId = randomUUID();
  await sql.query(
    `INSERT INTO cloud_loop_trials (organization_id,id,loop_id,base_revision,candidate,reason,expected_effect,changes,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      actor.organizationId,
      trialId,
      loopId,
      current.revision,
      JSON.stringify(candidate),
      input.reason,
      input.expectedEffect,
      changes,
      actor.userId,
    ],
  );
  for (const run of heldOut) {
    const started = await insertAutomationRun(
      sql,
      actor.organizationId,
      { id: loopId, dailyLimit: current.dailyLimit },
      {
        dedupeKey: `trial:${trialId}:${run.id}`,
        trigger: run.trigger,
        issueId: run.issueId,
        actorId: actor.userId,
        depth: 0,
        variables: run.triggerVariables,
        payload: run.payload,
        replayOf: run.id,
        dryRun: true,
        trialId,
      },
    );
    if (!started.id) throw runRejected(started.rejection);
  }
  return { trialId };
}

export async function decideLoopTrial(
  sql: CloudSql,
  actor: CloudActor,
  loopId: string,
  trialId: string,
  publish: boolean,
): Promise<void> {
  const trial = (
    await sql.query<{
      state: string;
      baseRevision: number;
      candidate: AutomationInput;
      reason: string;
      expectedEffect: string;
      pending: boolean;
    }>(
      `SELECT t.state,t.base_revision AS "baseRevision",t.candidate,t.reason,t.expected_effect AS "expectedEffect",
        EXISTS (SELECT 1 FROM cloud_automation_runs r WHERE r.organization_id=t.organization_id AND r.trial_id=t.id AND (${trialOutcome("r")})='pending') AS pending
      FROM cloud_loop_trials t WHERE t.organization_id=$1 AND t.loop_id=$2 AND t.id=$3 FOR UPDATE OF t`,
      [actor.organizationId, loopId, trialId],
    )
  ).rows[0];
  if (!trial) throw new CloudError(404, "not_found", "Trial is unavailable.");
  if (trial.state !== "running")
    throw new CloudError(409, "trial_closed", "This trial already ended.");
  if (!publish) {
    await sql.query(
      `UPDATE cloud_automation_runs SET state='skipped',error='The trial ended.',turn_id=NULL,reserved_cents=0,finished_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE organization_id=$1 AND trial_id=$2 AND state IN ('queued','running','waiting')`,
      [actor.organizationId, trialId],
    );
    await sql.query(
      "UPDATE cloud_loop_trials SET state='discarded',decided_by=$3,decided_at=clock_timestamp() WHERE organization_id=$1 AND id=$2",
      [actor.organizationId, trialId, actor.userId],
    );
    return;
  }
  if (trial.pending)
    throw new CloudError(
      409,
      "trial_running",
      "Wait until every trial run finishes.",
    );
  const current = await readAutomation(sql, actor, loopId, true);
  if (current.revision !== trial.baseRevision)
    throw new CloudError(
      409,
      "revision_conflict",
      "The automation changed after this trial started. Start a new trial.",
    );
  await writeAutomationDefinition(sql, actor, current, trial.candidate, {
    reason: trial.reason,
    expectedEffect: trial.expectedEffect,
  });
  await sql.query(
    `UPDATE cloud_loop_trials t SET state='published',decided_by=$3,decided_at=clock_timestamp(),published_revision=l.revision
    FROM cloud_loops l WHERE t.organization_id=$1 AND t.id=$2 AND l.organization_id=t.organization_id AND l.id=t.loop_id`,
    [actor.organizationId, trialId, actor.userId],
  );
}

export async function readLoopTrials(
  sql: CloudSql,
  organizationId: string,
  loopId: string,
): Promise<LoopTrial[]> {
  return (
    await sql.query<LoopTrial & Record<string, unknown>>(
      `SELECT t.id,t.state,t.published_revision AS "publishedRevision",t.reason,
        t.expected_effect AS "expectedEffect",t.changes,to_char(t.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        cu.display_name AS "createdByName",du.display_name AS "decidedByName",
        COALESCE((SELECT jsonb_agg(jsonb_build_object('runId',r.id,'heldOutRunId',r.replay_of,'issueIdentifier',i.identifier,
          'before',CASE WHEN h.id IS NULL THEN 'skipped' ELSE ${trialOutcome("h")} END,'after',${trialOutcome("r")},
          'heldSteps',(SELECT count(*) FROM jsonb_array_elements(r.steps) trial_step WHERE starts_with(trial_step->>'detail',$3))) ORDER BY r.created_at,r.id)
          FROM cloud_automation_runs r LEFT JOIN cloud_automation_runs h ON h.organization_id=r.organization_id AND h.id=r.replay_of
          LEFT JOIN cloud_issues i ON i.organization_id=r.organization_id AND i.id=r.issue_id
          WHERE r.organization_id=t.organization_id AND r.trial_id=t.id),'[]'::jsonb) AS runs
      FROM cloud_loop_trials t JOIN users cu ON cu.id=t.created_by LEFT JOIN users du ON du.id=t.decided_by
      WHERE t.organization_id=$1 AND t.loop_id=$2 ORDER BY t.created_at DESC,t.id LIMIT ${shownTrials}`,
      [organizationId, loopId, heldStepPrefix],
    )
  ).rows;
}
