import { cursorQuery, entity, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { estimateScaleSchema } from "../lib/cloud-contract";
import { teamResourceInputSchema } from "../lib/cloud-team-contract";
import {
  checkWorkflow,
  workflowShape,
  workflowStatusSchema,
} from "../lib/cloud-workflow-contract";
import { teamId } from "./shared";

const TAG = "Teams";
const AREA = "planning";

const visibility = z.enum(["organization", "private"]);
const teamTitle = z.string().trim().min(1).max(120);
const memberIds = z
  .array(id)
  .max(1000)
  .refine(
    (ids) => new Set(ids).size === ids.length,
    "Choose each member once.",
  );

export const team = entity({
  key: z.string().max(10),
  visibility,
  parentId: id.nullable(),
  estimateScale: z.array(
    z.object({ label: z.string().max(16), points: z.number().nullable() }),
  ),
  revision: z.number().int(),
});

const teamResource = z.object({
  id,
  title: z.string().max(120),
  url: z.url().max(2000),
  createdAt: z.iso.datetime(),
});

export const teamWorkflow = z.object({
  teamId: id,
  revision: z.number().int(),
  defaultStatusId: id,
  statuses: z.array(
    workflowStatusSchema.extend({ id, revision: z.number().int() }),
  ),
});

const workflowImpact = z.object({
  digest: z.string().max(64),
  changedIssues: z.number().int(),
  pausedSchedules: z.number().int(),
  changedTasks: z.number().int(),
});

export const teamsContract = {
  list: operation({
    method: "GET",
    path: "/teams",
    operationId: "list_teams",
    summary: "List teams",
    description:
      "Lists the teams the user can see, ordered by name. Most planning operations take a teamId from here.",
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
    description: "Reads one team with its key, parent team and estimate scale.",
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
          .max(10)
          .regex(
            /^[A-Z][A-Z0-9]{1,9}$/,
            "Use 2–10 uppercase letters or numbers, starting with a letter.",
          ),
        visibility: visibility.default("organization"),
        estimateScale: estimateScaleSchema,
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
      "Renames a team or changes its visibility, parent team or members. memberIds replaces the member list. Fields left out keep their value.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        teamId,
        title: teamTitle.optional(),
        visibility: visibility.optional(),
        parentId: id.nullable().optional(),
        memberIds: memberIds.optional(),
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
  listMembers: operation({
    method: "GET",
    path: "/teams/{teamId}/members",
    operationId: "list_team_members",
    summary: "List team members",
    description: "Lists the user IDs of a team's active members.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ teamId, ...cursorQuery }))
    .output(page(z.object({ userId: id }))),
  getWorkflow: operation({
    method: "GET",
    path: "/teams/{teamId}/workflow",
    operationId: "get_team_workflow",
    summary: "Get a team's workflow",
    description:
      "Lists a team's issue statuses in order, each with its category, and the status new issues start in.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["statuses", "columns"],
  })
    .input(z.object({ teamId }))
    .output(teamWorkflow),
  previewWorkflow: operation({
    method: "POST",
    path: "/teams/{teamId}/workflow-preview",
    operationId: "preview_team_workflow",
    summary: "Preview a workflow change",
    description:
      "Counts the issues, schedules and tasks a workflow change would affect. Pass the returned digest to update_team_workflow.",
    tag: TAG,
    area: AREA,
    scope: "mcp:read",
  })
    .input(z.object({ teamId, ...workflowShape }).superRefine(checkWorkflow))
    .output(workflowImpact),
  updateWorkflow: operation({
    method: "PATCH",
    path: "/teams/{teamId}/workflow",
    operationId: "update_team_workflow",
    summary: "Update a team's workflow",
    description:
      "Replaces a team's statuses. Keep the IDs of existing statuses; archive statuses instead of leaving them out. impactDigest comes from preview_team_workflow and must still match.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z
        .object({
          teamId,
          ...workflowShape,
          impactDigest: z
            .string()
            .max(64)
            .regex(/^[a-f0-9]{64}$/),
        })
        .superRefine(checkWorkflow),
    )
    .output(teamWorkflow),
  listResources: operation({
    method: "GET",
    path: "/teams/{teamId}/resources",
    operationId: "list_team_resources",
    summary: "List team resources",
    description: "Lists the links pinned to a team's page.",
    tag: TAG,
    area: AREA,
    synonyms: ["team links", "bookmarks"],
  })
    .input(z.object({ teamId, ...cursorQuery }))
    .output(page(teamResource)),
  addResource: operation({
    method: "POST",
    path: "/teams/{teamId}/resources",
    operationId: "add_team_resource",
    summary: "Add a team resource",
    description: "Pins a link to a team's page. A team has at most 30 links.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(teamResourceInputSchema.extend({ teamId }))
    .output(teamResource),
  removeResource: operation({
    method: "DELETE",
    path: "/teams/{teamId}/resources/{resourceId}",
    operationId: "remove_team_resource",
    summary: "Remove a team resource",
    description: "Removes a pinned link from a team's page.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ teamId, resourceId: id }))
    .output(z.void()),
};
