import { z } from "zod";
import { cloudId, revision, type CloudMember } from "./cloud-contract";
import type { CloudPermission, RoleScope } from "./cloud-permissions";
import {
  brandLogoSchema,
  organizationBrandSchema,
  type OrganizationBrand,
} from "./organization-brand";

export const organizationUpdateSchema = z
  .strictObject({
    revision,
    name: z.string().trim().min(1).max(120),
    brand: organizationBrandSchema,
    logoDark: brandLogoSchema.nullable(),
    logoLight: brandLogoSchema.nullable(),
  })
  .refine(
    (input) =>
      input.brand.mark !== "image" ||
      input.logoDark !== null ||
      input.logoLight !== null,
    {
      path: ["logoDark"],
      message: "Upload an image or choose another mark.",
    },
  );
export interface RoleInput {
  name: string;
  description: string;
  scope: RoleScope;
  permissions: CloudPermission[];
}
export interface RoleUpdate extends RoleInput {
  revision: number;
}
export interface CloudRoleRecord {
  key: string;
  name: string;
  description: string;
  scope: RoleScope;
  permissions: CloudPermission[];
  builtin: boolean;
  revision: number;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}
export const teamUpdateSchema = z.strictObject({
  revision,
  name: z.string().trim().min(1).max(120),
  visibility: z.enum(["organization", "private"]),
  parentId: cloudId.nullable().optional(),
  memberIds: z
    .array(cloudId)
    .max(1000)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Choose each member once.",
    ),
});
export interface CloudOrganization {
  id: string;
  name: string;
  brand: OrganizationBrand;
  logoDark: string | null;
  logoLight: string | null;
  revision: number;
}
export interface ManagedOrganization extends CloudOrganization {
  createdAt: string;
  updatedAt: string;
}
export interface ManagedMember extends CloudMember {
  email: string | null;
  active: boolean;
  revision: number;
  teamIds: string[];
  createdAt: string;
  updatedAt: string;
}
export interface CloudAdministration {
  organization: ManagedOrganization;
  members: ManagedMember[];
  roles: CloudRoleRecord[];
  teams: { id: string; key: string; name: string }[];
}
export type OrganizationUpdate = z.infer<typeof organizationUpdateSchema>;
export interface MemberUpdate {
  revision: number;
  role: string;
  active: boolean;
  teamIds?: string[];
}
export type TeamUpdate = z.infer<typeof teamUpdateSchema>;
