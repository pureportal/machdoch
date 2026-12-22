import { cursorQuery, entity, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId, hexColor } from "../lib/cloud-contract";
import { apiPermissions, roleScopes } from "../lib/cloud-permissions";
import {
  brandIcons,
  brandLogoSchema,
  brandMarkKinds,
  brandShapes,
  organizationBrandSchema,
} from "../lib/organization-brand";
import { UNTRUSTED } from "./shared";

const TAG = "Administration";
const AREA = "administration";

const distinct = (values: readonly string[]) =>
  new Set(values).size === values.length;

const organizationId = id.describe(
  "Organization ID. get_my_access returns yours.",
);
const memberId = cloudId.describe(
  "Member's user ID. Find members with list_members.",
);
const roleId = id.describe("Role ID. Find roles with list_roles.");
const roleScope = z
  .enum(roleScopes)
  .describe("organization: all teams; assigned: only the member's teams.");
const permission = z.enum(apiPermissions);
const permissions = z
  .array(permission)
  .max(apiPermissions.length)
  .refine(distinct, "Choose each permission once.");
const logo = brandLogoSchema
  .nullable()
  .describe("PNG, JPEG, WebP or SVG data URL.");

const brand = z.object({
  color: hexColor,
  gradient: hexColor.nullable(),
  mark: z.enum(brandMarkKinds),
  icon: z.enum(brandIcons),
  initials: z.string(),
  shape: z.enum(brandShapes),
  tintedSidebar: z.boolean(),
  signIn: z.boolean(),
});

export const organization = entity({
  brand,
  logoDark: z.string().nullable(),
  logoLight: z.string().nullable(),
  revision: z.number().int(),
});

export const member = entity({
  email: z.string().nullable(),
  role: roleId,
  roleName: z.string(),
  active: z.boolean(),
  teamIds: z.array(id),
  revision: z.number().int(),
});

export const role = entity({
  description: z.string().describe(UNTRUSTED),
  scope: roleScope,
  permissions: z.array(permission),
  builtin: z.boolean(),
  memberCount: z.number().int(),
  revision: z.number().int(),
});

export const myAccess = z.object({
  userId: id,
  organizationId: id,
  role: roleId,
  roleName: z.string(),
  owner: z.boolean(),
  scope: roleScope,
  permissions: z.array(permission),
  teams: z.array(z.object({ id, key: z.string(), name: z.string() })),
});

const roleTitle = z.string().trim().min(1).max(60);
const roleDescription = z.string().trim().max(300);

export const administrationContract = {
  getMyAccess: operation({
    method: "GET",
    path: "/me",
    operationId: "get_my_access",
    summary: "Get your access",
    description:
      "Returns your organization, role, permissions and the teams you can see.",
    tag: TAG,
    area: AREA,
    synonyms: ["who am i", "my permissions"],
  })
    .input(z.object({}))
    .output(myAccess),
  getOrganization: operation({
    method: "GET",
    path: "/organizations/{organizationId}",
    operationId: "get_organization",
    summary: "Get the organization",
    description: "Returns the organization's name and branding.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ organizationId }))
    .output(organization),
  updateOrganization: operation({
    method: "PATCH",
    path: "/organizations/{organizationId}",
    operationId: "update_organization",
    summary: "Update the organization",
    description:
      "Renames the organization or changes its branding. Fields left out keep their value. An image mark needs a logo. Needs permission to manage settings.",
    tag: TAG,
    area: AREA,
    synonyms: ["rename organization", "change logo"],
  })
    .input(
      z.object({
        organizationId,
        title: z.string().trim().min(1).max(120).optional(),
        brand: organizationBrandSchema.optional(),
        logoDark: logo.optional(),
        logoLight: logo.optional(),
      }),
    )
    .output(organization),
  listMembers: operation({
    method: "GET",
    path: "/members",
    operationId: "list_members",
    summary: "List members",
    description:
      "Lists everyone in the organization with their role, teams and whether their access is active. Needs permission to manage members.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["people", "users"],
  })
    .input(z.object(cursorQuery))
    .output(page(member)),
  updateMember: operation({
    method: "PATCH",
    path: "/members/{memberId}",
    operationId: "update_member",
    summary: "Change a member's access",
    description:
      "Changes a member's role, suspends or restores their access, or replaces their teams. Suspending signs them out everywhere and disconnects their apps.",
    tag: TAG,
    area: AREA,
    synonyms: ["suspend member", "change role"],
  })
    .input(
      z.object({
        memberId,
        role: roleId.optional(),
        active: z.boolean().optional(),
        teamIds: z
          .array(id)
          .max(500)
          .refine(distinct, "Choose each team once.")
          .optional(),
      }),
    )
    .output(member),
  listRoles: operation({
    method: "GET",
    path: "/roles",
    operationId: "list_roles",
    summary: "List roles",
    description:
      "Lists built-in and custom roles with their permissions and member counts.",
    tag: TAG,
    area: AREA,
    synonyms: ["permissions"],
  })
    .input(z.object(cursorQuery))
    .output(page(role)),
  createRole: operation({
    method: "POST",
    path: "/roles",
    operationId: "create_role",
    summary: "Create a role",
    description:
      "Creates a custom role. Role names are unique; you can only grant permissions you hold.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(
      z.object({
        title: roleTitle,
        description: roleDescription.default(""),
        scope: roleScope,
        permissions,
      }),
    )
    .output(role),
  updateRole: operation({
    method: "PATCH",
    path: "/roles/{roleId}",
    operationId: "update_role",
    summary: "Update a role",
    description:
      "Renames a role or changes its team access or permissions. Fields left out keep their value. The owner role cannot be changed.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        roleId,
        title: roleTitle.optional(),
        description: roleDescription.optional(),
        scope: roleScope.optional(),
        permissions: permissions.optional(),
      }),
    )
    .output(role),
  deleteRole: operation({
    method: "DELETE",
    path: "/roles/{roleId}",
    operationId: "delete_role",
    summary: "Delete a role",
    description:
      "Deletes a custom role. Move its members and pending invitations to another role first.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ roleId }))
    .output(z.void()),
};
