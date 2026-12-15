import {
  grantableScopes,
  isCloudPermission,
  type McpScope,
} from "../../lib/cloud-permissions";
import type { CloudDatabase } from "../cloud/database";

export interface ConnectableOrganization {
  id: string;
  name: string;
}

const activeMembership = `FROM cloud_memberships m
  JOIN cloud_users u ON u.id=m.user_id
  JOIN cloud_roles r ON r.organization_id=m.organization_id AND r.key=m.role
  JOIN cloud_organizations o ON o.id=m.organization_id
  WHERE m.user_id::text=$1 AND m.active AND NOT u.disabled`;

export async function connectableOrganizations(
  database: CloudDatabase,
  userId: string,
  organizationId?: string,
): Promise<ConnectableOrganization[]> {
  return (
    await database.pool.query<ConnectableOrganization>(
      `SELECT o.id,o.name ${activeMembership}
       AND (m.role='owner' OR 'apps.connect'=ANY(r.permissions))
       AND ($2::text IS NULL OR m.organization_id::text=$2)
       ORDER BY o.name,o.id`,
      [userId, organizationId ?? null],
    )
  ).rows;
}

export async function memberScopes(
  database: CloudDatabase,
  userId: string,
  organizationId: string,
): Promise<McpScope[]> {
  const row = (
    await database.pool.query<{ role: string; permissions: string[] }>(
      `SELECT m.role,r.permissions ${activeMembership} AND m.organization_id::text=$2`,
      [userId, organizationId],
    )
  ).rows[0];
  if (!row) return [];
  return grantableScopes(
    new Set(row.permissions.filter(isCloudPermission)),
    row.role === "owner",
  );
}
