"use client";
import { useEffect, useId, useRef, useState } from "react";
import { api, call, type ScheduleOccurrence } from "@/api/client";
import { Button } from "@/components/ui/button";
import { IntentLink } from "./intent-link";
import { Timestamp } from "./timestamp";

export function ScheduleHistory({ id }: { id: string }) {
  const [open, setOpen] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [items, setItems] = useState<ScheduleOccurrence[]>([]),
    [cursor, setCursor] = useState<string | null>(null);
  const region = useId(),
    controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  function load(append = false) {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setLoading(true);
    setError("");
    void call(
      api.GET("/schedules/{scheduleId}/occurrences", {
        params: {
          path: { scheduleId: id },
          query: {
            limit: 100,
            ...(append && cursor ? { cursor } : {}),
          },
        },
        signal: abort.signal,
      }),
    )
      .then((page) => {
        if (abort.signal.aborted) return;
        setItems((previous) =>
          append ? [...previous, ...page.items] : page.items,
        );
        setCursor(page.nextCursor);
      })
      .catch((reason: Error) => {
        if (!abort.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
  }
  return (
    <>
      <Button
        variant="ghost"
        aria-expanded={open}
        aria-controls={region}
        onClick={() => {
          if (open) {
            controller.current?.abort();
            setOpen(false);
          } else {
            setOpen(true);
            load();
          }
        }}
      >
        History
      </Button>
      {open && (
        <div
          id={region}
          aria-label="Schedule history"
          aria-busy={loading}
          className="grid gap-2 border-t pt-3"
        >
          {!items.length && !loading && !error && <p>No occurrences yet.</p>}
          {items.map((item) => (
            <div
              key={`${item.revision}/${item.at}`}
              className="grid gap-1 text-sm"
            >
              <div className="flex flex-wrap justify-between gap-2">
                <Timestamp value={item.at} />
                {item.runId ? (
                  <IntentLink
                    className="underline"
                    href={`/cloud/tasks/${item.runId}`}
                  >
                    {item.runState?.replaceAll("_", " ") ?? "AI task"}
                  </IntentLink>
                ) : item.issueId ? (
                  <IntentLink
                    className="underline"
                    href={`/cloud/issues/${item.issueId}`}
                  >
                    {item.identifier}
                  </IntentLink>
                ) : (
                  <span>{item.reason ?? "Missed dates skipped"}</span>
                )}
              </div>
              {item.runId && (
                <p className="text-muted-foreground">
                  {item.usedTokens.toLocaleString()} tokens used
                  {item.reservedTokens > 0
                    ? ` · ${item.reservedTokens.toLocaleString()} reserved${["succeeded", "failed", "canceled", "timed_out"].includes(item.runState ?? "") ? " (usage unconfirmed)" : ""}`
                    : ""}
                </p>
              )}
            </div>
          ))}
          {error && <p role="alert">{error}</p>}
          {loading ? (
            <p role="status">Loading…</p>
          ) : (
            (cursor || error) && (
              <Button variant="outline" onClick={() => load(items.length > 0)}>
                {items.length ? "Load earlier" : "Retry history"}
              </Button>
            )
          )}
        </div>
      )}
    </>
  );
}
