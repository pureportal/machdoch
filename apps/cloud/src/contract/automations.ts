import { cursorQuery, id, operation, page } from "@pureportal/api";
import { revisionChangeSchema } from "@machdoch/fleet-protocol/cloud-execution";
import * as z from "zod";
import {
  automationActionSchema,
  automationFieldsSchema,
  automationInputSchema,
  automationRunStates,
  automationTriggerSchema,
  type AutomationActionKind,
} from "../lib/cloud-automation-contract";
import { cloudId } from "../lib/cloud-contract";
import { issueFilterConditionSchema } from "../lib/issue-filter-model";
import { issueId, teamId, UNTRUSTED, untrustedFields } from "./shared";

const TAG = "Automations";
const AREA = "automation";
const browserOnly =
  "Automations act with their owner's authority, so they are created, edited and enabled in the browser.";

type AutomationActionOption = (typeof automationActionSchema.options)[number];

const actionKinds = automationActionSchema.options.map(
  (option) => option.shape.kind.value,
) as [AutomationActionKind, ...AutomationActionKind[]];

const actionText = [
  "body",
  "description",
  "prompt",
  "instructions",
  "acceptanceCriteria",
  "objective",
  "successCriteria",
  "value",
  "subject",
];

const automationAction = z.discriminatedUnion(
  "kind",
  automationActionSchema.options.map((option) =>
    untrustedFields(option, actionText),
  ) as [AutomationActionOption, ...AutomationActionOption[]],
);

const automationId = cloudId.describe(
  "Automation ID. Find automations with list_automations.",
);

export const automation = automationFieldsSchema.extend({
  actions: z.array(automationAction).min(1).max(10),
  id,
  ownerId: id,
  ownerName: z.string(),
  enabled: z.boolean(),
  revision: z.number().int(),
  error: z.string().nullable(),
  nextRunAt: z.iso.datetime().nullable(),
  lastRunAt: z.iso.datetime().nullable(),
  runsToday: z.number().int(),
  webhookConfigured: z.boolean(),
  createdAt: z.iso.datetime(),
});

const automationWebhook = z.object({
  url: z.string(),
  secret: z
    .string()
    .describe("Standard Webhooks signing secret for the sender."),
});

const savedAutomation = automation.extend({
  webhook: automationWebhook
    .nullable()
    .describe(
      "Webhook address and signing secret. Returned only when new ones are created.",
    ),
});

export const automationRun = z.object({
  id,
  automationId: id,
  automationName: z.string(),
  trigger: z.string(),
  state: z.enum(automationRunStates),
  issueId: id.nullable(),
  issueIdentifier: z.string().nullable(),
  actorName: z.string().nullable(),
  steps: z.array(
    z.object({
      kind: z.enum(actionKinds),
      state: z.enum(["succeeded", "failed", "skipped"]),
      detail: z.string().describe(UNTRUSTED),
      link: z.string().nullable(),
    }),
  ),
  chatId: id.nullable(),
  error: z.string().nullable().describe(UNTRUSTED),
  loopRevision: z.number().int().nullable(),
  tokens: z.number().int(),
  costCents: z.number().int(),
  dryRun: z.boolean(),
  trial: z.boolean(),
  replayOf: id.nullable(),
  parentRunId: id.nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

const stateChange = (
  name: "enable" | "disable",
  summary: string,
  description: string,
  extra: { mcp?: "excluded"; reason?: string; access?: "session" } = {},
) =>
  operation({
    method: "POST",
    path: `/automations/{automationId}/${name}`,
    operationId: `${name}_automation`,
    summary,
    description,
    tag: TAG,
    area: AREA,
    ...extra,
  })
    .input(z.object({ automationId }))
    .output(automation);

export const automationsContract = {
  list: operation({
    method: "GET",
    path: "/automations",
    operationId: "list_automations",
    summary: "List automations",
    description:
      "Lists automations: what triggers them, what they check and what they do.",
    tag: TAG,
    area: AREA,
    synonyms: ["rules", "workflows", "loops"],
  })
    .input(z.object({ teamId: teamId.optional(), ...cursorQuery }))
    .output(page(automation)),
  listManual: operation({
    method: "GET",
    path: "/manual-automations",
    operationId: "list_manual_automations",
    summary: "List automations you can run on an issue",
    description: "Lists the manual automations that can run on an issue.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ issueId, ...cursorQuery }))
    .output(page(automation)),
  get: operation({
    method: "GET",
    path: "/automations/{automationId}",
    operationId: "get_automation",
    summary: "Get an automation",
    description: "Returns one automation.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ automationId }))
    .output(automation),
  listRuns: operation({
    method: "GET",
    path: "/automation-runs",
    operationId: "list_automation_runs",
    summary: "List automation runs",
    description: "Lists automation runs newest first with each step's result.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        automationId: automationId.optional(),
        issueId: issueId.optional(),
        ...cursorQuery,
      }),
    )
    .output(page(automationRun)),
  create: operation({
    method: "POST",
    path: "/automations",
    operationId: "create_automation",
    summary: "Create an automation",
    description: "Creates an enabled automation.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(automationInputSchema)
    .output(savedAutomation),
  update: operation({
    method: "PATCH",
    path: "/automations/{automationId}",
    operationId: "update_automation",
    summary: "Edit an automation",
    description:
      "Changes an automation's trigger, conditions, actions or daily limit. Its team cannot change. change records why.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(
      z.object({
        automationId,
        name: automationFieldsSchema.shape.name.optional(),
        trigger: automationTriggerSchema.optional(),
        conditions: z.array(issueFilterConditionSchema).max(10).optional(),
        actions: z.array(automationActionSchema).min(1).max(10).optional(),
        dailyLimit: z.number().int().min(1).max(1000).optional(),
        change: revisionChangeSchema.optional(),
      }),
    )
    .output(savedAutomation),
  enable: stateChange(
    "enable",
    "Enable an automation",
    "Starts reacting to the automation's trigger.",
    { mcp: "excluded", reason: browserOnly, access: "session" },
  ),
  disable: stateChange(
    "disable",
    "Pause an automation",
    "Stops the automation from reacting to its trigger. Runs already started continue.",
  ),
  remove: operation({
    method: "DELETE",
    path: "/automations/{automationId}",
    operationId: "delete_automation",
    summary: "Delete an automation",
    description: "Deletes an automation and its run history.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
  })
    .input(z.object({ automationId }))
    .output(z.void()),
  rotateWebhook: operation({
    method: "POST",
    path: "/automations/{automationId}/rotate-webhook",
    operationId: "rotate_automation_webhook",
    summary: "Replace an automation's webhook address",
    description:
      "Creates a new webhook address and signing secret for a webhook automation. The old ones stop working.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: "Returns a signing secret that is shown once in the browser.",
    access: "session",
  })
    .input(z.object({ automationId }))
    .output(automationWebhook),
  run: operation({
    method: "POST",
    path: "/automations/{automationId}/run",
    operationId: "run_automation",
    summary: "Run an automation now",
    description:
      "Starts an enabled automation once. Manual automations that act on an issue need issueId.",
    tag: TAG,
    area: AREA,
    scope: "mcp:execute",
  })
    .input(
      z.object({
        automationId,
        issueId: issueId.nullable().default(null),
      }),
    )
    .output(z.object({ runIds: z.array(id) })),
};
