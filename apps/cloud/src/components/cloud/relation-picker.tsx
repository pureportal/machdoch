"use client";

import { LoadingState } from "@machdoch/product-ui/loading-state";
import { useEffect, useState } from "react";
import { api, call, type IssueSummary } from "@/api/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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
      <div
        className="grid max-h-64 gap-2 overflow-auto"
        role="radiogroup"
        aria-label="Issue"
      >
        {choices
          .filter((issue) => issue.id !== issueId)
          .map((issue) => (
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
      {loading && <LoadingState label="Loading issues…" compact />}
      {!loading && !error && !choices.some((issue) => issue.id !== issueId) && (
        <p role="status">No issues found.</p>
      )}
      {error && (
        <div>
          <p role="alert" className="cloud-error">
            {error}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setRetry(retry + 1)}
          >
            Retry search
          </Button>
        </div>
      )}
      {nextCursor && !error && (
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => setCursor(nextCursor)}
        >
          More issues
        </Button>
      )}
    </>
  );
}
