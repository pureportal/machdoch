import type { ProjectStatusCategory } from "./cloud-contract";

export interface CloudProjectStatus {
  id: string;
  name: string;
  category: ProjectStatusCategory;
  position: number;
}

export interface ProjectStatusInput {
  name: string;
  category: ProjectStatusCategory;
}

export interface ProjectStatusUpdate {
  name: string;
  position: number;
}
