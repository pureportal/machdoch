"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { LoaderCircle, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
  GitReviewGuide,
  GitReviewGuideState,
} from "@/lib/cloud-git-contract";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { api, call } from "@/api/client";
import { FormMessage } from "@/components/form-message";
import { LoadPanel } from "@/components/load-panel";
import { ErrorToast } from "./toast";
import { parseAgentModelValue, useAgentModels } from "./use-agent-models";

const pollMs = 3_000;

export interface ReviewGuideHandle {
  state: GitReviewGuideState | null;
  settled: boolean;
  error: string;
  reload: () => void;
  replace: (guide: GitReviewGuide) => void;
}

export function useReviewGuide(
  pullRequestId: string,
  headSha: string,
): ReviewGuideHandle {
  const [state, setState] = useState<GitReviewGuideState | null>(null);
  const [settled, setSettled] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(
    (signal?: AbortSignal) =>
      call(
        api.GET("/pull-requests/{pullRequestId}/review-guide", {
          params: { path: { pullRequestId } },
          signal,
        }),
      )
        .then((value) => {
          if (signal?.aborted) return;
          setState(value);
          setError("");
        })
        .catch((reason: Error) => {
          if (!signal?.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!signal?.aborted) setSettled(true);
        }),
    [pullRequestId],
  );
  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load, headSha]);
  const waiting = state?.guide?.state === "waiting";
  useEffect(() => {
    if (!waiting) return;
    return pollWhileVisible(() => load(), pollMs, { immediate: false });
  }, [waiting, load]);
  const replace = useCallback(
    (guide: GitReviewGuide) =>
      setState((current) => ({ enabled: current?.enabled ?? true, guide })),
    [],
  );
  const reload = useCallback(() => {
    setError("");
    void load();
  }, [load]);
  return { state, settled, error, reload, replace };
}

function GuideRequest({
  pullRequestId,
  failure,
  onStarted,
}: {
  pullRequestId: string;
  failure: string | null;
  onStarted: (guide: GitReviewGuide) => void;
}) {
  const models = useAgentModels(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  if (models.loaded && !models.choices.length)
    return (
      <p className="cloud-pull-request-muted">
        {models.error || "Add an AI provider to generate a walkthrough."}
      </p>
    );
  return (
    <form
      className="cloud-review-guide-request"
      onSubmit={(event) => {
        event.preventDefault();
        const choice = parseAgentModelValue(
          String(new FormData(event.currentTarget).get("model") ?? ""),
        );
        if (!choice) return;
        setPending(true);
        setError("");
        call(
          api.POST("/pull-requests/{pullRequestId}/review-guide", {
            params: { path: { pullRequestId } },
            body: choice,
          }),
        )
          .then(onStarted)
          .catch((reason: Error) => setError(reason.message))
          .finally(() => setPending(false));
      }}
    >
      <Select
        aria-label="Model"
        name="model"
        key={models.preferred}
        defaultValue={models.preferred}
        disabled={!models.loaded || pending}
      >
        {models.choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </Select>
      <Button type="submit" size="sm" disabled={!models.loaded || pending}>
        <Sparkles aria-hidden="true" />
        Generate walkthrough
      </Button>
      <FormMessage>{error || failure}</FormMessage>
    </form>
  );
}

export function PullRequestGuide({
  pullRequestId,
  handle,
}: {
  pullRequestId: string;
  handle: ReviewGuideHandle;
}) {
  const { state, error, reload, replace } = handle;
  if (!state)
    return (
      <LoadPanel label="Loading walkthrough…" error={error} onRetry={reload} />
    );
  return (
    <>
      <ErrorToast message={error} />
      <GuideContent
        pullRequestId={pullRequestId}
        guide={state.guide}
        onStarted={replace}
      />
    </>
  );
}

function GuideContent({
  pullRequestId,
  guide,
  onStarted,
}: {
  pullRequestId: string;
  guide: GitReviewGuide | null;
  onStarted: (guide: GitReviewGuide) => void;
}) {
  if (guide?.state === "waiting")
    return (
      <p className="cloud-review-guide-writing" role="status">
        <LoaderCircle size={14} aria-hidden="true" />
        Writing walkthrough…
      </p>
    );
  if (guide?.state === "ready")
    return (
      <ol className="cloud-review-guide">
        {guide.sections.map((section) => (
          <li key={section.title}>
            <h3>{section.title}</h3>
            <p>{section.purpose}</p>
            <p>
              <strong>Impact</strong> {section.impact}
            </p>
            {section.files.length > 0 && (
              <ul aria-label="Files">
                {section.files.map((file) => (
                  <li key={file}>
                    <code>{file}</code>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    );
  return (
    <GuideRequest
      pullRequestId={pullRequestId}
      failure={guide?.error ?? null}
      onStarted={onStarted}
    />
  );
}
