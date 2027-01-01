"use client";

import { useEffect, useRef, useState } from "react";
import { api, call, type ScheduleOccurrence } from "@/api/client";
import { StableText } from "@/components/stable-text";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { IntentLink } from "./intent-link";
import { Timestamp } from "./timestamp";
import { useToast } from "./toast";

export function ScheduleHistory({ id }: { id: string }) {
  const toast = useToast();
  const [items, setItems] = useState<ScheduleOccurrence[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  function load(after: string | null) {
    if (loading) return;
    const abort = new AbortController();
    controller.current = abort;
    setLoading(true);
    void call(
      api.GET("/schedules/{scheduleId}/occurrences", {
        params: {
          path: { scheduleId: id },
          query: { limit: 100, ...(after ? { cursor: after } : {}) },
        },
        signal: abort.signal,
      }),
    )
      .then((page) => {
        if (abort.signal.aborted) return;
        setItems((previous) =>
          after && previous ? [...previous, ...page.items] : page.items,
        );
        setCursor(page.nextCursor);
      })
      .catch((reason: Error) => {
        if (!abort.signal.aborted) toast(reason.message, "error");
      })
      .finally(() => setLoading(false));
  }
  return (
    <>
      <Button
        variant="ghost"
        aria-haspopup="dialog"
        aria-busy={loading && !items}
        onClick={() => load(null)}
      >
        History
      </Button>
      <Dialog
        open={items !== null}
        onOpenChange={(open) => {
          if (open) return;
          controller.current?.abort();
          setItems(null);
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Schedule history</DialogTitle>
          {!items?.length && <p>No occurrences yet.</p>}
          {items?.map((item) => (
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
          {cursor && (
            <Button
              variant="outline"
              aria-busy={loading}
              onClick={() => load(cursor)}
            >
              <StableText
                value={loading ? "Loading…" : "Load earlier"}
                options={["Load earlier", "Loading…"]}
              />
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
