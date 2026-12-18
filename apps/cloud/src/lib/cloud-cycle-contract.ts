import type { CloudCycle, IssueSnapshot } from "./cloud-contract";

export type CycleCommand =
  | { kind: "start"; revision: number }
  | { kind: "close"; revision: number; carryoverCycleId: string | null };
export interface CycleTotals {
  issues: number;
  points: number;
  completed: number;
  completedPoints: number;
  unestimated: number;
}
export interface CycleBurnupPoint {
  date: string;
  scope: number;
  completed: number;
  scopeIssues: number;
  completedIssues: number;
}
export interface CycleDetail {
  cycle: CloudCycle;
  issues: IssueSnapshot[];
  commitment: IssueSnapshot[];
  statusNames: Record<string, string>;
  totals: CycleTotals;
  committedTotals: CycleTotals;
  carriedIssueIds: string[];
}
