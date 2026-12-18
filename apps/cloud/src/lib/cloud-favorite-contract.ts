export const favoriteKinds = ["issue", "project", "cycle", "view"] as const;
export type FavoriteKind = (typeof favoriteKinds)[number];
export interface FavoriteInput {
  kind: FavoriteKind;
  id: string;
  favorite: boolean;
}
export interface CloudFavorite {
  kind: FavoriteKind;
  id: string;
  label: string;
  state: string | null;
}
export interface IssueSubscription {
  subscribed: boolean;
  subscribers: { id: string; name: string }[];
}
const favoritePaths: Record<FavoriteKind, string> = {
  issue: "issues",
  project: "projects",
  cycle: "cycles",
  view: "views",
};

export function favoriteHref(
  favorite: Pick<CloudFavorite, "kind" | "id">,
): string {
  return `/cloud/${favoritePaths[favorite.kind]}/${favorite.id}`;
}
