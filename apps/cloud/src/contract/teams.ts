import { cursorQuery, entity, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { estimateScaleSchema } from "../lib/cloud-contract";
import { teamId } from "./shared";

const TAG = "Teams";
const AREA = "planning";

const visibility = z.enum(["organization", "private"]);
const teamTitle = z.string().trim().min(1).max(120);
const estimateCard = z.object({
  label: z.string().max(16),
  points: z.number().nullable(),
});

export const team = entity({
  key: z.string().max(10),
  visibility,
  parentId: id.nullable(),
  estimateScale: z.array(estimateCard).max(30),
});

export const teamsContract = {
  list: operation({
    method: "GET",
    path: "/teams",
    operationId: "list_teams",
    summary: "List teams",
    description:
      "Lists the teams the user can see, ordered by name. Most other operations take a teamId from here.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["groups", "squads"],
  })
    .input(z.object({ ...cursorQuery }))
    .output(page(team)),
  get: operation({
    method: "GET",
    path: "/teams/{teamId}",
    operationId: "get_team",
    summary: "Get a team",
    description: "Reads one team with its key and estimate scale.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ teamId }))
    .output(team),
  create: operation({
    method: "POST",
    path: "/teams",
    operationId: "create_team",
    summary: "Create a team",
    description:
      "Creates a team. The key prefixes its issue identifiers, for example PLAT in PLAT-12. The creator becomes a member.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(
      z.object({
        title: teamTitle,
        key: z
          .string()
          .trim()
          .regex(
            /^[A-Z][A-Z0-9]{1,9}$/,
            "Use 2–10 uppercase letters or numbers, starting with a letter.",
          ),
        visibility: visibility.default("organization"),
        estimateScale: estimateScaleSchema.optional(),
        parentId: id.nullable().default(null),
      }),
    )
    .output(team),
  update: operation({
    method: "PATCH",
    path: "/teams/{teamId}",
    operationId: "update_team",
    summary: "Update a team",
    description:
      "Renames a team or changes its visibility or parent team. Fields left out keep their value.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        teamId,
        title: teamTitle.optional(),
        visibility: visibility.optional(),
        parentId: id.nullable().optional(),
      }),
    )
    .output(team),
  setEstimateScale: operation({
    method: "PUT",
    path: "/teams/{teamId}/estimate-scale",
    operationId: "set_team_estimate_scale",
    summary: "Set a team's estimate scale",
    description:
      "Replaces the cards a team estimates issues with, for example 1, 2, 3, 5 and 8 points.",
    tag: TAG,
    area: AREA,
    synonyms: ["story points", "planning poker cards"],
  })
    .input(z.object({ teamId, estimateScale: estimateScaleSchema }))
    .output(team),
  members: operation({
    method: "GET",
    path: "/teams/{teamId}/members",
    operationId: "list_team_members",
    summary: "List team members",
    description: "Lists the IDs of a team's active members.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ teamId }))
    .output(z.object({ memberIds: z.array(id).max(1000) })),
  setMembers: operation({
    method: "PUT",
    path: "/teams/{teamId}/members",
    operationId: "set_team_members",
    summary: "Set team members",
    description:
      "Replaces a team's members with the given list. Send the full list: members left out leave the team.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        teamId,
        memberIds: z
          .array(id)
          .max(1000)
          .refine(
            (ids) => new Set(ids).size === ids.length,
            "Choose each member once.",
          ),
      }),
    )
    .output(z.object({ memberIds: z.array(id).max(1000) })),
};
