import type { CloudProject } from "../../lib/cloud-contract";
import type { CloudMilestone } from "../../lib/cloud-milestone-contract";
import type { CloudProjectUpdate } from "../../lib/cloud-project-update-contract";
import { entityLinks } from "../pureportal/entities";

export function projectView(origin: string, project: CloudProject) {
  const { name, ...rest } = project;
  return {
    ...rest,
    ...entityLinks(origin, "project", project.id),
    title: name,
  };
}

export function milestoneView(origin: string, milestone: CloudMilestone) {
  const { name, ...rest } = milestone;
  return {
    ...rest,
    ...entityLinks(origin, "milestone", milestone.id),
    title: name,
  };
}

export function projectUpdateView(origin: string, update: CloudProjectUpdate) {
  return {
    ...update,
    ...entityLinks(origin, "project_update", update.id),
    title: update.summary || `Update by ${update.author}`,
    updatedAt: update.createdAt,
  };
}
