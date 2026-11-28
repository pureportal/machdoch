import type { RevisionChange } from "@machdoch/fleet-protocol/cloud-execution";
import type { LoopRevision } from "../../../lib/cloud-loop-contract";
import type { CloudSql } from "../database";
import {
  compareExecutorPeriods,
  type RevisionOutcome,
} from "../revision-periods";

const shownRevisions = 50;

export async function recordLoopChange(
  sql: CloudSql,
  organizationId: string,
  loopId: string,
  change: RevisionChange,
): Promise<void> {
  if (!change.reason && !change.expectedEffect) return;
  await sql.query(
    `UPDATE cloud_loop_revisions v SET reason=$3,expected_effect=$4 FROM cloud_loops l
    WHERE l.organization_id=$1 AND l.id=$2 AND v.organization_id=l.organization_id AND v.loop_id=l.id AND v.revision=l.revision`,
    [organizationId, loopId, change.reason, change.expectedEffect],
  );
}

export const revisionActionModels = `(SELECT string_agg(DISTINCT model,',' ORDER BY model) FROM (
    SELECT COALESCE(a->>'providerId','')||':'||(a->>'model') AS model
    FROM jsonb_array_elements(COALESCE(v.snapshot->'automation'->'actions','[]'::jsonb)) AS a
    WHERE COALESCE(a->>'model','')<>'') models)`;

const executorSignature = `concat_ws('|',v.snapshot->'executor'->>'harness',v.snapshot->'executor'->>'model',${revisionActionModels})`;

const revisionOutcomes = `SELECT r.loop_revision AS revision,count(*) FILTER (WHERE r.state<>'skipped')::integer AS runs,
    count(*) FILTER (WHERE r.state='succeeded')::integer AS succeeded,
    count(*) FILTER (WHERE r.state IN ('succeeded','failed'))::integer AS finished,
    COALESCE(sum(r.cost_cents),0)::integer AS cost,
    count(n.automation_run_id)::integer AS attention
  FROM cloud_automation_runs r LEFT JOIN (SELECT DISTINCT automation_run_id FROM cloud_notifications
    WHERE organization_id=$1 AND kind IN ('loop_input','loop_approval')) n ON n.automation_run_id=r.id
  WHERE r.organization_id=$1 AND r.automation_id=$2 AND NOT r.dry_run GROUP BY r.loop_revision
  UNION ALL
  SELECT o.loop_revision,count(*) FILTER (WHERE o.outcome IN ('created','admitted'))::integer,
    count(*) FILTER (WHERE o.outcome='created' OR (o.outcome='admitted' AND cr.state='succeeded'))::integer,
    count(*) FILTER (WHERE o.outcome='created' OR (o.outcome='admitted' AND cr.state IN ('succeeded','failed','canceled','timed_out')))::integer,
    0,0
  FROM cloud_schedule_occurrences o LEFT JOIN cloud_runs cr ON cr.organization_id=o.organization_id AND cr.id=o.run_id
  WHERE o.organization_id=$1 AND o.schedule_id=$2 GROUP BY o.loop_revision`;

export async function readLoopRevisions(
  sql: CloudSql,
  organizationId: string,
  loopId: string,
): Promise<LoopRevision[]> {
  const rows = (
    await sql.query<
      Omit<LoopRevision, "executorChanged" | "successDropped"> &
        RevisionOutcome &
        Record<string, unknown>
    >(
      `SELECT v.revision,to_char(v.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        v.reason,v.expected_effect AS "expectedEffect",${executorSignature} AS executor,
        COALESCE(o.runs,0) AS runs,COALESCE(o.succeeded,0) AS "succeededRuns",COALESCE(o.finished,0) AS "finishedRuns",
        COALESCE(o.cost,0) AS "costCents",COALESCE(o.attention,0) AS "attentionRuns"
      FROM cloud_loop_revisions v LEFT JOIN (${revisionOutcomes}) o ON o.revision=v.revision
      WHERE v.organization_id=$1 AND v.loop_id=$2 ORDER BY v.revision`,
      [organizationId, loopId],
    )
  ).rows;
  return compareExecutorPeriods(rows)
    .slice(-shownRevisions)
    .reverse()
    .map(({ executor: _executor, ...revision }) => revision);
}
