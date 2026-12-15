import type { CloudTeamRecord } from "../../lib/cloud-contract";
import { entityLinks, timestamps } from "../pureportal/entities";

export function teamView(origin: string, team: CloudTeamRecord) {
  return {
    id: team.id,
    ...entityLinks(origin, "team", team.id),
    title: team.name,
    ...timestamps(team),
    key: team.key,
    visibility: team.visibility,
    parentId: team.parentId,
    estimateScale: team.estimateScale,
  };
}
