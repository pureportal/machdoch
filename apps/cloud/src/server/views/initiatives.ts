import type { CloudInitiative } from "../../lib/cloud-initiative-contract";
import { entityLinks } from "../pureportal/entities";

export function initiativeView(origin: string, initiative: CloudInitiative) {
  return {
    id: initiative.id,
    ...entityLinks(origin, "initiative", initiative.id),
    title: initiative.name,
    createdAt: initiative.createdAt,
    updatedAt: initiative.updatedAt,
    description: initiative.description,
    status: initiative.status,
    ownerId: initiative.ownerId,
    targetOn: initiative.targetOn,
    projectIds: initiative.projectIds,
    issues: initiative.issues,
    completedIssues: initiative.completedIssues,
    health: initiative.health,
    revision: initiative.revision,
  };
}
