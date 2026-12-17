import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { projectStatuses } from "../lib/cloud-contract";

const TAG = "Projects";
const AREA = "projects";

const statusId = id.describe(
  "Project status ID. Find statuses with list_project_statuses.",
);
const statusName = z.string().trim().min(1).max(60);

export const projectStatus = z.object({
  id,
  name: z.string(),
  category: z.enum(projectStatuses),
  position: z.number().int(),
});

export const projectStatusesContract = {
  list: operation({
    method: "GET",
    path: "/project-statuses",
    operationId: "list_project_statuses",
    summary: "List project statuses",
    description:
      "Lists the organization's project statuses in display order. Each belongs to a category such as planned, active or completed.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ ...cursorQuery }))
    .output(page(projectStatus)),
  create: operation({
    method: "POST",
    path: "/project-statuses",
    operationId: "create_project_status",
    summary: "Create a project status",
    description: "Adds a project status to a category.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(z.object({ name: statusName, category: z.enum(projectStatuses) }))
    .output(projectStatus),
  update: operation({
    method: "PATCH",
    path: "/project-statuses/{statusId}",
    operationId: "update_project_status",
    summary: "Update a project status",
    description: "Renames a project status or moves it in the display order.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        statusId,
        name: statusName.optional(),
        position: z.number().int().min(0).max(10_000).optional(),
      }),
    )
    .output(projectStatus),
  delete: operation({
    method: "DELETE",
    path: "/project-statuses/{statusId}",
    operationId: "delete_project_status",
    summary: "Delete a project status",
    description:
      "Deletes a project status and moves its projects to the replacement status.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(
      z.object({
        statusId,
        replacementId: id.describe("Status that takes over the projects."),
      }),
    )
    .output(z.void()),
};
