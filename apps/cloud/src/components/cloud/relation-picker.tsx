"use client";

import { useEffect, useState } from "react";
import { api, call, type IssueSummary } from "@/api/client";
import { LoadPanel } from "@/components/load-panel";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ErrorToast } from "./toast";

export function RelationPicker({
  issueId,
  selected,
  onSelect,
}: {
  issueId: string;
  selected: IssueSummary | null;
  onSelect: (issue: IssueSummary | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string>();
  const [choices, setChoices] = useState<IssueSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void call(
        api.GET("/issues", {
          params: { query: { query: query || undefined, cursor, limit: 100 } },
          signal: abort.signal,
        }),
      )
        .then((page) => {
          if (abort.signal.aborted) return;
          setChoices((previous) =>
            cursor
              ? [
                  ...previous,
                  ...page.items.filter(
                    (issue) => !previous.some((entry) => entry.id === issue.id),
                  ),
                ]
              : page.items,
          );
          setNextCursor(page.nextCursor);
        })
        .catch((reason: Error) => {
          if (!abort.signal.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!abort.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [query, cursor, retry]);
  const visible = choices.filter((issue) => issue.id !== issueId);
  return (
    <>
      <Input
        aria-label="Find issues"
        placeholder="Find issues…"
        value={query}
        maxLength={200}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(undefined);
          setChoices([]);
          setNextCursor(null);
          onSelect(null);
        }}
      />
      <ErrorToast message={visible.length ? error : null} />
      <div className="h-64 overflow-auto" aria-busy={loading}>
        {visible.length > 0 ? (
          <div className="grid gap-2">
            <div className="grid gap-2" role="radiogroup" aria-label="Issue">
              {visible.map((issue) => (
                <label
                  key={issue.id}
                  className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md border p-3"
                >
                  <input
                    type="radio"
                    name="related-issue"
                    value={issue.id}
                    checked={selected?.id === issue.id}
                    onChange={() => onSelect(issue)}
                    className="mt-1"
                  />
                  <span className="min-w-0 break-words">
                    <span className="text-muted-foreground">
                      {issue.identifier}
                    </span>{" "}
                    {issue.title}
                  </span>
                </label>
              ))}
            </div>
            {nextCursor && (
              <Button
                type="button"
                variant="outline"
                disabled={loading}
                onClick={() => {
                  setCursor(nextCursor);
                  setRetry(retry + 1);
                }}
              >
                More issues
              </Button>
            )}
          </div>
        ) : loading || error ? (
          <LoadPanel
            label="Loading issues…"
            error={error}
            onRetry={() => setRetry(retry + 1)}
          />
        ) : (
          <p role="status">No issues found.</p>
        )}
      </div>
    </>
  );
}
