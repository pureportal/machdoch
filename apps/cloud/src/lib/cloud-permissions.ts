import type { Scope } from "@pureportal/catalog";

export type PermissionClass = "read" | "write" | "admin";

interface PermissionDefinition {
  group: string;
  label: string;
  class: PermissionClass;
  scope?: Scope;
}

export const permissionCatalog = {
  "issues.edit": {
    group: "Work",
    label: "Create and edit issues",
    class: "write",
  },
  "comments.write": {
    group: "Work",
    label: "Comment on issues",
    class: "write",
  },
  "planning.edit": {
    group: "Work",
    label: "Manage projects, cycles and initiatives",
    class: "write",
  },
  "members.view": {
    group: "Work",
    label: "See all members",
    class: "read",
  },
  "ai.chat": { group: "AI", label: "Use Agent", class: "write" },
  "ai.tasks": {
    group: "AI",
    label: "Start AI tasks",
    class: "write",
    scope: "mcp:execute",
  },
  "automations.edit": {
    group: "AI",
    label: "Create automations and schedules",
    class: "write",
  },
  "git.view": {
    group: "Code",
    label: "See pull requests and repositories",
    class: "read",
  },
  "git.act": {
    group: "Code",
    label: "Merge, review and comment on pull requests",
    class: "write",
  },
  "releases.view": {
    group: "Releases",
    label: "See products and releases",
    class: "read",
  },
  "releases.edit": {
    group: "Releases",
    label: "Create and edit releases",
    class: "write",
  },
  "apps.connect": {
    group: "Apps",
    label: "Connect apps and MCP clients",
    class: "read",
  },
  "teams.view_all": {
    group: "Administration",
    label: "See private teams",
    class: "admin",
  },
  "teams.manage": {
    group: "Administration",
    label: "Manage teams and workflows",
    class: "admin",
  },
  "members.manage": {
    group: "Administration",
    label: "Invite people and manage their access",
    class: "admin",
  },
  "roles.manage": {
    group: "Administration",
    label: "Manage roles",
    class: "admin",
  },
  "settings.manage": {
    group: "Administration",
    label: "Manage organization, sign-in and email settings",
    class: "admin",
  },
  "ai.manage": {
    group: "Administration",
    label: "Manage AI providers and execution profiles",
    class: "admin",
  },
  "git.manage": {
    group: "Administration",
    label: "Manage Git connections",
    class: "admin",
  },
  "releases.manage": {
    group: "Administration",
    label: "Manage products and publishing channels",
    class: "admin",
  },
  "clients.manage": {
    group: "Administration",
    label: "Manage connected clients and devices",
    class: "admin",
  },
  "activity.view_all": {
    group: "Administration",
    label: "See everyone's AI activity",
    class: "admin",
  },
} as const satisfies Record<string, PermissionDefinition>;

export type CloudPermission = keyof typeof permissionCatalog;
export const cloudPermissions = Object.keys(
  permissionCatalog,
) as CloudPermission[];

type SnakeCase<Key extends string> = Key extends `${infer Head}.${infer Tail}`
  ? `${Head}_${Tail}`
  : Key;
export type ApiPermission = SnakeCase<CloudPermission>;

export function apiPermission(permission: CloudPermission): ApiPermission {
  return permission.replace(".", "_") as ApiPermission;
}

export const apiPermissions = cloudPermissions.map(apiPermission) as [
  ApiPermission,
  ...ApiPermission[],
];

const permissionsByApiName = new Map(
  cloudPermissions.map((permission) => [apiPermission(permission), permission]),
);

export function permissionOfApi(permission: ApiPermission): CloudPermission {
  return permissionsByApiName.get(permission)!;
}

export const roleScopes = ["organization", "assigned"] as const;
export type RoleScope = (typeof roleScopes)[number];

export const builtinRoleKeys = [
  "owner",
  "admin",
  "member",
  "viewer",
  "guest",
] as const;
export type BuiltinRoleKey = (typeof builtinRoleKeys)[number];

function permissionsOf(...classes: PermissionClass[]): CloudPermission[] {
  return cloudPermissions.filter((permission) =>
    (classes as string[]).includes(permissionCatalog[permission].class),
  );
}

export const builtinRoles: Record<
  BuiltinRoleKey,
  { name: string; scope: RoleScope; permissions: CloudPermission[] }
> = {
  owner: {
    name: "Owner",
    scope: "organization",
    permissions: [...cloudPermissions],
  },
  admin: {
    name: "Administrator",
    scope: "organization",
    permissions: [...cloudPermissions],
  },
  member: {
    name: "Member",
    scope: "organization",
    permissions: permissionsOf("read", "write"),
  },
  viewer: {
    name: "Viewer",
    scope: "organization",
    permissions: permissionsOf("read"),
  },
  guest: {
    name: "Guest",
    scope: "assigned",
    permissions: ["issues.edit", "comments.write"],
  },
};

export interface PermissionHolder {
  owner: boolean;
  permissions: readonly CloudPermission[];
}

export function holderCan(
  holder: PermissionHolder,
  permission: CloudPermission,
): boolean {
  return holder.owner || holder.permissions.includes(permission);
}

export const ownerGrantedPermissions: readonly CloudPermission[] = [
  "members.manage",
  "roles.manage",
];

export function canGrantPermissions(
  holder: PermissionHolder,
  permissions: readonly CloudPermission[],
): boolean {
  return (
    holder.owner ||
    permissions.every(
      (permission) =>
        !ownerGrantedPermissions.includes(permission) &&
        holder.permissions.includes(permission),
    )
  );
}

export function canGrantRole(
  holder: PermissionHolder,
  role: { key: string; permissions: readonly CloudPermission[] },
): boolean {
  if (holder.owner) return true;
  return (
    role.key !== "owner" &&
    holderCan(holder, "members.manage") &&
    canGrantPermissions(holder, role.permissions)
  );
}

export function canEditRole(
  holder: PermissionHolder,
  role: { key: string; permissions: readonly CloudPermission[] },
): boolean {
  return (
    role.key !== "owner" &&
    holderCan(holder, "roles.manage") &&
    canGrantPermissions(holder, role.permissions)
  );
}

export function isCloudPermission(value: string): value is CloudPermission {
  return Object.hasOwn(permissionCatalog, value);
}

export function permissionScope(permission: CloudPermission): Scope {
  const definition: PermissionDefinition = permissionCatalog[permission];
  return (
    definition.scope ?? (definition.class === "read" ? "mcp:read" : "mcp:write")
  );
}

export function grantableScopes(
  permissions: ReadonlySet<CloudPermission>,
  owner: boolean,
): Scope[] {
  const holds = (permission: CloudPermission) =>
    owner || permissions.has(permission);
  if (!holds("apps.connect")) return [];
  const held = owner
    ? (Object.keys(permissionCatalog) as CloudPermission[])
    : [...permissions];
  return [
    "mcp:read",
    ...(held.some((permission) => permissionScope(permission) === "mcp:write")
      ? (["mcp:write"] as const)
      : []),
    ...(holds("ai.tasks") ? (["mcp:execute"] as const) : []),
  ];
}
