import {
  calendarDate,
  cursorQuery,
  entity,
  id,
  operation,
  page,
} from "@pureportal/api";
import * as z from "zod";
import { projectStatuses, projectUpdateCadences } from "../lib/cloud-contract";
import {
  maximumUpdateSummaryLength,
  projectHealths,
} from "../lib/cloud-project-update-contract";
import { teamId, untrustedText } from "./shared";

const TAG = "Projects";
const AREA = "projects";

export const projectId = id.describe(
  "Project ID. Find projects with list_projects.",
);
const milestoneId = id.describe(
  "Milestone ID. Find milestones with list_milestones.",
);
const updateId = id.describe(
  "Project update ID. Find updates with list_project_updates or list_project_update_drafts.",
);
const projectTitle = z.string().trim().min(1).max(120);
const status = z
  .enum(projectStatuses)
  .describe("Status category. A team can name several statuses per category.");
const statusId = id.describe(
  "Project status ID from list_project_statuses. Takes precedence over status.",
);
const datesInOrder = (value: {
  startsOn?: string | null;
  targetOn?: string | null;
}) => !value.startsOn || !value.targetOn || value.targetOn >= value.startsOn;
const datesMessage = {
  path: ["targetOn"],
  message: "Target date must not precede the start date.",
};

export const project = entity({
  teamId: id,
  description: untrustedText(20_000),
  status: z.enum(projectStatuses),
  statusId: id,
  statusName: z.string(),
  updateCadence: z.enum(projectUpdateCadences),
  leadId: id.nullable(),
  startsOn: calendarDate.nullable(),
  targetOn: calendarDate.nullable(),
  revision: z.number().int().positive(),
});

export const milestone = entity({
  projectId: id,
  targetOn: calendarDate.nullable(),
  completed: z.boolean(),
  revision: z.number().int().positive(),
});

const updateContent = {
  health: z.enum(projectHealths),
  summary: z.string().trim().max(maximumUpdateSummaryLength).default(""),
  body: z.string().trim().max(20_000).describe("Markdown text."),
};

export const projectUpdate = entity({
  projectId: id,
  health: z.enum(projectHealths),
  summary: untrustedText(maximumUpdateSummaryLength),
  body: untrustedText(20_000),
  generated: z.boolean(),
  draft: z.boolean(),
  authorId: id,
  author: z.string(),
});

export const projectsContract = {
  list: operation({
    method: "GET",
    path: "/projects",
    operationId: "list_projects",
    summary: "List projects",
    description:
      "Lists the projects in teams you can see, ordered by name. Filter by team or status category.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["initiatives", "epics", "roadmap"],
  })
    .input(
      z.object({
        teamId: teamId.optional(),
        status: z.enum(projectStatuses).optional(),
        ...cursorQuery,
      }),
    )
    .output(page(project)),
  get: operation({
    method: "GET",
    path: "/projects/{projectId}",
    operationId: "get_project",
    summary: "Get a project",
    description: "Returns one project with its status, lead and dates.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
  })
    .input(z.object({ projectId }))
    .output(project),
  create: operation({
    method: "POST",
    path: "/projects",
    operationId: "create_project",
    summary: "Create a project",
    description:
      "Creates a project in a team. Without a status it starts as planned; without an update cadence it uses the organization's default.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["start project", "new epic"],
  })
    .input(
      z
        .object({
          teamId,
          title: projectTitle,
          description: z.string().max(20_000).default(""),
          status: status.optional(),
          statusId: statusId.optional(),
          updateCadence: z.enum(projectUpdateCadences).optional(),
          leadId: id.nullable().optional(),
          startsOn: calendarDate.nullable().optional(),
          targetOn: calendarDate.nullable().optional(),
        })
        .refine(datesInOrder, datesMessage),
    )
    .output(project),
  update: operation({
    method: "PATCH",
    path: "/projects/{projectId}",
    operationId: "update_project",
    summary: "Update a project",
    description:
      "Changes a project's name, description, status, update cadence, lead or dates. Send only the fields to change.",
    tag: TAG,
    area: AREA,
    synonyms: ["rename project", "complete project", "set project lead"],
  })
    .input(
      z
        .object({
          projectId,
          title: projectTitle.optional(),
          description: z.string().max(20_000).optional(),
          status: status.optional(),
          statusId: statusId.optional(),
          updateCadence: z.enum(projectUpdateCadences).optional(),
          leadId: id.nullable().optional(),
          startsOn: calendarDate.nullable().optional(),
          targetOn: calendarDate.nullable().optional(),
        })
        .refine(datesInOrder, datesMessage),
    )
    .output(project),
  listMilestones: operation({
    method: "GET",
    path: "/projects/{projectId}/milestones",
    operationId: "list_milestones",
    summary: "List a project's milestones",
    description:
      "Lists a project's milestones by target date, undated ones last.",
    tag: TAG,
    area: AREA,
    synonyms: ["checkpoints", "phases"],
  })
    .input(z.object({ projectId, ...cursorQuery }))
    .output(page(milestone)),
  getMilestone: operation({
    method: "GET",
    path: "/milestones/{milestoneId}",
    operationId: "get_milestone",
    summary: "Get a milestone",
    description: "Returns one project milestone.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ milestoneId }))
    .output(milestone),
  createMilestone: operation({
    method: "POST",
    path: "/projects/{projectId}/milestones",
    operationId: "create_milestone",
    summary: "Add a milestone",
    description:
      "Adds a milestone to a project. Assign issues to it with update_issue.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(
      z.object({
        projectId,
        title: projectTitle,
        targetOn: calendarDate.nullable().default(null),
      }),
    )
    .output(milestone),
  updateMilestone: operation({
    method: "PATCH",
    path: "/milestones/{milestoneId}",
    operationId: "update_milestone",
    summary: "Update a milestone",
    description:
      "Renames a milestone, moves its target date or marks it complete.",
    tag: TAG,
    area: AREA,
    synonyms: ["complete milestone"],
  })
    .input(
      z.object({
        milestoneId,
        title: projectTitle.optional(),
        targetOn: calendarDate.nullable().optional(),
        completed: z.boolean().optional(),
      }),
    )
    .output(milestone),
  deleteMilestone: operation({
    method: "DELETE",
    path: "/milestones/{milestoneId}",
    operationId: "delete_milestone",
    summary: "Delete a milestone",
    description:
      "Deletes a milestone. Its issues stay in the project without a milestone.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ milestoneId }))
    .output(z.void()),
  listUpdates: operation({
    method: "GET",
    path: "/project-updates",
    operationId: "list_project_updates",
    summary: "List project updates",
    description:
      "Lists published status updates, newest first: for one project, or across every project you can see.",
    tag: TAG,
    area: AREA,
    synonyms: ["status reports", "project health"],
  })
    .input(z.object({ projectId: projectId.optional(), ...cursorQuery }))
    .output(page(projectUpdate)),
  listUpdateDrafts: operation({
    method: "GET",
    path: "/projects/{projectId}/update-drafts",
    operationId: "list_project_update_drafts",
    summary: "List draft project updates",
    description:
      "Lists a project's unpublished update drafts, such as ones written by the agent. Publish one with publish_project_update.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ projectId, ...cursorQuery }))
    .output(page(projectUpdate)),
  getUpdate: operation({
    method: "GET",
    path: "/project-updates/{updateId}",
    operationId: "get_project_update",
    summary: "Get a project update",
    description: "Returns one published update or draft.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ updateId }))
    .output(projectUpdate),
  createUpdate: operation({
    method: "POST",
    path: "/projects/{projectId}/updates",
    operationId: "create_project_update",
    summary: "Post a project update",
    description: "Publishes a status update with the project's health.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["report status", "weekly update"],
  })
    .input(z.object({ projectId, ...updateContent }))
    .output(projectUpdate),
  publishUpdate: operation({
    method: "POST",
    path: "/project-updates/{updateId}/publish",
    operationId: "publish_project_update",
    summary: "Publish a draft update",
    description:
      "Publishes a draft project update under your name with the given content.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ updateId, ...updateContent }))
    .output(projectUpdate),
  deleteUpdateDraft: operation({
    method: "DELETE",
    path: "/project-updates/{updateId}",
    operationId: "delete_project_update_draft",
    summary: "Discard a draft update",
    description:
      "Deletes an unpublished draft. Published updates cannot be deleted.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ updateId }))
    .output(z.void()),
};
