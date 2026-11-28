import type { RevisionRecord } from "@/lib/cloud-revision-contract";
import { centsToDollars } from "@/lib/loop-labels";
import { Timestamp } from "./timestamp";

type RevisionEntry = RevisionRecord & {
  costCents?: number;
  attentionRuns?: number;
};

export function RevisionHistory({ revisions }: { revisions: RevisionEntry[] }) {
  return (
    <ol className="cloud-loop-revisions">
      {revisions.map((revision) => (
        <li key={revision.revision}>
          <span>#{revision.revision}</span>
          <div className="cloud-loop-revision">
            <div className="cloud-loop-revision-facts">
              <Timestamp value={revision.createdAt} />
              {revision.executorChanged && <span>Model changed</span>}
              {revision.finishedRuns > 0 && (
                <span>
                  {revision.succeededRuns} of {revision.finishedRuns} succeeded
                </span>
              )}
              {Boolean(revision.attentionRuns) && (
                <span>{revision.attentionRuns} needed input</span>
              )}
              {Boolean(revision.costCents) && (
                <span>${centsToDollars(revision.costCents!)}</span>
              )}
              {revision.successDropped && (
                <span className="cloud-task-state" data-state="failed">
                  Fewer successes
                </span>
              )}
            </div>
            {revision.reason && <p>{revision.reason}</p>}
            {revision.expectedEffect && (
              <p>Expected: {revision.expectedEffect}</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
