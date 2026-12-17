import type { CloudTeam } from "../../lib/cloud-contract";
import type { CloudTeamWorkflow } from "../../lib/cloud-workflow-contract";
import { entityLinks, timestamps } from "../pureportal/entities";

export function teamView(origin: string, team: CloudTeam) {
  return {
    id: team.id,
    ...entityLinks(origin, "team", team.id),
    title: team.name,
    ...timestamps(team),
    key: team.key,
    visibility: team.visibility,
    parentId: team.parentId,
    estimateScale: team.estimateScale,
    revision: team.revision,
  };
}

export function teamWorkflowView(workflow: CloudTeamWorkflow) {
  return {
    teamId: workflow.teamId,
    revision: workflow.revision,
    defaultStatusId: workflow.defaultStatusId,
    statuses: workflow.statuses.map((status) => ({
      id: status.id,
      name: status.name,
      category: status.category,
      archived: status.archived,
      revision: status.revision,
    })),
  };
}
