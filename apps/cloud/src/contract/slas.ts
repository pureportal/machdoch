import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId } from "../lib/cloud-contract";
import {
  slaHours,
  slaPolicyInputSchema,
  slaPriorities,
} from "../lib/issue-sla";
import { teamId } from "./shared";

const TAG = "SLAs";
const AREA = "issues";

const policyId = cloudId.describe(
  "SLA policy ID. Find policies with list_sla_policies.",
);
const priority = z.enum(slaPriorities);

export const slaPolicy = z.object({
  id,
  teamId: id,
  priority: priority.nullable(),
  labelId: id.nullable(),
  labelName: z.string().nullable(),
  hours: z.number().int(),
});

export const slasContract = {
  list: operation({
    method: "GET",
    path: "/sla-policies",
    operationId: "list_sla_policies",
    summary: "List SLA policies",
    description:
      "Lists the SLA policies that give issues a due date, by team, priority and label.",
    tag: TAG,
    area: AREA,
    synonyms: ["service level", "response time"],
  })
    .input(z.object({ teamId: teamId.optional(), ...cursorQuery }))
    .output(page(slaPolicy)),
  create: operation({
    method: "POST",
    path: "/sla-policies",
    operationId: "create_sla_policy",
    summary: "Create an SLA policy",
    description:
      "Gives a team's issues with a priority, a label or both a due date. Each priority and label combination has one policy per team.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(slaPolicyInputSchema)
    .output(slaPolicy),
  update: operation({
    method: "PATCH",
    path: "/sla-policies/{policyId}",
    operationId: "update_sla_policy",
    summary: "Change an SLA policy",
    description: "Changes how many hours a policy allows.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ policyId, hours: slaHours }))
    .output(slaPolicy),
  delete: operation({
    method: "DELETE",
    path: "/sla-policies/{policyId}",
    operationId: "delete_sla_policy",
    summary: "Delete an SLA policy",
    description: "Deletes an SLA policy.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ policyId }))
    .output(z.void()),
};
