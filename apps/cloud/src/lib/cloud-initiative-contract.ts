import type { ProjectHealth } from "./cloud-project-update-contract";

export const initiativeStatuses = ["planned", "active", "completed"] as const;
export type InitiativeStatus = (typeof initiativeStatuses)[number];
export const initiativeStatusLabels: Record<InitiativeStatus, string> = {
  planned: "Planned",
  active: "Active",
  completed: "Completed",
};
export interface InitiativeInput {
  name: string;
  description: string;
  status: InitiativeStatus;
  ownerId: string | null;
  targetOn: string | null;
  projectIds: string[];
}
export interface InitiativeUpdate extends InitiativeInput {
  revision: number;
}
export interface CloudInitiative {
  id: string;
  name: string;
  description: string;
  status: InitiativeStatus;
  ownerId: string | null;
  targetOn: string | null;
  revision: number;
  projectIds: string[];
  issues: number;
  completedIssues: number;
  health: ProjectHealth | null;
  createdAt: string;
  updatedAt: string;
}
