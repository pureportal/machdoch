"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui/button";
import type { LoopTrial, LoopTrialOutcome } from "@/lib/cloud-loop-contract";
import { api, call } from "@/api/client";
import { IntentLink } from "./intent-link";
import { Timestamp } from "./timestamp";
import { useToast } from "./toast";

const pollMs = 5_000;

const outcomeLabels: Record<LoopTrialOutcome, string> = {
  pending: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  skipped: "Skipped",
};

const outcomeStates: Record<LoopTrialOutcome, string> = {
  pending: "running",
  succeeded: "succeeded",
  failed: "failed",
  skipped: "canceled",
};

function Outcome({ value }: { value: LoopTrialOutcome }) {
  return (
    <span className="cloud-task-state" data-state={outcomeStates[value]}>
      {outcomeLabels[value]}
    </span>
  );
}

function trialState(trial: LoopTrial): string {
  if (trial.state === "published")
    return `Published as #${trial.publishedRevision}`;
  if (trial.state === "discarded") return "Discarded";
  return "Running";
}

export function LoopTrials({
  loopId,
  trials,
  editable,
}: {
  loopId: string;
  trials: LoopTrial[];
  editable: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const replaying = trials.some(
    (trial) =>
      trial.state === "running" &&
      trial.runs.some((run) => run.after === "pending"),
  );
  useEffect(() => {
    if (!replaying) return;
    return pollWhileVisible(async () => router.refresh(), pollMs, {
      immediate: false,
    });
  }, [replaying, router]);

  async function decide(trial: LoopTrial, publish: boolean) {
    await call(
      api.PATCH("/loops/{loopId}/trials/{trialId}", {
        params: { path: { loopId, trialId: trial.id } },
        body: { state: publish ? "published" : "discarded" },
      }),
    );
    router.refresh();
  }

  async function discard(trial: LoopTrial) {
    setPending(true);
    try {
      await decide(trial, false);
    } catch (reason) {
      toast(reason instanceof Error ? reason.message : "Try again.", "error");
    } finally {
      setPending(false);
    }
  }

  if (!trials.length) return null;
  return (
    <section className="cloud-loop-section" aria-labelledby="loop-trials">
      <header>
        <h2 id="loop-trials">Trials</h2>
      </header>
      <ul className="cloud-loop-trials">
        {trials.map((trial) => {
          const running = trial.state === "running";
          const waiting = trial.runs.some((run) => run.after === "pending");
          return (
            <li key={trial.id} data-state={trial.state}>
              <div className="cloud-loop-revision-facts">
                <Timestamp value={trial.createdAt} />
                <span>{trial.createdByName}</span>
                <span>{trial.changes.join(", ")}</span>
                <span
                  className="cloud-task-state"
                  data-state={
                    trial.state === "published"
                      ? "succeeded"
                      : trial.state === "running"
                        ? "running"
                        : "canceled"
                  }
                >
                  {trialState(trial)}
                </span>
              </div>
              <p>{trial.reason}</p>
              {trial.expectedEffect && <p>Expected: {trial.expectedEffect}</p>}
              <table className="cloud-loop-trial-runs">
                <thead>
                  <tr>
                    <th scope="col">Issue</th>
                    <th scope="col">Before</th>
                    <th scope="col">Trial</th>
                    <th scope="col">Held</th>
                  </tr>
                </thead>
                <tbody>
                  {trial.runs.map((run) => (
                    <tr key={run.runId}>
                      <td>
                        {run.issueIdentifier ? (
                          <IntentLink
                            href={`/cloud/issues/${run.issueIdentifier}`}
                          >
                            {run.issueIdentifier}
                          </IntentLink>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <Outcome value={run.before} />
                      </td>
                      <td>
                        <Outcome value={run.after} />
                      </td>
                      <td>{run.heldSteps || ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {running && editable && (
                <div className="cloud-loop-trial-actions">
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => void discard(trial)}
                  >
                    Discard
                  </Button>
                  <ConfirmButton
                    trigger={
                      <Button disabled={pending || waiting}>Publish</Button>
                    }
                    title="Publish these changes?"
                    description="Every later run uses them."
                    actionLabel="Publish"
                    destructive={false}
                    onConfirm={() => decide(trial, true)}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
