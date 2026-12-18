import {
  calendarDate,
  cursorQuery,
  entity,
  id,
  operation,
  page,
} from "@pureportal/api";
import * as z from "zod";
import { initiativeStatuses } from "../lib/cloud-initiative-contract";
import { projectHealths } from "../lib/cloud-project-update-contract";
import { untrustedText } from "./shared";

const TAG = "Initiatives";
const AREA = "initiatives";

const initiativeId = id.describe(
  "Initiative ID. Find initiatives with list_initiatives.",
);
const projectIds = z
  .array(id)
  .max(100)
  .refine(
    (ids) => new Set(ids).size === ids.length,
    "Choose each project once.",
  )
  .describe("Projects in the initiative. Find them with list_projects.");
const ownerId = id
  .nullable()
  .describe("Organization member who owns the initiative.");

export const initiative = entity({
  description: untrustedText(20_000),
  status: z.enum(initiativeStatuses),
  ownerId: id.nullable(),
  targetOn: calendarDate.nullable(),
  projectIds: z.array(id),
  issues: z
    .number()
    .int()
    .describe("Open and completed issues in its projects."),
  completedIssues: z.number().int(),
  health: z
    .enum(projectHealths)
    .nullable()
    .describe("Worst health from its projects' latest updates."),
  revision: z.number().int().positive(),
});

export const initiativesContract = {
  list: operation({
    method: "GET",
    path: "/initiatives",
    operationId: "list_initiatives",
    summary: "List initiatives",
    description:
      "Lists initiatives, which group projects toward a larger goal: active first, then planned, then completed.",
    tag: TAG,
    area: AREA,
    synonyms: ["goals", "objectives", "programs"],
  })
    .input(
      z.object({
        status: z.enum(initiativeStatuses).optional(),
        ...cursorQuery,
      }),
    )
    .output(page(initiative)),
  get: operation({
    method: "GET",
    path: "/initiatives/{initiativeId}",
    operationId: "get_initiative",
    summary: "Get an initiative",
    description:
      "Returns an initiative with its projects, issue progress and health.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ initiativeId }))
    .output(initiative),
  create: operation({
    method: "POST",
    path: "/initiatives",
    operationId: "create_initiative",
    summary: "Create an initiative",
    description: "Creates an initiative and adds projects to it.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["new goal"],
  })
    .input(
      z.object({
        title: z.string().trim().min(1).max(120),
        description: z.string().max(20_000).default(""),
        status: z.enum(initiativeStatuses).default("planned"),
        ownerId: ownerId.default(null),
        targetOn: calendarDate.nullable().default(null),
        projectIds: projectIds.default([]),
      }),
    )
    .output(initiative),
  update: operation({
    method: "PATCH",
    path: "/initiatives/{initiativeId}",
    operationId: "update_initiative",
    summary: "Update an initiative",
    description:
      "Changes an initiative's name, description, status, owner, target date or projects. Send only the fields to change; projectIds replaces the whole list.",
    tag: TAG,
    area: AREA,
    synonyms: ["add project to initiative", "complete initiative"],
  })
    .input(
      z.object({
        initiativeId,
        title: z.string().trim().min(1).max(120).optional(),
        description: z.string().max(20_000).optional(),
        status: z.enum(initiativeStatuses).optional(),
        ownerId: ownerId.optional(),
        targetOn: calendarDate.nullable().optional(),
        projectIds: projectIds.optional(),
      }),
    )
    .output(initiative),
};
