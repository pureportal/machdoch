import { cursorQuery, entity, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { favoriteKinds } from "../lib/cloud-favorite-contract";
import {
  maximumPinnedViews,
  savedViewIcons,
  savedViewScopes,
  viewFilterKeys,
} from "../lib/cloud-view-contract";
import { teamId, UNTRUSTED } from "./shared";

const TAG = "Views";
const AREA = "views";

const viewId = id.describe("Saved view ID. Find views with list_views.");
const viewTitle = z.string().trim().min(1).max(80);
const viewDescription = z.string().trim().max(500);
const filters = z
  .partialRecord(z.enum(viewFilterKeys), z.string().max(2000))
  .describe(
    "Issue list parameters the view applies, such as scope, group, sort, teamId, query and the issue filter keys.",
  );
const scopeTeam = (value: {
  scope?: (typeof savedViewScopes)[number];
  teamId?: string | null;
}) =>
  value.scope === undefined ||
  (value.scope === "team") === Boolean(value.teamId);
const scopeTeamMessage = {
  path: ["teamId"],
  message: "Choose a team for team views, and only for them.",
};

export const savedView = entity({
  description: z.string().describe(UNTRUSTED),
  icon: z.enum(savedViewIcons),
  scope: z
    .enum(savedViewScopes)
    .describe(
      "personal: only you; team: the team's members; workspace: everyone.",
    ),
  teamId: id.nullable(),
  filters,
  owned: z.boolean().describe("You created the view and can change it."),
});

const favorite = z.object({
  kind: z.enum(favoriteKinds),
  id,
  label: z.string(),
  state: z.string().nullable(),
});

export const viewsContract = {
  list: operation({
    method: "GET",
    path: "/views",
    operationId: "list_views",
    summary: "List saved views",
    description:
      "Lists the saved issue views you can see: your personal views, your teams' views and workspace views.",
    tag: TAG,
    area: AREA,
    synonyms: ["saved filters", "saved searches"],
  })
    .input(
      z.object({
        scope: z.enum(savedViewScopes).optional(),
        teamId: teamId.optional(),
        ...cursorQuery,
      }),
    )
    .output(page(savedView)),
  get: operation({
    method: "GET",
    path: "/views/{viewId}",
    operationId: "get_view",
    summary: "Get a saved view",
    description:
      "Returns a saved view with its filters. Pass the filters to search_issues to see its issues.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ viewId }))
    .output(savedView),
  create: operation({
    method: "POST",
    path: "/views",
    operationId: "create_view",
    summary: "Save a view",
    description: "Saves issue list filters as a named view.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["save filter"],
  })
    .input(
      z
        .object({
          title: viewTitle,
          description: viewDescription.default(""),
          icon: z.enum(savedViewIcons).default("bookmark"),
          scope: z.enum(savedViewScopes).default("personal"),
          teamId: teamId.nullable().default(null),
          filters,
        })
        .refine(scopeTeam, scopeTeamMessage),
    )
    .output(savedView),
  update: operation({
    method: "PATCH",
    path: "/views/{viewId}",
    operationId: "update_view",
    summary: "Update a saved view",
    description:
      "Changes a view you created. Send only the fields to change; filters replaces all filters.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z
        .object({
          viewId,
          title: viewTitle.optional(),
          description: viewDescription.optional(),
          icon: z.enum(savedViewIcons).optional(),
          scope: z.enum(savedViewScopes).optional(),
          teamId: teamId.nullable().optional(),
          filters: filters.optional(),
        })
        .refine(scopeTeam, scopeTeamMessage),
    )
    .output(savedView),
  delete: operation({
    method: "DELETE",
    path: "/views/{viewId}",
    operationId: "delete_view",
    summary: "Delete a saved view",
    description:
      "Deletes a saved view for everyone who sees it. Shared views can be deleted by their creator or an administrator.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ viewId }))
    .output(z.void()),
  listPinned: operation({
    method: "GET",
    path: "/teams/{teamId}/pinned-views",
    operationId: "list_pinned_views",
    summary: "List a team's pinned views",
    description: "Lists the views pinned to a team's issue list, in order.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ teamId, ...cursorQuery }))
    .output(page(savedView)),
  setPinned: operation({
    method: "PUT",
    path: "/teams/{teamId}/pinned-views",
    operationId: "set_pinned_views",
    summary: "Pin views to a team",
    description: `Replaces the views pinned to a team's issue list, in order. Only team and workspace views can be pinned, at most ${maximumPinnedViews}.`,
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        teamId,
        viewIds: z.array(viewId).max(maximumPinnedViews),
      }),
    )
    .output(z.object({ viewIds: z.array(id) })),
  listFavorites: operation({
    method: "GET",
    path: "/favorites",
    operationId: "list_favorites",
    summary: "List your favorites",
    description:
      "Lists the issues, projects, cycles and views you marked as favorites.",
    tag: TAG,
    area: AREA,
    synonyms: ["starred", "bookmarks"],
  })
    .input(z.object({ ...cursorQuery }))
    .output(page(favorite)),
  addFavorite: operation({
    method: "POST",
    path: "/favorites",
    operationId: "add_favorite",
    summary: "Add a favorite",
    description:
      "Adds an issue, project, cycle or view to your favorites in the sidebar.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["star"],
  })
    .input(
      z.object({
        kind: z.enum(favoriteKinds),
        id: id.describe("ID of the issue, project, cycle or view."),
      }),
    )
    .output(favorite),
  removeFavorite: operation({
    method: "DELETE",
    path: "/favorites/{favoriteId}",
    operationId: "remove_favorite",
    summary: "Remove a favorite",
    description: "Removes an item from your favorites.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    synonyms: ["unstar"],
  })
    .input(
      z.object({
        favoriteId: id.describe(
          "ID of the favorite issue, project, cycle or view, from list_favorites.",
        ),
      }),
    )
    .output(z.void()),
};
