"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  workflowDefinitionSchema,
  type CloudTeamWorkflow,
  type WorkflowDefinition,
  type WorkflowImpact,
} from "@/lib/cloud-workflow-contract";
import { WorkflowStatusList } from "./workflow-status-list";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { api, call, ifMatch } from "@/api/client";
import { cn } from "@/lib/utils";
import { CloudRequestError } from "./api-client";
import { useToast } from "./toast";

function editable(workflow: CloudTeamWorkflow): WorkflowDefinition {
  return {
    revision: workflow.revision,
    defaultStatusId: workflow.defaultStatusId,
    statuses: workflow.statuses.map(({ revision: _, ...status }) => status),
  };
}

function readWorkflow(
  teamId: string,
  signal?: AbortSignal,
): Promise<CloudTeamWorkflow> {
  return call(
    api.GET("/teams/{teamId}/workflow", {
      params: { path: { teamId } },
      ...(signal ? { signal } : {}),
    }),
  );
}

function previewWorkflow(
  teamId: string,
  { revision, ...definition }: WorkflowDefinition,
): Promise<WorkflowImpact> {
  return call(
    api.POST("/teams/{teamId}/workflow-preview", {
      params: { path: { teamId } },
      headers: ifMatch(revision),
      body: definition,
    }),
  );
}

export function WorkflowEditor({ teamId }: { teamId: string }) {
  const [draft, setDraft] = useState<WorkflowDefinition | null>(null);
  const [impact, setImpact] = useState<WorkflowImpact | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [conflict, setConflict] = useState<CloudTeamWorkflow | null>(null);
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  const request = useRef<AbortController | null>(null);
  const existingIds = useRef(new Set<string>());
  const router = useRouter();
  useEffect(() => () => request.current?.abort(), []);
  function change(next: WorkflowDefinition) {
    setDraft(next);
    setImpact(null);
    setConfirmed(false);
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label="Edit statuses"
        aria-busy={opening}
        aria-disabled={opening}
        onClick={() => {
          if (request.current) return;
          const abort = new AbortController();
          request.current = abort;
          setOpening(true);
          void readWorkflow(teamId, abort.signal)
            .then((workflow) => {
              if (abort.signal.aborted) return;
              existingIds.current = new Set(
                workflow.statuses.map((status) => status.id),
              );
              change(editable(workflow));
              setConflict(null);
            })
            .catch((reason: Error) => {
              if (!abort.signal.aborted) toast(reason.message, "error");
            })
            .finally(() => {
              if (!abort.signal.aborted) {
                request.current = null;
                setOpening(false);
              }
            });
        }}
      >
        Edit
      </Button>
      <FormDialog
        open={draft !== null}
        onOpenChange={(open) => {
          if (!open) setDraft(null);
        }}
        title="Team workflow"
        submitLabel="Save workflow"
        submitDisabled={!!conflict || (!!impact && !confirmed)}
        onSubmit={async () => {
          if (!draft) return;
          const parsed = workflowDefinitionSchema.safeParse(draft);
          if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
          const definition = parsed.data;
          try {
            const reviewed =
              impact ?? (await previewWorkflow(teamId, definition));
            if (!impact) {
              setImpact(reviewed);
              const needsReview = !!(
                reviewed.changedIssues || reviewed.pausedSchedules
              );
              setConfirmed(!needsReview);
              if (needsReview)
                throw new Error("Review these changes before saving.");
            }
            const { revision, ...fields } = definition;
            await call(
              api.PATCH("/teams/{teamId}/workflow", {
                params: { path: { teamId } },
                headers: ifMatch(revision),
                body: { ...fields, impactDigest: reviewed.digest },
              }),
            );
            router.refresh();
          } catch (reason) {
            if (
              reason instanceof CloudRequestError &&
              reason.code === "precondition_failed"
            ) {
              setConflict(await readWorkflow(teamId));
              throw new Error(
                "The workflow changed. Reload it before editing.",
              );
            }
            if (
              reason instanceof CloudRequestError &&
              reason.code === "conflict"
            ) {
              const latestImpact = await previewWorkflow(teamId, definition);
              setImpact(latestImpact);
              setConfirmed(
                !latestImpact.changedIssues && !latestImpact.pausedSchedules,
              );
            }
            throw reason;
          }
        }}
      >
        {draft && (
          <div className="grid">
            {conflict && (
              <section
                aria-label="Latest workflow"
                className="grid content-start gap-3 rounded-md border p-3 [grid-area:1/1]"
              >
                <ul>
                  {conflict.statuses
                    .filter((status) => !status.archived)
                    .map((status) => (
                      <li key={status.id}>
                        {status.name} · {status.category}
                      </li>
                    ))}
                </ul>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    existingIds.current = new Set(
                      conflict.statuses.map((status) => status.id),
                    );
                    change(editable(conflict));
                    setConflict(null);
                  }}
                >
                  Reload workflow
                </Button>
              </section>
            )}
            <div
              className={cn(
                "grid content-start gap-[18px] [grid-area:1/1]",
                conflict && "invisible",
              )}
            >
              <WorkflowStatusList
                key={draft.revision}
                draft={draft}
                teamId={teamId}
                existingIds={existingIds.current}
                onChange={change}
              />
              {impact &&
                (impact.changedIssues > 0 || impact.pausedSchedules > 0) && (
                  <section
                    aria-label="Workflow impact"
                    className="grid gap-2 rounded-md border p-3"
                  >
                    {impact.changedIssues > 0 && (
                      <p>
                        {impact.changedIssues}{" "}
                        {impact.changedIssues === 1
                          ? "issue changes"
                          : "issues change"}{" "}
                        category.
                      </p>
                    )}
                    {impact.pausedSchedules > 0 && (
                      <p>
                        {impact.pausedSchedules}{" "}
                        {impact.pausedSchedules === 1
                          ? "schedule pauses"
                          : "schedules pause"}
                        .
                      </p>
                    )}
                    {impact.changedTasks > 0 && (
                      <p>
                        {impact.changedTasks} active{" "}
                        {impact.changedTasks === 1
                          ? "task keeps"
                          : "tasks keep"}{" "}
                        their original instructions.
                      </p>
                    )}
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(event) => setConfirmed(event.target.checked)}
                      />
                      Apply these changes
                    </label>
                  </section>
                )}
            </div>
          </div>
        )}
      </FormDialog>
    </>
  );
}
