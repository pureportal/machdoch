import type { SavedView } from "../../lib/cloud-view-contract";
import { entityLinks } from "../pureportal/entities";

export function savedViewView(origin: string, view: SavedView) {
  return {
    id: view.id,
    ...entityLinks(origin, "view", view.id),
    title: view.name,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    description: view.description,
    icon: view.icon,
    scope: view.scope,
    teamId: view.teamId,
    filters: view.filters,
    owned: view.owned,
  };
}
