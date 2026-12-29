"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CloudIssue, CloudWorkspace } from "@/lib/cloud-contract";
import type { IssueChangeSet } from "@/lib/cloud-issue-changes-contract";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { api, call } from "@/api/client";
import { formText } from "./api-client";
import { draftForTeam, IssueDraftProperties } from "./issue-draft-properties";
import { aiAssignee, noValue } from "./issue-properties";
import { MarkdownTextarea } from "./markdown-textarea";

export interface NewIssueContext {
  teamId?: string;
  projectId?: string;
  cycleId?: string;
  defaults?: Pick<
    IssueChangeSet,
    "status" | "priority" | "assigneeId" | "projectId" | "cycleId"
  >;
  onCreated?: () => Promise<void>;
}

const chosen = (value: string) => (value === noValue ? null : value);

export function IssueCreateDialog({
  workspace,
  teamId,
  projectId,
  cycleId,
  defaults,
  onCreated,
  onClose,
}: NewIssueContext & { workspace: CloudWorkspace; onClose: () => void }) {
  const router = useRouter();
  const [team, setTeam] = useState(teamId ?? workspace.teams[0]?.id ?? "");
  const [draft, setDraft] = useState(() =>
    draftForTeam(workspace, team, {
      status: defaults?.status
        ? JSON.stringify({
            id: defaults.status.id,
            revision: defaults.status.revision,
          })
        : undefined,
      priority: defaults?.priority,
      assigneeId: defaults?.assigneeId ?? undefined,
      projectId: defaults?.projectId ?? projectId,
      cycleId: defaults?.cycleId ?? cycleId,
    }),
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New issue"
      submitLabel="Create issue"
      onSubmit={async (form) => {
        const body = {
          teamId: team,
          title: formText(form, "title"),
          description: formText(form, "description"),
          status: draft.status.startsWith("{")
            ? (JSON.parse(draft.status) as { id: string; revision: number })
            : null,
          priority: draft.priority as CloudIssue["priority"],
          assigneeId:
            draft.assigneeId === aiAssignee ? null : chosen(draft.assigneeId),
          aiAssigned: draft.assigneeId === aiAssignee,
          projectId: chosen(draft.projectId),
          cycleId: chosen(draft.cycleId),
        };
        const result = await call(api.POST("/issues", { body }));
        if (onCreated) await onCreated();
        else {
          router.push(`/cloud/issues/${result.id}`);
          router.refresh();
        }
      }}
    >
      <Field label="Title" htmlFor="issue-title">
        <Input
          id="issue-title"
          name="title"
          maxLength={300}
          required
          autoFocus
          autoComplete="off"
        />
      </Field>
      <Field label="Description" htmlFor="issue-description">
        <MarkdownTextarea
          id="issue-description"
          name="description"
          maxLength={30000}
        />
      </Field>
      {workspace.teams.length > 1 && (
        <Field label="Team" htmlFor="issue-team">
          <Select
            id="issue-team"
            value={team}
            onChange={(event) => {
              setTeam(event.target.value);
              setDraft(draftForTeam(workspace, event.target.value, draft));
            }}
            required
          >
            {workspace.teams.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <IssueDraftProperties
        workspace={workspace}
        teamId={team}
        draft={draft}
        onChange={setDraft}
      />
    </FormDialog>
  );
}
