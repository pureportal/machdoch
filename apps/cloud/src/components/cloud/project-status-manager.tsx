"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  projectStatuses,
  type ProjectStatusCategory,
} from "@/lib/cloud-contract";
import type { CloudProjectStatus } from "@/lib/cloud-project-status-contract";
import { projectStatusLabels } from "@/lib/project-status";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formText } from "./api-client";
import { api, call } from "@/api/client";

type Editing =
  | { kind: "create"; category: ProjectStatusCategory }
  | { kind: "rename"; status: CloudProjectStatus }
  | { kind: "delete"; status: CloudProjectStatus };

export function ProjectStatusManager({
  statuses,
  writable,
}: {
  statuses: CloudProjectStatus[];
  writable: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState("");
  async function swap(first: CloudProjectStatus, second: CloudProjectStatus) {
    try {
      await call(
        api.PATCH("/project-statuses/{statusId}", {
          params: { path: { statusId: first.id } },
          body: { position: second.position },
        }),
      );
      await call(
        api.PATCH("/project-statuses/{statusId}", {
          params: { path: { statusId: second.id } },
          body: { position: first.position },
        }),
      );
      setError("");
    } catch (reason) {
      setError((reason as Error).message);
    }
    router.refresh();
  }
  return (
    <div className="cloud-settings">
      {error && (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      )}
      <section className="cloud-settings-section" aria-label="Statuses">
        {projectStatuses.map((category) => {
          const group = statuses.filter(
            (status) => status.category === category,
          );
          const movable = writable && group.length > 1;
          return (
            <div
              key={category}
              className="cloud-status-group"
              role="group"
              aria-label={projectStatusLabels[category]}
            >
              <header>
                <h3>{projectStatusLabels[category]}</h3>
                {writable && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`New ${projectStatusLabels[category]} status`}
                    onClick={() => setEditing({ kind: "create", category })}
                  >
                    <Plus />
                  </Button>
                )}
              </header>
              <ul className="cloud-setting-list">
                {group.map((status, index) => (
                  <li key={status.id}>
                    {writable ? (
                      <button
                        type="button"
                        aria-label={`Rename ${status.name}`}
                        onClick={() => setEditing({ kind: "rename", status })}
                      >
                        <span>{status.name}</span>
                      </button>
                    ) : (
                      <span>{status.name}</span>
                    )}
                    {movable && (
                      <>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Move ${status.name} up`}
                          disabled={index === 0}
                          onClick={() => void swap(status, group[index - 1]!)}
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Move ${status.name} down`}
                          disabled={index === group.length - 1}
                          onClick={() => void swap(status, group[index + 1]!)}
                        >
                          <ArrowDown />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${status.name}`}
                          onClick={() => setEditing({ kind: "delete", status })}
                        >
                          <Trash2 />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>
      <FormDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        title={
          editing?.kind === "create"
            ? `New ${projectStatusLabels[editing.category]} status`
            : editing?.kind === "delete"
              ? `Delete ${editing.status.name}`
              : "Rename status"
        }
        submitLabel={
          editing?.kind === "create"
            ? "Create status"
            : editing?.kind === "delete"
              ? "Delete status"
              : "Save status"
        }
        onSubmit={async (form) => {
          if (!editing) return;
          if (editing.kind === "create")
            await call(
              api.POST("/project-statuses", {
                body: {
                  name: formText(form, "name"),
                  category: editing.category,
                },
              }),
            );
          else if (editing.kind === "rename")
            await call(
              api.PATCH("/project-statuses/{statusId}", {
                params: { path: { statusId: editing.status.id } },
                body: { name: formText(form, "name") },
              }),
            );
          else
            await call(
              api.DELETE("/project-statuses/{statusId}", {
                params: { path: { statusId: editing.status.id } },
                body: { replacementId: formText(form, "replacementId") },
              }),
            );
          router.refresh();
        }}
      >
        {editing?.kind === "delete" ? (
          <Field label="Move projects to" htmlFor="project-status-replacement">
            <Select
              id="project-status-replacement"
              name="replacementId"
              required
            >
              {statuses
                .filter((status) => status.id !== editing.status.id)
                .map((status) => (
                  <option key={status.id} value={status.id}>
                    {status.name}
                  </option>
                ))}
            </Select>
          </Field>
        ) : (
          <Field label="Name" htmlFor="project-status-name">
            <Input
              id="project-status-name"
              name="name"
              required
              maxLength={60}
              defaultValue={
                editing?.kind === "rename" ? editing.status.name : undefined
              }
            />
          </Field>
        )}
      </FormDialog>
    </div>
  );
}
