"use client";

import { useEffect, useState } from "react";
import type { CloudIssueSummary } from "@/lib/cloud-contract";
import { api, call } from "@/api/client";

const searchDelayMs = 120;
const minimumLength = 2;
const noIssues: CloudIssueSummary[] = [];

export function useIssueSearch(query: string): {
  issues: CloudIssueSummary[];
  searching: boolean;
} {
  const [result, setResult] = useState<{
    query: string;
    issues: CloudIssueSummary[];
  }>({ query: "", issues: noIssues });
  const text = query.trim();
  const enabled = text.length >= minimumLength;
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const timer = setTimeout(
      () =>
        void call(
          api.GET("/issues", {
            params: { query: { query: text, limit: 12 } },
            signal: abort.signal,
          }),
        )
          .then(({ items }) => setResult({ query: text, issues: items }))
          .catch(() => {
            if (!abort.signal.aborted)
              setResult({ query: text, issues: [...noIssues] });
          }),
      searchDelayMs,
    );
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [enabled, text]);
  return {
    issues: enabled ? result.issues : noIssues,
    searching: enabled && result.query !== text,
  };
}
