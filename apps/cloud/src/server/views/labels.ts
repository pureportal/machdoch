import type { CloudLabelRecord } from "../../lib/cloud-label-contract";
import { entityLinks, timestamps } from "../pureportal/entities";

export function labelView(origin: string, label: CloudLabelRecord) {
  return {
    id: label.id,
    ...entityLinks(origin, "label", label.id),
    title: label.name,
    ...timestamps(label),
    teamId: label.teamId,
    color: label.color,
    archived: label.archived,
  };
}
