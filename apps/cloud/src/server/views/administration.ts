import type {
  CloudRoleRecord,
  ManagedMember,
  ManagedOrganization,
} from "../../lib/cloud-administration-contract";
import { apiPermission } from "../../lib/cloud-permissions";
import type { CloudAccessSummary } from "../cloud/roles";
import { entityLinks } from "../pureportal/entities";

export function organizationView(
  origin: string,
  organization: ManagedOrganization,
) {
  return {
    id: organization.id,
    ...entityLinks(origin, "organization", organization.id),
    title: organization.name,
    createdAt: organization.createdAt,
    updatedAt: organization.updatedAt,
    brand: organization.brand,
    logoDark: organization.logoDark,
    logoLight: organization.logoLight,
    revision: organization.revision,
  };
}

export function memberView(origin: string, member: ManagedMember) {
  return {
    id: member.id,
    ...entityLinks(origin, "member", member.id),
    title: member.name,
    createdAt: member.createdAt,
    updatedAt: member.updatedAt,
    email: member.email,
    role: member.role,
    roleName: member.roleName,
    active: member.active,
    teamIds: member.teamIds,
    revision: member.revision,
  };
}

export function roleView(origin: string, role: CloudRoleRecord) {
  return {
    id: role.key,
    ...entityLinks(origin, "role", role.key),
    title: role.name,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
    description: role.description,
    scope: role.scope,
    permissions: role.permissions.map(apiPermission),
    builtin: role.builtin,
    memberCount: role.memberCount,
    revision: role.revision,
  };
}

export function myAccessView(
  actor: { userId: string; organizationId: string },
  access: CloudAccessSummary,
) {
  return {
    userId: actor.userId,
    organizationId: actor.organizationId,
    role: access.role,
    roleName: access.roleName,
    owner: access.owner,
    scope: access.scope,
    permissions: access.permissions.map(({ key }) => apiPermission(key)),
    teams: access.teams,
  };
}
