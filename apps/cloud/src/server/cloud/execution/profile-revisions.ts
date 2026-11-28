import type { RevisionChange } from "@machdoch/fleet-protocol/cloud-execution";
import type { RevisionRecord } from "../../../lib/cloud-revision-contract";
import type { CloudSql } from "../database";
import {
  compareExecutorPeriods,
  type RevisionOutcome,
} from "../revision-periods";

const shownRevisions = 50;
export const profileChangedStopMessage = "Execution profile changed";

export async function recordProfileChange(
  sql: CloudSql,
  organizationId: string,
  profileId: string,
  change: RevisionChange,
): Promise<void> {
  if (!change.reason && !change.expectedEffect) return;
  await sql.query(
    `UPDATE cloud_execution_profile_revisions v SET reason=$3,expected_effect=$4 FROM cloud_execution_profiles p
    WHERE p.organization_id=$1 AND p.id=$2 AND v.organization_id=p.organization_id AND v.profile_id=p.id AND v.revision=p.revision`,
    [organizationId, profileId, change.reason, change.expectedEffect],
  );
}

export async function readProfileRevisions(
  sql: CloudSql,
  organizationId: string,
  profileId: string,
): Promise<RevisionRecord[]> {
  const rows = (
    await sql.query<
      Omit<RevisionRecord, "executorChanged" | "successDropped"> &
        RevisionOutcome &
        Record<string, unknown>
    >(
      `SELECT v.revision,to_char(v.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        v.reason,v.expected_effect AS "expectedEffect",
        concat_ws('|',v.definition->>'target',v.definition->>'providerId',v.definition->>'agent',v.definition->>'model') AS executor,
        COALESCE(o.runs,0) AS runs,COALESCE(o.succeeded,0) AS "succeededRuns",COALESCE(o.finished,0) AS "finishedRuns"
      FROM cloud_execution_profile_revisions v LEFT JOIN (
        SELECT profile_revision AS revision,count(*)::integer AS runs,
          count(*) FILTER (WHERE state='succeeded')::integer AS succeeded,
          count(*) FILTER (WHERE state IN ('succeeded','failed','timed_out'))::integer AS finished
        FROM cloud_runs WHERE organization_id=$1 AND profile_id=$2 AND trial_run_id IS NULL AND stop_message IS DISTINCT FROM $3
        GROUP BY profile_revision
      ) o ON o.revision=v.revision
      WHERE v.organization_id=$1 AND v.profile_id=$2 ORDER BY v.revision`,
      [organizationId, profileId, profileChangedStopMessage],
    )
  ).rows;
  return compareExecutorPeriods(rows)
    .slice(-shownRevisions)
    .reverse()
    .map(({ executor: _executor, ...revision }) => revision);
}
