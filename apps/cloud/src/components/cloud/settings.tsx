"use client";

import { EmailSettings } from "./email-settings";
import { MimoriiSettings } from "./mimorii-settings";
import {
  CloudOrganizationAccess,
  CloudOrganizationConnectedApps,
  CloudSignInSettings,
} from "./cloud-auth";
import { OrganizationBranding } from "./organization-branding";
import { RoleSettings } from "./role-settings";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  type CloudAdministration,
  type ManagedMember,
} from "@/lib/cloud-administration-contract";
import type { CloudActorMember } from "@/lib/cloud-contract";
import type { CloudWorkspacePlan } from "@/lib/cloud-plan-contract";
import { canGrantRole } from "@/lib/cloud-permissions";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { PersonAvatar } from "./person-avatar";
import { api, call, ifMatch } from "@/api/client";
import { formText } from "./api-client";

export type AdministrationSection =
  | "branding"
  | "members"
  | "roles"
  | "sso"
  | "organization-apps"
  | "sign-in"
  | "email"
  | "mimorii";

export function CloudSettings({
  data,
  actor,
  plan,
  section,
}: {
  data: CloudAdministration;
  actor: CloudActorMember;
  plan: CloudWorkspacePlan;
  section: AdministrationSection;
}) {
  const grantableRoles = data.roles.filter((role) => canGrantRole(actor, role));
  const router = useRouter();
  const [member, setMember] = useState<ManagedMember | null>(null);
  const editable = (person: ManagedMember) =>
    grantableRoles.some((role) => role.key === person.role);
  return (
    <div className="cloud-settings">
      {section === "branding" && (
        <OrganizationBranding
          organization={data.organization}
          actor={actor}
          customizable={plan.features.includes("branding")}
        />
      )}
      {section === "members" && (
        <section className="cloud-settings-section" aria-label="Members">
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
                    size="sm"
                    variant="outline"
                    aria-label={`Edit access for ${person.name}`}
                    onClick={() => setMember(person)}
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
      {section === "organization-apps" && (
        <section
          className="cloud-settings-section"
          aria-labelledby="organization-apps-heading"
        >
          <header>
            <h2 id="organization-apps-heading">Connected apps</h2>
          </header>
          <CloudOrganizationConnectedApps
            organizationId={data.organization.id}
          />
        </section>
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
          await call(
            api.PATCH("/members/{memberId}", {
              params: { path: { memberId: member.id } },
              body: {
                role: formText(form, "role"),
                active: formText(form, "access") === "active",
                teamIds: form.getAll("teamIds").map(String),
              },
              headers: ifMatch(member.revision),
            }),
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
