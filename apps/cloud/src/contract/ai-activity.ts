import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import {
  aiActivityClientId,
  aiActivityFilters,
  aiActivityKinds,
  aiActivityStatuses,
  mimoriiSettingsInputSchema,
} from "../lib/cloud-activity-contract";
import { cloudId } from "../lib/cloud-contract";
import { queryFlag, UNTRUSTED } from "./shared";

const ACTIVITY = { tag: "AI activity", area: "activity" } as const;
const MIMORII = { tag: "Mimorii", area: "settings" } as const;

const mimoriiDelivery = z.object({
  url: z.string(),
  enabled: z.boolean(),
  deliveredAt: z.iso.datetime().nullable(),
  pending: z.number().int(),
  failing: z.boolean(),
});

export const aiActivityEntry = z.object({
  id,
  sequence: z.number().int(),
  kind: z.enum(aiActivityKinds),
  status: z.enum(aiActivityStatuses),
  title: z.string().describe(UNTRUSTED),
  detail: z.string().describe(UNTRUSTED),
  occurredAt: z.iso.datetime(),
  actorName: z.string(),
  model: z.string().nullable(),
  provider: z.string().nullable(),
  tokens: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  run: z.object({ id, title: z.string() }).nullable(),
  issue: z.object({ id, identifier: z.string() }).nullable(),
  chatId: id.nullable(),
  client: z.object({ id: z.string(), name: z.string() }).nullable(),
});

export const mimoriiSettings = z.object({
  settings: z
    .object({
      url: z.string(),
      tokenPrefix: z.string(),
      enabled: z.boolean(),
      revision: z.number().int(),
      connectedAt: z.iso.datetime(),
      deliveredAt: z.iso.datetime().nullable(),
      deliveredEntries: z.number().int(),
      rejectedEntries: z.number().int(),
      lastError: z.string().nullable().describe(UNTRUSTED),
      retryAt: z.iso.datetime().nullable(),
      pending: z.number().int(),
    })
    .nullable(),
  credentialStorageAvailable: z.boolean(),
});

export const aiActivityContract = {
  list: operation({
    method: "GET",
    path: "/ai-activity-entries",
    operationId: "list_ai_activity",
    summary: "List AI activity",
    description:
      "Lists agent turns, task steps, model calls and client events you can see, newest first. Also returns whether activity is being sent to Mimorii.",
    ...ACTIVITY,
    synonyms: ["agent log", "audit", "model usage"],
  })
    .input(
      z.object({
        filter: z.enum(aiActivityFilters).default("all"),
        problems: queryFlag
          .optional()
          .describe("true lists only failures and warnings."),
        runId: cloudId.optional().describe("Run ID. Find runs with list_runs."),
        clientId: aiActivityClientId.optional(),
        ...cursorQuery,
      }),
    )
    .output(
      page(aiActivityEntry).extend({ mimorii: mimoriiDelivery.nullable() }),
    ),
  getMimorii: operation({
    method: "GET",
    path: "/mimorii-settings",
    operationId: "get_mimorii_settings",
    summary: "Get the Mimorii connection",
    description:
      "Returns where AI activity is sent in Mimorii and how delivery is going. Tokens are never returned.",
    ...MIMORII,
  })
    .input(z.object({}))
    .output(mimoriiSettings),
  updateMimorii: operation({
    method: "PUT",
    path: "/mimorii-settings",
    operationId: "update_mimorii_settings",
    summary: "Connect Mimorii",
    description:
      "Sets the Mimorii address and log source token. Leave out token to keep the stored one for the same address.",
    ...MIMORII,
    mcp: "excluded",
    reason: "Mimorii tokens are entered in settings.",
    access: "session",
  })
    .input(mimoriiSettingsInputSchema.omit({ revision: true }))
    .output(mimoriiSettings),
  disconnectMimorii: operation({
    method: "DELETE",
    path: "/mimorii-settings",
    operationId: "disconnect_mimorii",
    summary: "Disconnect Mimorii",
    description:
      "Stops sending AI activity to Mimorii. Entries Mimorii already received stay there.",
    ...MIMORII,
    successStatus: 204,
    destructive: true,
  })
    .input(z.object({}))
    .output(z.void()),
  checkMimorii: operation({
    method: "POST",
    path: "/mimorii-settings/check",
    operationId: "check_mimorii_connection",
    summary: "Send a Mimorii test entry",
    description:
      "Sends one test entry to the connected Mimorii log source and reports how many entries it accepted.",
    ...MIMORII,
    openWorld: true,
  })
    .input(z.object({}))
    .output(z.object({ accepted: z.number().int() })),
};
