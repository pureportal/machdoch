import type { RunState } from "@machdoch/fleet-protocol/cloud-execution";
import {
  cloudEventType,
  type CloudEventData,
  type CloudEventName,
} from "../../contract/events";
import type { CloudIssue } from "../../lib/cloud-contract";
import type { CloudPermission } from "../../lib/cloud-permissions";
import type { CloudSql } from "./database";

type WebhookSubjectType = "issue" | "task" | "pull_request";

type WebhookAudience = { teamId: string } | { permission: CloudPermission };

const closedStates = new Set<CloudIssue["state"]>(["complete", "canceled"]);
const finishedStates: RunState[] = [
  "succeeded",
  "failed",
  "canceled",
  "timed_out",
];

export async function queueWebhookEvent<N extends CloudEventName>(
  sql: CloudSql,
  event: {
    organizationId: string;
    name: N;
    subject: { type: WebhookSubjectType; id: string; title: string };
    audience: WebhookAudience;
    data: CloudEventData<N>;
  },
): Promise<void> {
  await sql.query(
    `INSERT INTO cloud_webhook_events (organization_id,type,subject_type,subject_id,title,data,team_id,permission)
    SELECT $1::uuid,$2::text,$3::text,$4::uuid,$5::text,$6::jsonb,$7::uuid,$8::text
    WHERE EXISTS (SELECT 1 FROM webhook_subscriptions WHERE tenant_id=$1::uuid::text AND disabled_at IS NULL AND $2::text=ANY(event_types))`,
    [
      event.organizationId,
      cloudEventType(event.name),
      event.subject.type,
      event.subject.id,
      event.subject.title,
      JSON.stringify(event.data),
      "teamId" in event.audience ? event.audience.teamId : null,
      "permission" in event.audience ? event.audience.permission : null,
    ],
  );
}

export async function queueIssueEvents(
  sql: CloudSql,
  organizationId: string,
  issue: CloudIssue,
): Promise<void> {
  const data = {
    issueId: issue.id,
    identifier: issue.identifier,
    teamId: issue.teamId,
    projectId: issue.projectId,
  };
  const subject = {
    type: "issue" as const,
    id: issue.id,
    title: `${issue.identifier} ${issue.title}`,
  };
  const audience = { teamId: issue.teamId };
  if (issue.revision === 1)
    await queueWebhookEvent(sql, {
      organizationId,
      name: "issue.created",
      subject,
      audience,
      data: { ...data, state: issue.state },
    });
  if (!closedStates.has(issue.state)) return;
  const previous = (
    await sql.query<{ state: CloudIssue["state"] }>(
      "SELECT snapshot->>'state' AS state FROM cloud_issue_history WHERE organization_id=$1 AND issue_id=$2 AND revision<$3 ORDER BY revision DESC LIMIT 1",
      [organizationId, issue.id, issue.revision],
    )
  ).rows[0];
  if (previous && closedStates.has(previous.state)) return;
  await queueWebhookEvent(sql, {
    organizationId,
    name: "issue.closed",
    subject,
    audience,
    data: { ...data, state: issue.state as "complete" | "canceled" },
  });
}

export async function queueTaskEvent(
  sql: CloudSql,
  organizationId: string,
  run: {
    id: string;
    teamId: string;
    issueId: string | null;
    profileId: string;
    title: string;
    state: RunState;
  },
): Promise<void> {
  if (
    run.state !== "succeeded" &&
    run.state !== "failed" &&
    run.state !== "timed_out"
  )
    return;
  const finished = (
    await sql.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM cloud_run_events WHERE organization_id=$1 AND run_id=$2 AND state=ANY($3::text[])",
      [organizationId, run.id, finishedStates],
    )
  ).rows[0]!;
  if (finished.count !== 1) return;
  const data = {
    taskId: run.id,
    issueId: run.issueId,
    profileId: run.profileId,
  };
  const common = {
    organizationId,
    subject: { type: "task" as const, id: run.id, title: run.title },
    audience: { teamId: run.teamId },
  };
  if (run.state === "succeeded")
    await queueWebhookEvent(sql, { ...common, name: "task.completed", data });
  else
    await queueWebhookEvent(sql, {
      ...common,
      name: "task.failed",
      data: { ...data, state: run.state },
    });
}
