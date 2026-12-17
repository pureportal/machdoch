import type { CloudOrganization } from "../../lib/cloud-administration-contract";
import {
  cycleColumns,
  issueColumns,
  issueFilterSql,
  issueSummaryColumns,
  projectColumns,
} from "./planning-queries";
import { randomUUID } from "node:crypto";
import { lockExecution } from "./execution/records";
import { queueIssueChangeEvents } from "./automation/automation-events";
import { notifyAssignment, notifyStatusChange } from "./notifications";
import { readTeamWorkflows, resolveIssueStatus } from "./workflow-records";
import type {
  CloudActor,
  CloudCycle,
  CloudIssue,
  CloudIssueSummary,
  CloudMember,
  CloudProject,
  CloudTeam,
  CloudWorkspace,
  CycleInput,
  IssueFilters,
  IssueInput,
  IssueSort,
  IssueUpdate,
  IssueSnapshot,
  TeamInput,
  EstimateCard,
} from "../../lib/cloud-contract";
import { organizationColumns } from "./branding";
import type { CloudDatabase, CloudSql } from "./database";
import type { GitProvider } from "../../lib/git-providers";
import type { CloudPermission } from "../../lib/cloud-permissions";
import {
  accessCan,
  actorMember,
  checkRevision,
  CloudError,
  command,
  recordEvent,
  requireMembership,
  requireTeam,
  teamColumns,
  teamVisibility,
} from "./access";
import { readProjectStatuses } from "./project-statuses";
import { requireTeamParent } from "./team-hierarchy";

export const issueSummaryPageSize = 200;
const issueSummaryOrder: Record<
  IssueSort,
  { expressions: string[]; descending: boolean }
> = {
  priority: {
    expressions: [
      "CASE i.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 WHEN 'low' THEN 3 END",
    ],
    descending: false,
  },
  updated: { expressions: ["i.updated_at"], descending: true },
  created: { expressions: ["i.created_at"], descending: true },
  due: { expressions: ["i.due_on"], descending: false },
  estimate: { expressions: ["i.estimate_points"], descending: true },
  status: {
    expressions: [
      "CASE i.state WHEN 'triage' THEN 0 WHEN 'backlog' THEN 1 WHEN 'ready' THEN 2 WHEN 'active' THEN 3 WHEN 'review' THEN 4 WHEN 'blocked' THEN 5 WHEN 'complete' THEN 6 ELSE 7 END",
    ],
    descending: false,
  },
  title: { expressions: ["lower(i.title)"], descending: false },
  identifier: {
    expressions: [
      "split_part(i.identifier,'-',1)",
      "split_part(i.identifier,'-',2)::integer",
    ],
    descending: false,
  },
};

function issueSummaryOrderBy(sort: IssueSort, reversed: boolean): string {
  const rule = issueSummaryOrder[sort];
  const direction = rule.descending !== reversed ? "DESC" : "ASC";
  return [
    ...rule.expressions.map(
      (expression) => `${expression} ${direction} NULLS LAST`,
    ),
    "i.updated_at DESC",
    "i.id",
  ].join(",");
}

export async function readIssue(
  sql: CloudSql,
  actor: CloudActor,
  id: string,
  permission?: CloudPermission,
): Promise<CloudIssue> {
  const identity = await sql.query<{ team_id: string }>(
    "SELECT team_id FROM cloud_issues WHERE organization_id=$1 AND id=$2",
    [actor.organizationId, id],
  );
  if (!identity.rows[0])
    throw new CloudError(404, "not_found", "Issue is unavailable.");
  await requireTeam(sql, actor, identity.rows[0].team_id, permission);
  const result = await sql.query<CloudIssue & Record<string, unknown>>(
    `SELECT ${issueColumns} FROM cloud_issues i WHERE i.organization_id=$1 AND i.id=$2 FOR ${permission ? "UPDATE" : "SHARE"} OF i`,
    [actor.organizationId, id],
  );
  return result.rows[0]!;
}

export async function recordIssue(
  sql: CloudSql,
  actor: CloudActor,
  issue: CloudIssue,
): Promise<void> {
  await sql.query(
    "INSERT INTO cloud_issue_history (organization_id, issue_id, revision, actor_id, snapshot, status_name, automation) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [
      actor.organizationId,
      issue.id,
      issue.revision,
      actor.userId,
      JSON.stringify(issue),
      issue.statusName,
      actor.automation ?? null,
    ],
  );
  await recordEvent(sql, actor, "issue.changed", issue.id, issue.revision, {
    state: issue.state,
    cycleId: issue.cycleId,
  });
  await queueIssueChangeEvents(sql, actor, issue);
}

export async function createIssueInTransaction(
  sql: CloudSql,
  actor: CloudActor,
  team: CloudTeam,
  input: IssueInput,
): Promise<{ id: string }> {
  const status = await resolveIssueStatus(sql, actor, team.id, input.status);
  const estimate = await validateIssueLinks(sql, actor, team, input);
  const sequence = (
    await sql.query<{ number: number }>(
      "UPDATE cloud_teams SET next_issue_number=next_issue_number+1 WHERE organization_id=$1 AND id=$2 RETURNING next_issue_number-1 AS number",
      [actor.organizationId, input.teamId],
    )
  ).rows[0]!.number;
  const id = randomUUID();
  await sql.query(
    `INSERT INTO cloud_issues (organization_id,id,team_id,identifier,title,description,acceptance_criteria,state,priority,project_id,cycle_id,assignee_id,estimate,estimate_points,estimate_scale_revision,due_on,status_id,milestone_id,ai_assigned,ai_assigned_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,CASE WHEN $19 THEN $20::uuid END)`,
    [
      actor.organizationId,
      id,
      input.teamId,
      `${team.key}-${sequence}`,
      input.title,
      input.description,
      input.acceptanceCriteria,
      status.category,
      input.priority,
      input.projectId,
      input.cycleId,
      input.assigneeId,
      input.estimate,
      estimate,
      team.scaleRevision,
      input.dueOn,
      status.id,
      input.milestoneId,
      input.aiAssigned,
      actor.userId,
    ],
  );
  const issue = await readIssue(sql, actor, id);
  await recordIssue(sql, actor, issue);
  await notifyAssignment(sql, actor, issue, null);
  return { id };
}

async function visibleTeams(
  sql: CloudSql,
  actor: CloudActor,
): Promise<CloudTeam[]> {
  return (
    await sql.query<CloudTeam & Record<string, unknown>>(
      `SELECT ${teamColumns}
      FROM cloud_teams t JOIN organization_members m ON m.organization_id=t.organization_id AND m.user_id=$2 WHERE t.organization_id=$1 AND ${teamVisibility} ORDER BY t.name,t.id FOR SHARE OF t`,
      [actor.organizationId, actor.userId],
    )
  ).rows;
}

export class CloudPlanning {
  constructor(readonly database: CloudDatabase) {}

  teams(actor: CloudActor): Promise<CloudTeam[]> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      return visibleTeams(sql, actor);
    });
  }

  team(actor: CloudActor, teamId: string): Promise<CloudTeam> {
    return this.database.transaction((sql) => requireTeam(sql, actor, teamId));
  }

  workspace(actor: CloudActor): Promise<CloudWorkspace> {
    return this.database.transaction(async (sql) => {
      const access = await requireMembership(sql, actor);
      const organization = (
        await sql.query<CloudOrganization & Record<string, unknown>>(
          `SELECT ${organizationColumns} FROM organizations WHERE id=$1`,
          [actor.organizationId],
        )
      ).rows[0]!;
      const members = (
        await sql.query<CloudMember & Record<string, unknown>>(
          `SELECT u.id, u.display_name AS name, m.role, r.name AS "roleName" FROM organization_members m JOIN users u ON u.id=m.user_id
          JOIN cloud_roles r ON r.organization_id=m.organization_id AND r.key=m.role
          WHERE m.organization_id=$1 AND m.active AND u.status='active' AND ($3 OR m.user_id=$2 OR EXISTS (
            SELECT 1 FROM cloud_team_memberships mine JOIN cloud_team_memberships theirs ON theirs.organization_id=mine.organization_id AND theirs.team_id=mine.team_id
            WHERE mine.organization_id=m.organization_id AND mine.user_id=$2 AND theirs.user_id=m.user_id))
          ORDER BY u.display_name, u.id`,
          [
            actor.organizationId,
            actor.userId,
            accessCan(access, "members.view"),
          ],
        )
      ).rows;
      const teams = await visibleTeams(sql, actor);
      const teamIds = teams.map((team) => team.id);
      const projects = (
        await sql.query<CloudProject & Record<string, unknown>>(
          `SELECT ${projectColumns} FROM cloud_projects WHERE organization_id=$1 AND team_id=ANY($2::uuid[]) ORDER BY name,id`,
          [actor.organizationId, teamIds],
        )
      ).rows;
      const cycles = (
        await sql.query<CloudCycle & Record<string, unknown>>(
          `SELECT ${cycleColumns} FROM cloud_cycles WHERE organization_id=$1 AND team_id=ANY($2::uuid[]) ORDER BY starts_on DESC,id`,
          [actor.organizationId, teamIds],
        )
      ).rows;
      return {
        organization,
        actor: actorMember(
          members.find((member) => member.id === actor.userId)!,
          access,
        ),
        members,
        teams,
        projects,
        projectStatuses: await readProjectStatuses(sql, actor.organizationId),
        cycles,
        workflows: await readTeamWorkflows(sql, actor.organizationId, teamIds),
        gitProviders: accessCan(access, "git.view")
          ? (
              await sql.query<{ provider: GitProvider }>(
                "SELECT DISTINCT provider FROM cloud_git_connections WHERE organization_id=$1 ORDER BY provider",
                [actor.organizationId],
              )
            ).rows.map((row) => row.provider)
          : [],
      };
    });
  }

  createTeam(
    actor: CloudActor,
    commandId: string,
    input: TeamInput,
  ): Promise<{ id: string }> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor, "teams.manage");
      return command(
        sql,
        actor,
        commandId,
        { kind: "team.create", input },
        async () => {
          const id = randomUUID();
          if (input.parentId)
            await requireTeamParent(sql, actor, null, input.parentId);
          await sql.query(
            `INSERT INTO cloud_teams (organization_id,id,name,key,visibility,estimate_scale,parent_team_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [
              actor.organizationId,
              id,
              input.name,
              input.key,
              input.visibility,
              JSON.stringify(input.estimateScale),
              input.parentId ?? null,
            ],
          );
          await sql.query(
            "INSERT INTO cloud_team_memberships (organization_id,team_id,user_id) VALUES ($1,$2,$3)",
            [actor.organizationId, id, actor.userId],
          );
          await recordEvent(sql, actor, "team.created", id, 1, {});
          return { id };
        },
      );
    });
  }

  updateScale(
    actor: CloudActor,
    commandId: string,
    teamId: string,
    expectedRevision: number,
    scale: EstimateCard[],
  ): Promise<{ id: string }> {
    return this.database.transaction(async (sql) => {
      const team = await requireTeam(sql, actor, teamId, "teams.manage");
      return command(
        sql,
        actor,
        commandId,
        { kind: "team.scale", teamId, expectedRevision, scale },
        async () => {
          checkRevision(team.revision, expectedRevision);
          await sql.query(
            "UPDATE cloud_teams SET estimate_scale=$3,scale_revision=scale_revision+1,revision=revision+1 WHERE organization_id=$1 AND id=$2",
            [actor.organizationId, teamId, JSON.stringify(scale)],
          );
          await recordEvent(
            sql,
            actor,
            "team.scale_changed",
            teamId,
            team.revision + 1,
            { scaleRevision: team.scaleRevision + 1 },
          );
          return { id: teamId };
        },
      );
    });
  }

  createCycle(
    actor: CloudActor,
    commandId: string,
    input: CycleInput,
  ): Promise<{ id: string }> {
    return this.database.transaction(async (sql) => {
      await requireTeam(sql, actor, input.teamId, "planning.edit");
      return command(
        sql,
        actor,
        commandId,
        { kind: "cycle.create", input },
        async () => {
          const overlap = await sql.query(
            "SELECT id FROM cloud_cycles WHERE organization_id=$1 AND team_id=$2 AND starts_on < $4::date AND ends_on > $3::date",
            [actor.organizationId, input.teamId, input.startsOn, input.endsOn],
          );
          if (overlap.rows.length)
            throw new CloudError(
              409,
              "cycle_overlap",
              "These dates overlap another cycle. Choose a different date range.",
            );
          const id = randomUUID();
          await sql.query(
            "INSERT INTO cloud_cycles (organization_id,id,team_id,name,starts_on,ends_on,timezone,capacity) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
            [
              actor.organizationId,
              id,
              input.teamId,
              input.name,
              input.startsOn,
              input.endsOn,
              input.timezone,
              input.capacity,
            ],
          );
          await recordEvent(sql, actor, "cycle.created", id, 1, {});
          return { id };
        },
      );
    });
  }

  listIssues(
    actor: CloudActor,
    filters: IssueFilters = {},
  ): Promise<CloudIssue[]> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      const { where, parameters } = issueFilterSql(actor, filters);
      return (
        await sql.query<CloudIssue & Record<string, unknown>>(
          `SELECT ${issueColumns} FROM cloud_issues i
        JOIN cloud_teams t ON t.organization_id=i.organization_id AND t.id=i.team_id
        JOIN organization_members m ON m.organization_id=i.organization_id AND m.user_id=$2
        WHERE ${where} AND ${teamVisibility}
        ORDER BY i.updated_at DESC,i.id LIMIT 100 OFFSET $${parameters.length + 1}`,
          [...parameters, filters.offset ?? 0],
        )
      ).rows;
    });
  }

  listIssueSummaries(
    actor: CloudActor,
    filters: IssueFilters = {},
    limit = issueSummaryPageSize,
  ): Promise<CloudIssueSummary[]> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      const { where, parameters } = issueFilterSql(actor, filters);
      return (
        await sql.query<CloudIssueSummary & Record<string, unknown>>(
          `SELECT ${issueSummaryColumns} FROM cloud_issues i
        JOIN cloud_workflow_statuses s ON s.organization_id=i.organization_id AND s.id=i.status_id
        JOIN cloud_teams t ON t.organization_id=i.organization_id AND t.id=i.team_id
        JOIN organization_members m ON m.organization_id=i.organization_id AND m.user_id=$2
        WHERE ${where} AND ${teamVisibility}
        ORDER BY ${issueSummaryOrderBy(filters.sort ?? "updated", filters.reversed ?? false)} LIMIT $${parameters.length + 1} OFFSET $${parameters.length + 2}`,
          [...parameters, limit, filters.offset ?? 0],
        )
      ).rows;
    });
  }

  getIssue(actor: CloudActor, id: string): Promise<CloudIssue> {
    return this.database.transaction((sql) => readIssue(sql, actor, id));
  }

  findIssue(actor: CloudActor, identifier: string): Promise<CloudIssue | null> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      const match = (
        await sql.query<{ id: string }>(
          `SELECT i.id FROM cloud_issues i JOIN cloud_teams t ON t.organization_id=i.organization_id AND t.id=i.team_id
          JOIN organization_members m ON m.organization_id=i.organization_id AND m.user_id=$2
          WHERE i.organization_id=$1 AND i.identifier=$3 AND ${teamVisibility}`,
          [actor.organizationId, actor.userId, identifier.trim().toUpperCase()],
        )
      ).rows[0];
      return match ? readIssue(sql, actor, match.id) : null;
    });
  }

  createIssue(
    actor: CloudActor,
    commandId: string,
    input: IssueInput,
  ): Promise<{ id: string }> {
    return this.database.transaction(async (sql) => {
      const team = await requireTeam(sql, actor, input.teamId, "issues.edit");
      return command(
        sql,
        actor,
        commandId,
        { kind: "issue.create", input },
        () => createIssueInTransaction(sql, actor, team, input),
      );
    });
  }

  updateIssue(
    actor: CloudActor,
    commandId: string,
    id: string,
    input: IssueUpdate,
  ): Promise<{ id: string }> {
    return this.database.transaction(async (sql) => {
      await lockExecution(sql, actor.organizationId);
      const issue = await readIssue(sql, actor, id, "issues.edit");
      return command(
        sql,
        actor,
        commandId,
        { kind: "issue.update", id, input },
        async () => {
          checkRevision(issue.revision, input.revision);
          const status = await resolveIssueStatus(
            sql,
            actor,
            issue.teamId,
            input.status,
            issue.status.id,
          );
          const team = await requireTeam(
            sql,
            actor,
            issue.teamId,
            "issues.edit",
          );
          const points = await validateIssueLinks(
            sql,
            actor,
            team,
            { ...input, teamId: issue.teamId },
            issue,
          );
          const scaleChanged = issue.estimate !== input.estimate;
          await sql.query(
            `UPDATE cloud_issues SET title=$3,description=$4,acceptance_criteria=$5,state=$6,priority=$7,project_id=$8,cycle_id=$9,assignee_id=$10,
          estimate=$11,estimate_points=$12,estimate_scale_revision=CASE WHEN $13 THEN $14 ELSE estimate_scale_revision END,due_on=$15,archived=$16,status_id=$17,milestone_id=$18,
          ai_assigned=$19,ai_assigned_by=CASE WHEN $19 THEN COALESCE(CASE WHEN ai_assigned THEN ai_assigned_by END,$20::uuid) END,revision=revision+1,updated_at=clock_timestamp()
          WHERE organization_id=$1 AND id=$2`,
            [
              actor.organizationId,
              id,
              input.title,
              input.description,
              input.acceptanceCriteria,
              status.category,
              input.priority,
              input.projectId,
              input.cycleId,
              input.assigneeId,
              input.estimate,
              points,
              scaleChanged,
              team.scaleRevision,
              input.dueOn,
              input.archived,
              status.id,
              input.milestoneId,
              input.aiAssigned,
              actor.userId,
            ],
          );
          const updated = await readIssue(sql, actor, id);
          await recordIssue(sql, actor, updated);
          await notifyAssignment(sql, actor, updated, issue.assigneeId);
          await notifyStatusChange(sql, actor, issue, updated);
          return { id };
        },
      );
    });
  }

  history(
    actor: CloudActor,
    id: string,
  ): Promise<
    {
      revision: number;
      actor: string;
      automated: boolean;
      snapshot: IssueSnapshot;
      statusName: string;
      createdAt: string;
    }[]
  > {
    return this.database.transaction(async (sql) => {
      await readIssue(sql, actor, id);
      return (
        await sql.query<{
          revision: number;
          actor: string;
          automated: boolean;
          snapshot: IssueSnapshot;
          statusName: string;
          createdAt: string;
        }>(
          `SELECT h.revision,COALESCE(h.automation,u.display_name) AS actor,h.automation IS NOT NULL AS automated,h.snapshot,h.status_name AS "statusName",to_char(h.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
        FROM cloud_issue_history h JOIN users u ON u.id=h.actor_id WHERE h.organization_id=$1 AND h.issue_id=$2 ORDER BY h.revision DESC LIMIT 100`,
          [actor.organizationId, id],
        )
      ).rows;
    });
  }
}

export async function validateIssueLinks(
  sql: CloudSql,
  actor: CloudActor,
  team: CloudTeam,
  input: IssueInput,
  previous?: CloudIssue,
): Promise<number | null> {
  if (
    input.milestoneId &&
    !(
      input.projectId &&
      (
        await sql.query(
          "SELECT id FROM cloud_project_milestones WHERE organization_id=$1 AND project_id=$2 AND id=$3",
          [actor.organizationId, input.projectId, input.milestoneId],
        )
      ).rows.length
    )
  )
    throw new CloudError(
      422,
      "invalid_reference",
      "Milestone is unavailable for this project.",
    );
  for (const [table, id, label] of [
    ["cloud_projects", input.projectId, "Project"],
    ["cloud_cycles", input.cycleId, "Cycle"],
  ] as const) {
    if (
      id &&
      !(
        await sql.query(
          `SELECT id FROM ${table} WHERE organization_id=$1 AND team_id=$2 AND id=$3`,
          [actor.organizationId, team.id, id],
        )
      ).rows.length
    )
      throw new CloudError(
        422,
        "invalid_reference",
        `${label} is unavailable for this team.`,
      );
  }
  if (input.aiAssigned && input.assigneeId)
    throw new CloudError(
      422,
      "invalid_assignee",
      "Assign the issue to AI or to a person, not both.",
    );
  if (
    input.aiAssigned &&
    !(
      input.projectId &&
      (
        await sql.query(
          "SELECT 1 FROM cloud_execution_profiles WHERE organization_id=$1 AND project_id=$2 AND enabled LIMIT 1",
          [actor.organizationId, input.projectId],
        )
      ).rows.length
    )
  )
    throw new CloudError(
      422,
      "ai_unavailable",
      "Set up AI for this issue's project before assigning it to AI.",
    );
  if (input.assigneeId) {
    const member = await sql.query(
      `SELECT m.user_id FROM organization_members m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.user_id=$2 AND m.active AND u.status='active'
      AND cloud_team_visible(m.organization_id,$4,$3,m.user_id)`,
      [actor.organizationId, input.assigneeId, team.visibility, team.id],
    );
    if (!member.rows.length)
      throw new CloudError(
        422,
        "invalid_assignee",
        "Choose a member who can access this team.",
      );
  }
  if (input.cycleId && input.cycleId !== previous?.cycleId) {
    const cycle = (
      await sql.query<{ status: string }>(
        "SELECT status FROM cloud_cycles WHERE organization_id=$1 AND id=$2",
        [actor.organizationId, input.cycleId],
      )
    ).rows[0];
    if (cycle?.status === "closed")
      throw new CloudError(
        422,
        "cycle_closed",
        "Choose a cycle that has not been completed.",
      );
  }
  if (previous && previous.estimate === input.estimate)
    return previous.estimatePoints;
  if (input.estimate === null) return null;
  const card = team.estimateScale.find(
    (entry) => entry.label === input.estimate,
  );
  if (!card || card.points === null)
    throw new CloudError(
      422,
      "invalid_estimate",
      "Choose a point-bearing card from the team's estimate scale.",
    );
  return card.points;
}
