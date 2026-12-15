"use client";

import { EmailSettings } from "./email-settings";
import { MimoriiSettings } from "./mimorii-settings";
import { CloudOrganizationAccess, CloudSignInSettings } from "./cloud-auth";
import { OrganizationBranding } from "./organization-branding";
import { RoleSettings } from "./role-settings";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  type CloudAdministration,
  type ManagedMember,
} from "@/lib/cloud-administration-contract";
import type { CloudActorMember } from "@/lib/cloud-contract";
import { canGrantRole } from "@/lib/cloud-permissions";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { PersonAvatar } from "./person-avatar";
import { createCommandSender, formText } from "./api-client";

export type AdministrationSection =
  | "branding"
  | "members"
  | "roles"
  | "sso"
  | "sign-in"
  | "email"
  | "mimorii";

export function CloudSettings({
  data,
  actor,
  section,
}: {
  data: CloudAdministration;
  actor: CloudActorMember;
  section: AdministrationSection;
}) {
  const grantableRoles = data.roles.filter((role) => canGrantRole(actor, role));
  const router = useRouter();
  const sender = useRef(createCommandSender());
  const [member, setMember] = useState<ManagedMember | null>(null);
  const editable = (person: ManagedMember) =>
    grantableRoles.some((role) => role.key === person.role);
  function resetSender() {
    sender.current = createCommandSender();
  }
  return (
    <div className="cloud-settings">
      {section === "branding" && (
        <OrganizationBranding organization={data.organization} />
      )}
      {section === "members" && (
        <section
          className="cloud-settings-section"
          aria-labelledby="members-heading"
        >
          <header>
            <h2 id="members-heading">Members</h2>
          </header>
          <ul className="cloud-member-list">
            {data.members.map((person) => (
              <li key={person.id}>
                <PersonAvatar name={person.name} />
                <div>
                  <strong>{person.name}</strong>
                  <span>{person.email}</span>
                </div>
                <span>{person.active ? person.roleName : "Suspended"}</span>
                {editable(person) && (
                  <Button
                    variant="outline"
                    aria-label={`Edit access for ${person.name}`}
                    onClick={() => {
                      resetSender();
                      setMember(person);
                    }}
                  >
                    Edit access
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {section === "roles" && <RoleSettings roles={data.roles} actor={actor} />}
      {section === "sso" && (
        <CloudOrganizationAccess organizationId={data.organization.id} />
      )}
      {section === "sign-in" && <CloudSignInSettings />}
      {section === "email" && <EmailSettings owner={actor.owner} />}
      {section === "mimorii" && <MimoriiSettings />}
      <FormDialog
        open={member !== null}
        onOpenChange={(open) => {
          if (!open) setMember(null);
        }}
        title={member ? `Access for ${member.name}` : "Member access"}
        submitLabel="Save access"
        onSubmit={async (form) => {
          if (!member) return;
          await sender.current(
            `members/${member.id}`,
            {
              revision: member.revision,
              role: formText(form, "role"),
              active: formText(form, "access") === "active",
              teamIds: form.getAll("teamIds").map(String),
            },
            "PATCH",
          );
          router.refresh();
        }}
      >
        <Field label="Role" htmlFor="member-role">
          <Select id="member-role" name="role" defaultValue={member?.role}>
            {grantableRoles.map((role) => (
              <option key={role.key} value={role.key}>
                {role.name}
              </option>
            ))}
          </Select>
        </Field>
        {data.teams.length > 0 && (
          <fieldset className="cloud-check-grid">
            <legend>Teams</legend>
            {data.teams.map((team) => (
              <label key={team.id}>
                <input
                  type="checkbox"
                  name="teamIds"
                  value={team.id}
                  defaultChecked={member?.teamIds.includes(team.id)}
                />
                {team.name}
              </label>
            ))}
          </fieldset>
        )}
        <Field label="Access" htmlFor="member-access">
          <Select
            id="member-access"
            name="access"
            defaultValue={member?.active ? "active" : "suspended"}
          >
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </Select>
        </Field>
      </FormDialog>
    </div>
  );
}
