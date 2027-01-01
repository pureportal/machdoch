"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import { api, call, ifMatch, type Project } from "@/api/client";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { StableText } from "@/components/stable-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { MarkdownTextarea } from "./markdown-textarea";
import { CloudRequestError } from "./api-client";
import { ProjectPlanningFields, type ProjectPlanning } from "./project-fields";
import { useToast } from "./toast";

type ProjectDraft = Pick<Project, "title" | "description"> & ProjectPlanning;
const draftFields = [
  "title",
  "description",
  "status",
  "statusId",
  "updateCadence",
  "leadId",
  "startsOn",
  "targetOn",
] as const satisfies readonly (keyof ProjectDraft)[];

function draftOf(project: Project): ProjectDraft {
  return {
    title: project.title,
    description: project.description,
    status: project.status,
    statusId: project.statusId,
    updateCadence: project.updateCadence,
    leadId: project.leadId,
    startsOn: project.startsOn,
    targetOn: project.targetOn,
  };
}

export function ProjectEditor({
  id,
  members,
  statuses,
}: {
  id: string;
  members: CloudWorkspace["members"];
  statuses: CloudWorkspace["projectStatuses"];
}) {
  const router = useRouter();
  const request = useRef<AbortController | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [draft, setDraft] = useState<ProjectDraft | null>(null);
  const [conflict, setConflict] = useState<Project | null>(null);
  const [pending, setPending] = useState(false);
  const toast = useToast();
  useEffect(() => () => request.current?.abort(), []);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-disabled={pending}
        aria-busy={pending}
        onClick={() => {
          if (request.current) return;
          const controller = new AbortController();
          request.current = controller;
          setPending(true);
          setConflict(null);
          void call(
            api.GET("/projects/{projectId}", {
              params: { path: { projectId: id } },
              signal: controller.signal,
            }),
          )
            .then((value) => {
              if (!controller.signal.aborted) {
                setProject(value);
                setDraft(draftOf(value));
              }
            })
            .catch((reason: Error) => {
              if (!controller.signal.aborted) toast(reason.message, "error");
            })
            .finally(() => {
              if (!controller.signal.aborted) {
                request.current = null;
                setPending(false);
              }
            });
        }}
      >
        <StableText
          value={pending ? "Opening…" : "Edit project"}
          options={["Edit project", "Opening…"]}
        />
      </Button>
      <FormDialog
        open={project !== null}
        onOpenChange={(open) => {
          if (!open) setProject(null);
        }}
        title="Edit project"
        submitLabel="Save project"
        onSubmit={async () => {
          if (!project || !draft) return;
          if (conflict)
            throw new Error("Choose which changes to keep before saving.");
          try {
            await call(
              api.PATCH("/projects/{projectId}", {
                params: { path: { projectId: id } },
                headers: ifMatch(project.revision),
                body: draft,
              }),
            );
          } catch (reason) {
            if (
              reason instanceof CloudRequestError &&
              reason.code === "precondition_failed"
            ) {
              setConflict(
                await call(
                  api.GET("/projects/{projectId}", {
                    params: { path: { projectId: id } },
                  }),
                ),
              );
              throw new Error(
                "This project changed. Review the latest version before saving.",
              );
            }
            throw reason;
          }
          router.refresh();
        }}
      >
        <div className="grid">
          {draft && (
            <div
              className={cn(
                "grid gap-[18px] [grid-area:1/1]",
                conflict && "invisible",
              )}
            >
              <Field label="Name" htmlFor={`project-name-${id}`}>
                <Input
                  id={`project-name-${id}`}
                  name="name"
                  required
                  maxLength={120}
                  value={draft.title}
                  onChange={(event) =>
                    setDraft({ ...draft, title: event.target.value })
                  }
                />
              </Field>
              <Field label="Description" htmlFor={`project-description-${id}`}>
                <MarkdownTextarea
                  id={`project-description-${id}`}
                  name="description"
                  maxLength={20000}
                  value={draft.description}
                  onChange={(event) =>
                    setDraft({ ...draft, description: event.target.value })
                  }
                />
              </Field>
              <ProjectPlanningFields
                idPrefix={`project-${id}`}
                members={members}
                statuses={statuses}
                value={draft}
                onChange={(planning) => setDraft({ ...draft, ...planning })}
              />
            </div>
          )}
          {conflict && project && draft && (
            <section
              aria-label="Latest saved version"
              className="grid min-w-0 content-start gap-3 self-start rounded-lg border p-4 [grid-area:1/1]"
            >
              <h3>Latest saved version</h3>
              <p className="break-words font-medium">{conflict.title}</p>
              <p className="text-sm text-muted-foreground">
                {conflict.statusName}
                {conflict.targetOn ? ` · Target ${conflict.targetOn}` : ""}
              </p>
              {conflict.description && (
                <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words">
                  {conflict.description}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setDraft(draftOf(conflict));
                    setProject(conflict);
                    setConflict(null);
                  }}
                >
                  Use latest
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const latest = draftOf(conflict);
                    const original = draftOf(project);
                    setDraft(
                      Object.fromEntries(
                        draftFields.map((field) => [
                          field,
                          draft[field] === original[field]
                            ? latest[field]
                            : draft[field],
                        ]),
                      ) as ProjectDraft,
                    );
                    setProject(conflict);
                    setConflict(null);
                  }}
                >
                  Keep my changes
                </Button>
              </div>
            </section>
          )}
        </div>
      </FormDialog>
    </>
  );
}
