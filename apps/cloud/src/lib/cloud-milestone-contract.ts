export interface MilestoneInput {
  name: string;
  targetOn: string | null;
}
export interface MilestoneUpdate extends MilestoneInput {
  revision: number;
  completed: boolean;
}

export interface CloudMilestone {
  id: string;
  projectId: string;
  name: string;
  targetOn: string | null;
  completed: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
