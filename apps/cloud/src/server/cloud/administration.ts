import { isDeepStrictEqual } from "node:util";
import type { CloudActor } from "../../lib/cloud-contract";
import type {
  CloudAdministration,
  ManagedMember,
  ManagedOrganization,
  MemberUpdate,
  OrganizationUpdate,
  TeamUpdate,
} from "../../lib/cloud-administration-contract";
import type { CloudPermission } from "../../lib/cloud-permissions";
import {
  accessCan,
  checkRevision,
  CloudError,
  command,
  isoTimestamp,
  recordEvent,
  requireMembership,
  requireRole,
  requireRoleGrant,
  requireTeam,
} from "./access";
import { requireTeamParent } from "./team-hierarchy";
import { readRoles } from "./roles";
import { settingsPermissions } from "../../lib/cloud-sidebar-contract";
import { organizationColumns } from "./branding";
import type { CloudDatabase, CloudSql } from "./database";
import { requirePlanFeature } from "./plans/plan";
import { defaultOrganizationBrand } from "../../lib/organization-brand";

export async function lockAdministration(
  sql: CloudSql,
  actor: CloudActor,
  permission: CloudPermission,
) {
  await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    `administration:${actor.organizationId}`,
  ]);
  return requireMembership(sql, actor, permission);
}

const memberColumns = `u.id,u.display_name AS name,u.email,m.role,r.name AS "roleName",m.active,m.revision,
  COALESCE((SELECT array_agg(tm.team_id ORDER BY tm.team_id) FROM cloud_team_memberships tm WHERE tm.organization_id=m.organization_id AND tm.user_id=m.user_id),'{}') AS "teamIds",
  ${isoTimestamp("m.created_at")} AS "createdAt",${isoTimestamp("m.updated_at")} AS "updatedAt"`;

async function readMembers(
  sql: CloudSql,
  organizationId: string,
  userId: string | null,
): Promise<ManagedMember[]> {
  return (
    await sql.query<ManagedMember & Record<string, unknown>>(
      `SELECT ${memberColumns}
      FROM organization_members m JOIN users u ON u.id=m.user_id JOIN cloud_roles r ON r.organization_id=m.organization_id AND r.key=m.role
      WHERE m.organization_id=$1 AND ($2::uuid IS NULL OR m.user_id=$2) ORDER BY m.active DESC,u.display_name,u.id`,
      [organizationId, userId],
    )
  ).rows;
}

async function readOrganization(
  sql: CloudSql,
  organizationId: string,
): Promise<ManagedOrganization> {
  return (
    await sql.query<ManagedOrganization & Record<string, unknown>>(
      `SELECT ${organizationColumns},${isoTimestamp("created_at")} AS "createdAt",${isoTimestamp("updated_at")} AS "updatedAt"
      FROM organizations WHERE id=$1`,
      [organizationId],
    )
  ).rows[0]!;
}

export class CloudAdministrationService {
  constructor(
    private readonly database: CloudDatabase,
    private readonly revokeApps: (
      userId: string,
      organizationId: string,
    ) => Promise<void>,
  ) {}

  get(actor: CloudActor): Promise<CloudAdministration> {
    return this.database.transaction(async (sql) => {
      const access = await requireMembership(sql, actor);
      const manageMembers = accessCan(access, "members.manage");
      await requireMembership(
        sql,
        actor,
        settingsPermissions.find((permission) =>
          accessCan(access, permission),
        ) ?? "members.manage",
      );
      const organization = await readOrganization(sql, actor.organizationId);
      const members = manageMembers
        ? await readMembers(sql, actor.organizationId, null)
        : [];
      const roles =
        manageMembers || accessCan(access, "roles.manage")
          ? await readRoles(sql, actor.organizationId)
          : [];
      const teams = manageMembers
        ? (
            await sql.query<{ id: string; key: string; name: string }>(
              "SELECT id,key,name FROM cloud_teams WHERE organization_id=$1 ORDER BY name,id",
              [actor.organizationId],
            )
          ).rows
        : [];
      return { organization, members, roles, teams };
    });
  }

  organization(actor: CloudActor): Promise<ManagedOrganization> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      return readOrganization(sql, actor.organizationId);
    });
  }

  members(actor: CloudActor): Promise<ManagedMember[]> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor, "members.manage");
      return readMembers(sql, actor.organizationId, null);
    });
  }

  async member(actor: CloudActor, userId: string): Promise<ManagedMember> {
    const [member] = await this.database.transaction(async (sql) => {
      await requireMembership(sql, actor, "members.manage");
      return readMembers(sql, actor.organizationId, userId);
    });
    if (!member)
      throw new CloudError(404, "not_found", "Member is unavailable.");
    return member;
  }

  updateOrganization(
    actor: CloudActor,
    key: string,
    input: OrganizationUpdate,
  ): Promise<{ id: string }> {
    return this.database.transaction(async (sql) => {
      await lockAdministration(sql, actor, "settings.manage");
      return command(
        sql,
        actor,
        key,
        { kind: "organization.update", input },
        async () => {
          const current = (
            await sql.query<{
              revision: number;
              brand: OrganizationUpdate["brand"];
              logoDark: string | null;
              logoLight: string | null;
            }>(
              'SELECT revision,brand,logo_dark AS "logoDark",logo_light AS "logoLight" FROM organizations WHERE id=$1 FOR UPDATE',
              [actor.organizationId],
            )
          ).rows[0]!;
          checkRevision(current.revision, input.revision);
          const defaultLook = {
            ...defaultOrganizationBrand,
            signIn: current.brand.signIn,
          };
          if (
            current.logoDark !== input.logoDark ||
            current.logoLight !== input.logoLight ||
            ![current.brand, defaultLook].some((brand) =>
              isDeepStrictEqual(brand, input.brand),
            )
          )
            await requirePlanFeature(sql, "branding");
          await sql.query(
            "UPDATE organizations SET name=$2,brand=$3,logo_dark=$4,logo_light=$5,revision=revision+1 WHERE id=$1",
            [
              actor.organizationId,
              input.name,
              JSON.stringify(input.brand),
              input.logoDark,
              input.logoLight,
            ],
          );
          await recordEvent(
            sql,
            actor,
            "organization.changed",
            actor.organizationId,
            input.revision + 1,
            {},
          );
          return { id: actor.organizationId };
        },
      );
    });
  }

  async updateMember(
    actor: CloudActor,
    key: string,
    userId: string,
    input: MemberUpdate,
  ): Promise<{ id: string }> {
    const updated = await this.database.transaction(async (sql) => {
      const access = await lockAdministration(sql, actor, "members.manage");
      return command(
        sql,
        actor,
        key,
        { kind: "member.update", userId, input },
        async () => {
          const target = (
            await sql.query<{
              role: string;
              active: boolean;
              revision: number;
            }>(
              "SELECT role,active,revision FROM organization_members WHERE organization_id=$1 AND user_id=$2 FOR UPDATE",
              [actor.organizationId, userId],
            )
          ).rows[0];
          if (!target)
            throw new CloudError(404, "not_found", "Member is unavailable.");
          checkRevision(target.revision, input.revision);
          await requireRole(sql, actor.organizationId, input.role);
          await requireRoleGrant(
            sql,
            actor.organizationId,
            access.role,
            target.role,
          );
          await requireRoleGrant(
            sql,
            actor.organizationId,
            access.role,
            input.role,
          );
          if (input.teamIds) {
            const teams = await sql.query(
              "SELECT id FROM cloud_teams WHERE organization_id=$1 AND id=ANY($2::uuid[])",
              [actor.organizationId, input.teamIds],
            );
            if (teams.rows.length !== input.teamIds.length)
              throw new CloudError(
                422,
                "team_unavailable",
                "Choose existing teams.",
              );
            await sql.query(
              "DELETE FROM cloud_team_memberships WHERE organization_id=$1 AND user_id=$2 AND NOT team_id=ANY($3::uuid[])",
              [actor.organizationId, userId, input.teamIds],
            );
            await sql.query(
              "INSERT INTO cloud_team_memberships (organization_id,team_id,user_id) SELECT $1,unnest($3::uuid[]),$2 ON CONFLICT DO NOTHING",
              [actor.organizationId, userId, input.teamIds],
            );
          }
          if (
            target.role === "owner" &&
            target.active &&
            (input.role !== "owner" || !input.active)
          ) {
            const owners = await sql.query(
              "SELECT m.user_id FROM organization_members m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.role='owner' AND m.active AND u.status='active' AND m.user_id<>$2",
              [actor.organizationId, userId],
            );
            if (!owners.rows.length)
              throw new CloudError(
                409,
                "last_owner",
                "Assign another owner before changing your access.",
              );
          }
          await sql.query(
            "UPDATE organization_members SET role=$3,active=$4,revision=revision+1 WHERE organization_id=$1 AND user_id=$2",
            [actor.organizationId, userId, input.role, input.active],
          );
          if (!input.active)
            await sql.query(
              "UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL",
              [userId],
            );
          await recordEvent(
            sql,
            actor,
            "member.changed",
            userId,
            input.revision + 1,
            {
              role: input.role,
              active: input.active,
              ...(input.teamIds ? { teamIds: input.teamIds } : {}),
            },
          );
          return { id: userId };
        },
      );
    });
    if (!input.active) await this.revokeApps(userId, actor.organizationId);
    return updated;
  }

  teamMembers(actor: CloudActor, teamId: string): Promise<string[]> {
    return this.database.transaction(async (sql) => {
      await requireTeam(sql, actor, teamId, "teams.manage");
      return (
        await sql.query<{ user_id: string }>(
          `SELECT tm.user_id FROM cloud_team_memberships tm JOIN organization_members m ON m.organization_id=tm.organization_id AND m.user_id=tm.user_id
        WHERE tm.organization_id=$1 AND tm.team_id=$2 AND m.active ORDER BY tm.user_id`,
          [actor.organizationId, teamId],
        )
      ).rows.map((row) => row.user_id);
    });
  }

  updateTeam(
    actor: CloudActor,
    key: string,
    id: string,
    input: TeamUpdate,
  ): Promise<{ id: string }> {
    return this.database.transaction(async (sql) => {
      await lockAdministration(sql, actor, "teams.manage");
      const team = await requireTeam(sql, actor, id, "teams.manage");
      return command(
        sql,
        actor,
        key,
        { kind: "team.update", id, input },
        async () => {
          checkRevision(team.revision, input.revision);
          const members = await sql.query(
            "SELECT m.user_id FROM organization_members m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.user_id=ANY($2::uuid[]) AND m.active AND u.status='active'",
            [actor.organizationId, input.memberIds],
          );
          if (members.rows.length !== input.memberIds.length)
            throw new CloudError(
              422,
              "invalid_member",
              "Choose active members of this organization.",
            );
          await sql.query(
            "DELETE FROM cloud_team_memberships WHERE organization_id=$1 AND team_id=$2 AND NOT user_id=ANY($3::uuid[])",
            [actor.organizationId, id, input.memberIds],
          );
          await sql.query(
            "INSERT INTO cloud_team_memberships (organization_id,team_id,user_id) SELECT $1,$2,unnest($3::uuid[]) ON CONFLICT DO NOTHING",
            [actor.organizationId, id, input.memberIds],
          );
          const parentId =
            input.parentId === undefined ? team.parentId : input.parentId;
          if (parentId && parentId !== team.parentId)
            await requireTeamParent(sql, actor, id, parentId);
          await sql.query(
            "UPDATE cloud_teams SET name=$3,visibility=$4,parent_team_id=$5,revision=revision+1 WHERE organization_id=$1 AND id=$2",
            [actor.organizationId, id, input.name, input.visibility, parentId],
          );
          await recordEvent(
            sql,
            actor,
            "team.changed",
            id,
            input.revision + 1,
            { visibility: input.visibility },
          );
          return { id };
        },
      );
    });
  }
}
