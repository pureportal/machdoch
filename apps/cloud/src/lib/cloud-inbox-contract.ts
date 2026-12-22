import type { RunState } from "@machdoch/fleet-protocol/cloud-execution";
import type { CloudIssue } from "./cloud-contract";

export const inboxKinds = [
  "assigned",
  "commented",
  "mentioned",
  "task_finished",
  "status_changed",
  "pull_request",
  "loop_input",
  "loop_approval",
  "loop_message",
  "sla_breached",
  "project_update_due",
  "project_update_drafted",
  "connected_app",
] as const;
export type InboxKind = (typeof inboxKinds)[number];

export type InboxUpdate =
  | { kind: "read"; ids: string[]; read: boolean }
  | { kind: "read-all" }
  | { kind: "dismiss"; ids: string[] };

export interface InboxEntry {
  id: string;
  kind: InboxKind;
  detail: string;
  read: boolean;
  createdAt: string;
  actor: string | null;
  issueId: string | null;
  issueIdentifier: string | null;
  issueTitle: string | null;
  issueState: CloudIssue["state"] | null;
  runId: string | null;
  runTitle: string | null;
  runState: RunState | null;
  automationRunId: string | null;
  loopId: string | null;
  projectId: string | null;
  projectName: string | null;
  connectionId: string | null;
}
