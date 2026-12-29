"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CloudRoleRecord } from "@/lib/cloud-administration-contract";
import type { CloudActorMember } from "@/lib/cloud-contract";
import {
  apiPermission,
  canEditRole,
  canGrantPermissions,
  cloudPermissions,
  holderCan,
  isCloudPermission,
  permissionCatalog,
  type RoleScope,
} from "@/lib/cloud-permissions";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api, call, ifMatch } from "@/api/client";
import { formText } from "./api-client";
import { SettingsActions } from "./settings-page";

export const roleScopeLabels: Record<RoleScope, string> = {
  organization: "All teams",
  assigned: "Assigned teams only",
};

const permissionGroups = [
  ...new Set(cloudPermissions.map((key) => permissionCatalog[key].group)),
].map((group) => ({
  group,
  permissions: cloudPermissions.filter(
    (key) => permissionCatalog[key].group === group,
  ),
}));

export function RoleSettings({
  roles,
  actor,
}: {
  roles: CloudRoleRecord[];
  actor: CloudActorMember;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<CloudRoleRecord | "new" | null>(null);
  const [removing, setRemoving] = useState<CloudRoleRecord | null>(null);
  const manage = holderCan(actor, "roles.manage");
  const role = editing === "new" ? null : editing;
  return (
    <>
      {manage && (
        <SettingsActions>
          <Button data-create="" onClick={() => setEditing("new")}>
            Create role
          </Button>
        </SettingsActions>
      )}
      <section className="cloud-settings-section" aria-label="Roles">
        <ul className="cloud-member-list">
          {roles.map((entry) => (
            <li key={entry.key}>
              <div>
                <strong>{entry.name}</strong>
                {entry.description && <span>{entry.description}</span>}
              </div>
              <span>{roleScopeLabels[entry.scope]}</span>
              <span>
                {entry.memberCount === 1
                  ? "1 member"
                  : `${entry.memberCount} members`}
              </span>
              {canEditRole(actor, entry) && (
                <Button
                  variant="outline"
                  aria-label={`Edit role ${entry.name}`}
                  onClick={() => setEditing(entry)}
                >
                  Edit
                </Button>
              )}
              {!entry.builtin && canEditRole(actor, entry) && (
                <Button
                  variant="outline"
                  aria-label={`Delete role ${entry.name}`}
                  onClick={() => setRemoving(entry)}
                >
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <FormDialog
        open={editing !== null}
        onOpenChange={(next) => {
          if (!next) setEditing(null);
        }}
        title={role ? `Edit ${role.name}` : "Create role"}
        submitLabel={role ? "Save role" : "Create role"}
        onSubmit={async (form) => {
          const input = {
            title: formText(form, "name"),
            description: formText(form, "description"),
            scope:
              formText(form, "scope") === "assigned"
                ? ("assigned" as const)
                : ("organization" as const),
            permissions: form
              .getAll("permissions")
              .map(String)
              .filter(isCloudPermission)
              .map(apiPermission),
          };
          if (role)
            await call(
              api.PATCH("/roles/{roleId}", {
                params: { path: { roleId: role.key } },
                body: input,
                headers: ifMatch(role.revision),
              }),
            );
          else await call(api.POST("/roles", { body: input }));
          setEditing(null);
          router.refresh();
        }}
      >
        <Field label="Name" htmlFor="role-name">
          <Input
            id="role-name"
            name="name"
            required
            maxLength={60}
            defaultValue={role?.name}
          />
        </Field>
        <Field label="Description" htmlFor="role-description">
          <Textarea
            id="role-description"
            name="description"
            maxLength={300}
            rows={2}
            className="min-h-16"
            defaultValue={role?.description}
          />
        </Field>
        <Field label="Team access" htmlFor="role-scope">
          <Select
            id="role-scope"
            name="scope"
            defaultValue={role?.scope ?? "organization"}
          >
            {Object.entries(roleScopeLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        {permissionGroups.map(({ group, permissions }) => (
          <fieldset key={group} className="cloud-check-grid">
            <legend>{group}</legend>
            {permissions.map((permission) => (
              <label key={permission}>
                <input
                  type="checkbox"
                  name="permissions"
                  value={permission}
                  disabled={!canGrantPermissions(actor, [permission])}
                  defaultChecked={role?.permissions.includes(permission)}
                />
                {permissionCatalog[permission].label}
              </label>
            ))}
          </fieldset>
        ))}
      </FormDialog>
      <FormDialog
        open={removing !== null}
        onOpenChange={(next) => {
          if (!next) setRemoving(null);
        }}
        title={removing ? `Delete ${removing.name}` : "Delete role"}
        submitLabel="Delete role"
        onSubmit={async () => {
          if (!removing) return;
          await call(
            api.DELETE("/roles/{roleId}", {
              params: { path: { roleId: removing.key } },
              headers: ifMatch(removing.revision),
            }),
          );
          setRemoving(null);
          router.refresh();
        }}
      >
        <p>This role will no longer be available.</p>
      </FormDialog>
    </>
  );
}
