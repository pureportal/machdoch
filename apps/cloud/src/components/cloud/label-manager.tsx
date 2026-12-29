"use client";

import { LoadingState } from "@machdoch/product-ui/loading-state";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, call, type CloudLabel } from "@/api/client";
import { labelColors } from "@/lib/cloud-label-contract";
import { Plus } from "lucide-react";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formText } from "./api-client";
import { LabelChip } from "./label-chip";
import { teamLabels } from "./team-labels";

export function LabelManager({
  teamId,
  teamName,
  writable,
}: {
  teamId: string;
  teamName: string;
  writable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [labels, setLabels] = useState<CloudLabel[]>([]);
  const [editing, setEditing] = useState<{ label: CloudLabel | null } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const current = ++sequence.current;
      const result = await teamLabels(teamId, signal);
      if (current === sequence.current && !signal?.aborted) {
        setLabels(result);
        setError("");
      }
    },
    [teamId],
  );
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    void refresh(controller.signal)
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      sequence.current++;
    };
  }, [open, refresh]);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={`${writable ? "Edit" : "View"} ${teamName} labels`}
        onClick={() => setOpen(true)}
      >
        {writable ? "Edit" : "View"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>{teamName} labels</DialogTitle>
          {loading && <LoadingState label="Loading labels…" compact />}
          {error && (
            <p role="alert" className="cloud-error">
              {error}
            </p>
          )}
          {!loading && !error && (
            <div className="cloud-label-list">
              {labels.length === 0 && (
                <p className="text-sm text-muted-foreground">No labels yet.</p>
              )}
              {labels.map((label) =>
                writable ? (
                  <button
                    key={label.id}
                    type="button"
                    aria-label={`Edit label ${label.title}`}
                    data-archived={label.archived ? "" : undefined}
                    onClick={() => setEditing({ label })}
                  >
                    <LabelChip label={label} />
                  </button>
                ) : (
                  <LabelChip key={label.id} label={label} />
                ),
              )}
            </div>
          )}
          {writable && (
            <Button
              variant="outline"
              className="justify-self-start"
              onClick={() => setEditing({ label: null })}
            >
              <Plus />
              New label
            </Button>
          )}
        </DialogContent>
      </Dialog>
      <FormDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        title={editing?.label ? "Edit label" : "New label"}
        submitLabel={editing?.label ? "Save label" : "Create label"}
        onSubmit={async (form) => {
          if (!editing) return;
          const body = {
            title: formText(form, "name"),
            color: formText(form, "color") as CloudLabel["color"],
          };
          if (editing.label)
            await call(
              api.PATCH("/labels/{labelId}", {
                params: { path: { labelId: editing.label.id } },
                body: { ...body, archived: form.get("archived") === "on" },
              }),
            );
          else await call(api.POST("/labels", { body: { ...body, teamId } }));
          await refresh();
        }}
      >
        <Field label="Name" htmlFor={`label-name-${teamId}`}>
          <Input
            name="name"
            id={`label-name-${teamId}`}
            defaultValue={editing?.label?.title ?? ""}
            required
            maxLength={80}
          />
        </Field>
        <Field label="Color" htmlFor={`label-color-${teamId}`}>
          <Select
            name="color"
            id={`label-color-${teamId}`}
            defaultValue={editing?.label?.color ?? "blue"}
          >
            {labelColors.map((color) => (
              <option key={color} value={color}>
                {color[0]!.toUpperCase() + color.slice(1)}
              </option>
            ))}
          </Select>
        </Field>
        {editing?.label && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="archived"
              defaultChecked={editing.label.archived}
            />
            Archived
          </label>
        )}
      </FormDialog>
    </>
  );
}
