"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CloudTeam, CloudWorkspace } from "@/lib/cloud-contract";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { allPages, api, call, ifMatch } from "@/api/client";
import { formText } from "./api-client";

export function TeamEditor({
  team,
  workspace,
}: {
  team: CloudTeam;
  workspace: CloudWorkspace;
}) {
  const router = useRouter();
  const [memberIds, setMemberIds] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <Button
        variant="outline"
        disabled={pending}
        onClick={() => {
          setPending(true);
          setError("");
          void allPages((cursor) =>
            call(
              api.GET("/teams/{teamId}/members", {
                params: {
                  path: { teamId: team.id },
                  query: { limit: 100, cursor },
                },
              }),
            ),
          )
            .then((members) =>
              setMemberIds(members.map((member) => member.userId)),
            )
            .catch((reason: Error) => setError(reason.message))
            .finally(() => setPending(false));
        }}
      >
        {pending ? "Opening…" : "Edit team"}
      </Button>
      {error && (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      )}
      <FormDialog
        open={memberIds !== null}
        onOpenChange={(open) => {
          if (!open) setMemberIds(null);
        }}
        title="Edit team"
        submitLabel="Save team"
        onSubmit={async (form) => {
          await call(
            api.PATCH("/teams/{teamId}", {
              params: { path: { teamId: team.id } },
              headers: ifMatch(team.revision),
              body: {
                title: formText(form, "name"),
                visibility:
                  formText(form, "visibility") === "private"
                    ? "private"
                    : "organization",
                parentId: formText(form, "parentId") || null,
                memberIds: form.getAll("memberIds").map(String),
              },
            }),
          );
          router.refresh();
        }}
      >
        <Field label="Name" htmlFor={`team-name-${team.id}`}>
          <Input
            id={`team-name-${team.id}`}
            name="name"
            required
            maxLength={120}
            defaultValue={team.name}
          />
        </Field>
        <Field label="Visibility" htmlFor={`team-visibility-${team.id}`}>
          <Select
            id={`team-visibility-${team.id}`}
            name="visibility"
            defaultValue={team.visibility}
          >
            <option value="organization">Organization</option>
            <option value="private">Private</option>
          </Select>
        </Field>
        <Field label="Parent team" htmlFor={`team-parent-${team.id}`}>
          <Select
            id={`team-parent-${team.id}`}
            name="parentId"
            defaultValue={team.parentId ?? ""}
          >
            <option value="">None</option>
            {workspace.teams
              .filter((entry) => entry.id !== team.id)
              .map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
          </Select>
        </Field>
        <fieldset className="cloud-member-picker">
          <legend>Members</legend>
          {workspace.members.map((member) => (
            <label key={member.id}>
              <input
                type="checkbox"
                name="memberIds"
                value={member.id}
                defaultChecked={memberIds?.includes(member.id)}
              />
              <span>{member.name}</span>
            </label>
          ))}
        </fieldset>
      </FormDialog>
    </>
  );
}
