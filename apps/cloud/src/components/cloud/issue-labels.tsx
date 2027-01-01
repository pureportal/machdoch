"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CloudIssue } from "@/lib/cloud-contract";
import {
  api,
  call,
  callWithEtag,
  type CloudLabel,
  type IssueLabels,
} from "@/api/client";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CloudRequestError } from "./api-client";
import { IntentLink } from "./intent-link";
import { LabelChip } from "./label-chip";
import { teamLabels } from "./team-labels";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { ErrorToast, useToast } from "./toast";

export interface CurrentLabels {
  labels: IssueLabels["labels"];
  etag: string | null;
}

interface Selection {
  original: CurrentLabels;
  choices: CloudLabel[];
  selected: string[];
}

export function IssueLabels({
  issue,
  initial,
  writable,
}: {
  issue: CloudIssue;
  initial: CurrentLabels;
  writable: boolean;
}) {
  const toast = useToast();
  const [current, setCurrent] = useState(initial);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [conflict, setConflict] = useState<CurrentLabels | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(false);
  const sequence = useRef(0);
  const openingRequest = useRef<AbortController | null>(null);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const serial = ++sequence.current;
      const { value, etag } = await callWithEtag(
        api.GET("/issues/{issueId}/labels", {
          params: { path: { issueId: issue.id } },
          signal,
        }),
      );
      const result = { labels: value.labels, etag };
      if (serial === sequence.current && !signal?.aborted) {
        setCurrent(result);
        setError("");
      }
      return result;
    },
    [issue.id],
  );
  useEffect(() => {
    const controller = new AbortController();
    async function poll() {
      try {
        await refresh(controller.signal);
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (
          reason instanceof CloudRequestError &&
          [401, 403, 404].includes(reason.status)
        ) {
          setCurrent({ labels: [], etag: null });
          setSelection(null);
          openingRequest.current?.abort();
          openingRequest.current = null;
          setOpening(false);
        }
        setError((reason as Error).message);
      }
    }
    const stop = pollWhileVisible(poll, 5000);
    return () => {
      controller.abort();
      openingRequest.current?.abort();
      stop();
      sequence.current++;
    };
  }, [refresh]);
  return (
    <section aria-label="Issue labels" className="cloud-issue-label-list">
      {current.labels.map((label) => (
        <IntentLink
          key={label.id}
          href={`/cloud/issues?teamId=${issue.teamId}&label=${label.id}`}
        >
          <LabelChip label={label} />
        </IntentLink>
      ))}
      {writable && !issue.archived && (
        <Button
          variant="ghost"
          size="icon"
          className="cloud-label-add"
          aria-label="Edit labels"
          aria-disabled={opening}
          aria-busy={opening}
          onClick={() => {
            if (openingRequest.current) return;
            const controller = new AbortController();
            openingRequest.current = controller;
            setOpening(true);
            setConflict(null);
            setQuery("");
            void Promise.all([
              refresh(controller.signal),
              teamLabels(issue.teamId, controller.signal),
            ])
              .then(([original, choices]) => {
                if (!controller.signal.aborted)
                  setSelection({
                    original,
                    choices,
                    selected: original.labels.map((label) => label.id),
                  });
              })
              .catch((reason: Error) => {
                if (!controller.signal.aborted) toast(reason.message, "error");
              })
              .finally(() => {
                if (!controller.signal.aborted) {
                  openingRequest.current = null;
                  setOpening(false);
                }
              });
          }}
        >
          <Plus />
        </Button>
      )}
      <ErrorToast message={error} />
      <FormDialog
        title="Labels"
        submitLabel="Save labels"
        open={selection !== null}
        onOpenChange={(open) => {
          if (!open) setSelection(null);
        }}
        message={
          selection && selection.selected.length >= 30
            ? "Remove a label to select another."
            : ""
        }
        onSubmit={async () => {
          if (!selection) return;
          if (conflict)
            throw new Error("Choose which labels to keep before saving.");
          try {
            await call(
              api.PUT("/issues/{issueId}/labels", {
                params: { path: { issueId: issue.id } },
                headers: selection.original.etag
                  ? { "If-Match": selection.original.etag }
                  : {},
                body: { labelIds: selection.selected },
              }),
            );
          } catch (reason) {
            if (
              reason instanceof CloudRequestError &&
              reason.code === "precondition_failed"
            ) {
              const [latest, choices] = await Promise.all([
                refresh(),
                teamLabels(issue.teamId),
              ]);
              setSelection({ ...selection, choices });
              setConflict(latest);
              throw new Error(
                "The labels changed. Review the latest selection before saving.",
              );
            }
            throw reason;
          }
          await refresh();
        }}
      >
        <div className="grid">
          <div
            className={cn(
              "grid gap-[18px] [grid-area:1/1]",
              conflict && "invisible",
            )}
          >
            <Input
              aria-label="Find labels"
              placeholder="Find labels…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              maxLength={80}
            />
            <div className="grid h-72 content-start gap-2 overflow-auto">
              {selection?.choices
                .filter(
                  (label) =>
                    (!label.archived ||
                      selection.original.labels.some(
                        (assigned) => assigned.id === label.id,
                      )) &&
                    label.title.toLowerCase().includes(query.toLowerCase()),
                )
                .map((label) => (
                  <label className="flex items-center gap-3" key={label.id}>
                    <input
                      type="checkbox"
                      checked={selection.selected.includes(label.id)}
                      disabled={
                        !selection.selected.includes(label.id) &&
                        selection.selected.length >= 30
                      }
                      onChange={(event) =>
                        setSelection({
                          ...selection,
                          selected: event.target.checked
                            ? [...selection.selected, label.id]
                            : selection.selected.filter(
                                (id) => id !== label.id,
                              ),
                        })
                      }
                    />
                    <LabelChip label={label} />
                  </label>
                ))}
              {selection &&
                selection.choices.every((label) => label.archived) &&
                selection.original.labels.length === 0 && (
                  <p>No labels available.</p>
                )}
            </div>
          </div>
          {conflict && selection && (
            <section
              aria-label="Latest labels"
              className="grid content-start gap-3 self-start rounded-lg border p-4 [grid-area:1/1]"
            >
              <h3>Latest labels</h3>
              <div className="flex flex-wrap gap-2">
                {conflict.labels.length ? (
                  conflict.labels.map((label) => (
                    <LabelChip key={label.id} label={label} />
                  ))
                ) : (
                  <span>No labels</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSelection({
                      ...selection,
                      original: conflict,
                      selected: conflict.labels.map((label) => label.id),
                    });
                    setConflict(null);
                  }}
                >
                  Use latest
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const previous = new Set(
                      selection.original.labels.map((label) => label.id),
                    );
                    const removed = new Set(
                      [...previous].filter(
                        (id) => !selection.selected.includes(id),
                      ),
                    );
                    const added = selection.selected.filter(
                      (id) => !previous.has(id),
                    );
                    setSelection({
                      ...selection,
                      original: conflict,
                      selected: [
                        ...new Set([
                          ...conflict.labels
                            .map((label) => label.id)
                            .filter((id) => !removed.has(id)),
                          ...added,
                        ]),
                      ],
                    });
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
    </section>
  );
}
