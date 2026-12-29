"use client";

import { CircleCheck, CircleSlash, CircleX } from "lucide-react";
import type { CloudAutomationRun } from "@/lib/cloud-automation-contract";
import { actionKinds, triggerLabel } from "./automation-display";
import { IntentLink } from "./intent-link";
import { RelativeTime } from "./relative-time";

export const runStateLabels: Record<CloudAutomationRun["state"], string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Waiting for Agent",
  succeeded: "Succeeded",
  failed: "Failed",
  skipped: "Skipped",
};

const stepIcons = {
  succeeded: CircleCheck,
  failed: CircleX,
  skipped: CircleSlash,
};

export function AutomationRuns({
  runs,
  showAutomation = false,
  onOpen,
}: {
  runs: CloudAutomationRun[];
  showAutomation?: boolean;
  onOpen?: (run: CloudAutomationRun) => void;
}) {
  if (!runs.length)
    return <p className="cloud-automation-muted">No runs yet.</p>;
  return (
    <ol className="cloud-automation-runs">
      {runs.map((run) => (
        <li key={run.id}>
          <div className="cloud-automation-run-heading">
            <span className="cloud-task-state" data-state={run.state}>
              {runStateLabels[run.state]}
            </span>
            {showAutomation && <strong>{run.automationName}</strong>}
            <span>{triggerLabel(run.trigger)}</span>
            {run.issueIdentifier && (
              <IntentLink href={`/cloud/issues/${run.issueIdentifier}`}>
                {run.issueIdentifier}
              </IntentLink>
            )}
            {run.actorName && <span>{run.actorName}</span>}
            {run.trial ? (
              <span>Trial</span>
            ) : (
              run.dryRun && <span>Dry run</span>
            )}
            <span className="cloud-automation-spacer" />
            <RelativeTime value={run.createdAt} />
            {onOpen && (
              <button
                type="button"
                className="cloud-automation-run-link"
                onClick={() => onOpen(run)}
              >
                Details
              </button>
            )}
          </div>
          {run.steps.length > 0 && (
            <ul className="cloud-automation-run-steps">
              {run.steps.map((step, index) => {
                const Icon = stepIcons[step.state];
                const label =
                  actionKinds.find((entry) => entry.kind === step.kind)
                    ?.label ?? step.kind;
                return (
                  <li key={index} data-state={step.state}>
                    <Icon size={13} aria-label={step.state} />
                    <span>{label}</span>
                    <span className="cloud-automation-muted">
                      {step.detail}
                    </span>
                    {step.link && (
                      <IntentLink href={step.link}>Open</IntentLink>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {run.chatId && (
            <IntentLink
              className="cloud-automation-run-link"
              href={`/cloud/chat/${run.chatId}`}
            >
              Open conversation
            </IntentLink>
          )}
          {run.error && run.state !== "failed" && (
            <p className="cloud-automation-muted">{run.error}</p>
          )}
        </li>
      ))}
    </ol>
  );
}
