import { cursorQuery, entity, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { labelColors } from "../lib/cloud-label-contract";
import { issueId, teamId } from "./shared";

const TAG = "Labels";
const AREA = "issues";

const color = z.enum(labelColors);
const labelTitle = z.string().trim().min(1).max(80);

export const label = entity({ teamId: id, color, archived: z.boolean() });

export const issueLabels = z.object({
  issueId: id,
  labels: z.array(label).max(30),
});

export const labelsContract = {
  list: operation({
    method: "GET",
    path: "/labels",
    operationId: "list_labels",
    summary: "List labels",
    description:
      "Lists a team's labels, archived ones included, ordered by name. Use set_issue_labels to put labels on an issue.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["tags", "categories"],
  })
    .input(z.object({ teamId, ...cursorQuery }))
    .output(page(label)),
  create: operation({
    method: "POST",
    path: "/labels",
    operationId: "create_label",
    summary: "Create a label",
    description:
      "Creates a label for a team. Names are unique per team, ignoring case; a team has at most 200 labels.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["add tag"],
  })
    .input(z.object({ teamId, title: labelTitle, color }))
    .output(label),
  update: operation({
    method: "PATCH",
    path: "/labels/{labelId}",
    operationId: "update_label",
    summary: "Update a label",
    description:
      "Renames, recolors, archives or restores a label. Archived labels stay on issues but cannot be added again.",
    tag: TAG,
    area: AREA,
    synonyms: ["rename tag", "archive label"],
  })
    .input(
      z.object({
        labelId: id.describe("Label ID. Find labels with list_labels."),
        title: labelTitle.optional(),
        color: color.optional(),
        archived: z.boolean().optional(),
      }),
    )
    .output(label),
  getIssueLabels: operation({
    method: "GET",
    path: "/issues/{issueId}/labels",
    operationId: "get_issue_labels",
    summary: "Get an issue's labels",
    description: "Returns the labels on one issue.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ issueId }))
    .output(issueLabels),
  setIssueLabels: operation({
    method: "PUT",
    path: "/issues/{issueId}/labels",
    operationId: "set_issue_labels",
    summary: "Set an issue's labels",
    description:
      "Replaces the labels on an issue with the given list. Send the full list: labels left out are removed. Labels must belong to the issue's team.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["tag issue", "label issue"],
  })
    .input(
      z.object({
        issueId,
        labelIds: z
          .array(id)
          .max(30)
          .refine(
            (ids) => new Set(ids).size === ids.length,
            "Choose each label once.",
          ),
      }),
    )
    .output(issueLabels),
};
