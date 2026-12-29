"use client";

import { useState } from "react";
import { Check, ChevronDown, Copy, Sparkles, X } from "lucide-react";
import type { CloudIssue, CloudWorkspace } from "@/lib/cloud-contract";
import { api, call, ifMatch, type IssueSummary } from "@/api/client";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formText } from "./api-client";
import { useAgentShell } from "./agent/agent-shell";
import { StateIcon } from "./issue-properties";
import { Kbd } from "./keyboard/kbd";
import { useShortcuts } from "./keyboard/shortcut-provider";
import { PropertyMenu } from "./property-menu";
import { RelationPicker } from "./relation-picker";
import { useToast } from "./toast";

const triagePrompt =
  "Triage this issue. Look for duplicates, suggest priority, assignee and labels, and propose a decision.";

export function TriageActions({
  issue,
  workspace,
  onDecided,
}: {
  issue: Pick<CloudIssue, "id" | "identifier" | "teamId" | "revision">;
  workspace: CloudWorkspace;
  onDecided: (issueId: string, message: string) => void;
}) {
  const toast = useToast();
  const shell = useAgentShell();
  const [pending, setPending] = useState(false);
  const [dialog, setDialog] = useState<"decline" | "duplicate" | null>(null);
  const [original, setOriginal] = useState<IssueSummary | null>(null);
  const statuses =
    workspace.workflows
      .find((workflow) => workflow.teamId === issue.teamId)
      ?.statuses.filter(
        (status) => !status.archived && status.category !== "triage",
      ) ?? [];
  const target = {
    params: { path: { issueId: issue.id } },
    headers: ifMatch(issue.revision),
  };
  const accept = async (statusId: string | null) => {
    const status = statuses.find((entry) => entry.id === statusId) ?? null;
    setPending(true);
    try {
      const result = await call(
        api.POST("/issues/{issueId}/accept", {
          ...target,
          body: {
            status: status && { id: status.id, revision: status.revision },
          },
        }),
      );
      onDecided(issue.id, `${issue.identifier} moved to ${result.statusName}`);
    } catch (reason) {
      toast((reason as Error).message, "error");
    } finally {
      setPending(false);
    }
  };
  useShortcuts(
    pending
      ? []
      : [
          {
            keys: ["1"],
            label: "Accept",
            group: "This page",
            run: () => void accept(null),
          },
          {
            keys: ["2"],
            label: "Mark as duplicate",
            group: "This page",
            run: () => setDialog("duplicate"),
          },
          {
            keys: ["3"],
            label: "Decline",
            group: "This page",
            run: () => setDialog("decline"),
          },
        ],
  );
  return (
    <div className="cloud-triage-actions">
      <div className="cloud-triage-accept">
        <Button size="sm" disabled={pending} onClick={() => void accept(null)}>
          <Check />
          Accept
          <Kbd keys="1" />
        </Button>
        <PropertyMenu
          label="Accept into"
          align="start"
          options={statuses.map((status) => ({
            value: status.id,
            label: status.name,
            icon: <StateIcon state={status.category} />,
          }))}
          onSelect={(value) => void accept(value)}
        >
          <Button size="sm" aria-label="Accept into status" disabled={pending}>
            <ChevronDown />
          </Button>
        </PropertyMenu>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() => setDialog("duplicate")}
      >
        <Copy />
        Duplicate
        <Kbd keys="2" />
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() => setDialog("decline")}
      >
        <X />
        Decline
        <Kbd keys="3" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="cloud-triage-agent"
        onClick={() => shell.openPanel(null, triagePrompt)}
      >
        <Sparkles />
        Ask Agent
      </Button>
      <FormDialog
        open={dialog === "decline"}
        onOpenChange={(open) => setDialog(open ? "decline" : null)}
        title={`Decline ${issue.identifier}`}
        submitLabel="Decline"
        onSubmit={async (form) => {
          await call(
            api.POST("/issues/{issueId}/decline", {
              ...target,
              body: { reason: formText(form, "reason") },
            }),
          );
          setDialog(null);
          onDecided(issue.id, `${issue.identifier} declined`);
        }}
      >
        <Field label="Reason" htmlFor="triage-decline-reason">
          <Textarea
            id="triage-decline-reason"
            name="reason"
            rows={4}
            maxLength={20000}
          />
        </Field>
      </FormDialog>
      <FormDialog
        open={dialog === "duplicate"}
        onOpenChange={(open) => {
          setDialog(open ? "duplicate" : null);
          if (!open) setOriginal(null);
        }}
        title={`Mark ${issue.identifier} as duplicate`}
        submitLabel="Mark as duplicate"
        submitDisabled={!original}
        onSubmit={async () => {
          if (!original) return;
          await call(
            api.POST("/issues/{issueId}/mark-duplicate", {
              ...target,
              body: { duplicateOfId: original.id },
            }),
          );
          setDialog(null);
          onDecided(
            issue.id,
            `${issue.identifier} marked as a duplicate of ${original.identifier}`,
          );
        }}
      >
        {dialog === "duplicate" && (
          <RelationPicker
            issueId={issue.id}
            selected={original}
            onSelect={setOriginal}
          />
        )}
      </FormDialog>
    </div>
  );
}
