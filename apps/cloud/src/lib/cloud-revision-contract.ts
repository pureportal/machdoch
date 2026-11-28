import type { RevisionChange } from "@machdoch/fleet-protocol/cloud-execution";

export interface RevisionRecord extends RevisionChange {
  revision: number;
  createdAt: string;
  executorChanged: boolean;
  successDropped: boolean;
  runs: number;
  succeededRuns: number;
  finishedRuns: number;
}
