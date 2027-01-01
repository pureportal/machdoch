"use client";

import { useState } from "react";
import {
  ArrowUpRight,
  CircleAlert,
  CircleCheck,
  GitMerge,
  LoaderCircle,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { RunDetail } from "@machdoch/fleet-protocol/cloud-execution";
import { taskOutcome, type OutcomeTone } from "@/lib/task-progress";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { api, call } from "@/api/client";
import { IntentLink } from "./intent-link";
import { useToast } from "./toast";

const icons: Record<OutcomeTone, LucideIcon> = {
  success: CircleCheck,
  progress: LoaderCircle,
  attention: CircleAlert,
  danger: TriangleAlert,
};

export function TaskOutcome({
  run,
  canMerge,
  canPublish,
  onChanged,
}: {
  run: RunDetail;
  canMerge: boolean;
  canPublish: boolean;
  onChanged: () => Promise<void>;
}) {
  const outcome = taskOutcome(run);
  const Icon = icons[outcome.tone];
  const [merging, setMerging] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const toast = useToast();
  const delivery = run.delivery;
  return (
    <section
      className="cloud-task-outcome"
      data-tone={outcome.tone}
      aria-live="polite"
    >
      <Icon className="cloud-task-outcome-icon" size={20} aria-hidden="true" />
      <div className="cloud-task-outcome-text">
        <h2>{outcome.title}</h2>
        {outcome.detail && <p>{outcome.detail}</p>}
      </div>
      <div className="cloud-task-outcome-actions">
        {delivery?.pullRequestId && (
          <Button variant="outline" asChild>
            <IntentLink href={`/cloud/pull-requests/${delivery.pullRequestId}`}>
              Pull request #{delivery.pullRequestNumber}
            </IntentLink>
          </Button>
        )}
        {delivery?.pullRequestUrl && (
          <Button variant="ghost" asChild>
            <a href={delivery.pullRequestUrl} target="_blank" rel="noreferrer">
              Open on{" "}
              {delivery.pullRequestUrl.includes("gitlab") ? "GitLab" : "GitHub"}
              <ArrowUpRight aria-hidden="true" />
            </a>
          </Button>
        )}
        {outcome.actions.includes("merge") && canMerge && (
          <Button onClick={() => setMerging(true)}>
            <GitMerge aria-hidden="true" />
            Merge
          </Button>
        )}
        {outcome.actions.includes("publish") && canPublish && (
          <Button
            disabled={publishing}
            onClick={() => {
              setPublishing(true);
              void call(
                api.POST("/runs/{runId}/publish", {
                  params: { path: { runId: run.id } },
                }),
              )
                .then(onChanged)
                .catch((reason: Error) => toast(reason.message, "error"))
                .finally(() => setPublishing(false));
            }}
          >
            Try again
          </Button>
        )}
      </div>
      <FormDialog
        open={merging}
        onOpenChange={setMerging}
        title="Merge this change"
        submitLabel="Merge"
        pendingLabel="Merging…"
        onSubmit={async () => {
          await call(
            api.POST("/runs/{runId}/merge", {
              params: { path: { runId: run.id } },
            }),
          );
          await onChanged();
        }}
      >
        <p>
          The pull request merges into {delivery?.baseBranch} as soon as its
          repository checks pass.
        </p>
      </FormDialog>
    </section>
  );
}
