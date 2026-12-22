import { cursorQuery, id, operation, page } from "@pureportal/api";
import { revisionChangeSchema } from "@machdoch/fleet-protocol/cloud-execution";
import * as z from "zod";
import { memoryKeySchema } from "../lib/cloud-automation-contract";
import { agentEntityKinds } from "../lib/cloud-chat-contract";
import { cloudId } from "../lib/cloud-contract";
import {
  documentInputSchema,
  loopConfigSchema,
  loopContextSourceSchema,
  loopExecutorSchema,
  loopHarnesses,
  loopLessonRetireSchema,
  loopLessonSaveSchema,
  loopMemoryEntrySchema,
  loopRejectionReasons,
  loopSettingsSchema,
  loopSources,
  loopTemplateInstallSchema,
  loopTrialStartSchema,
  type LoopContextKind,
} from "../lib/cloud-loop-contract";
import { automationRun } from "./automations";
import { teamId, UNTRUSTED } from "./shared";

type OperationOptions = Parameters<typeof operation>[0];
type Extras = Omit<
  OperationOptions,
  "method" | "path" | "operationId" | "summary" | "description" | "tag" | "area"
>;

const TAG = "Loops";
const AREA = "automation";
const browserOnly =
  "Automations act with their owner's authority, so their definition changes in the browser.";

const loopId = cloudId.describe(
  "Automation or schedule ID. Find them with list_loops.",
);
const runId = cloudId.describe("Run ID. Find runs with list_automation_runs.");
const lessonId = cloudId.describe("Lesson ID. Lessons are listed on get_loop.");
const trialId = cloudId.describe("Trial ID. Trials are listed on get_loop.");
const documentId = cloudId.describe(
  "Document ID. Find documents with list_documents.",
);
const source = z.enum(loopSources);
const outcome = z.enum(["pending", "succeeded", "failed", "skipped"]);
const contextKinds = [
  "lessons",
  ...loopContextSourceSchema.options.map((option) => option.shape.kind.value),
] as [LoopContextKind | "lessons", ...(LoopContextKind | "lessons")[]];
const count = z.number().int();
const timestamp = z.iso.datetime();
const untrusted = z.string().describe(UNTRUSTED);

const loopSummary = z.object({
  id,
  kind: z.enum(["automation", "schedule"]),
  name: z.string(),
  description: untrusted,
  teamId: id,
  ownerId: id,
  ownerName: z.string(),
  enabled: z.boolean(),
  killed: z.boolean(),
  trigger: z.string(),
  executor: loopExecutorSchema,
  runs: count,
  succeededRuns: count,
  finishedRuns: count,
  costCents: count,
  lastRunAt: timestamp.nullable(),
  nextRunAt: timestamp.nullable(),
});

const runCounts = {
  runs: count,
  succeededRuns: count,
  finishedRuns: count,
};

export const loop = loopSummary.extend({
  revision: count,
  config: loopConfigSchema.extend({
    description: loopConfigSchema.shape.description.describe(UNTRUSTED),
  }),
  memory: z.array(z.object({ key: z.string(), value: untrusted })),
  lessons: z.array(
    z.object({
      id,
      title: z.string(),
      version: count,
      retired: z.boolean(),
      retiredReason: untrusted,
      versions: z.array(
        z.object({
          version: count,
          content: untrusted,
          reason: untrusted,
          createdAt: timestamp,
          attempts: z.array(
            z.object({
              harness: z.enum(loopHarnesses),
              model: z.string(),
              ...runCounts,
            }),
          ),
        }),
      ),
    }),
  ),
  trials: z.array(
    z.object({
      id,
      state: z.enum(["running", "published", "discarded"]),
      publishedRevision: count.nullable(),
      reason: untrusted,
      expectedEffect: untrusted,
      changes: z.array(z.string()),
      createdAt: timestamp,
      createdByName: z.string(),
      decidedByName: z.string().nullable(),
      runs: z.array(
        z.object({
          runId: id,
          heldOutRunId: id.nullable(),
          issueIdentifier: z.string().nullable(),
          before: outcome,
          after: outcome,
          heldSteps: count,
        }),
      ),
    }),
  ),
  revisions: z.array(
    z.object({
      revision: count,
      createdAt: timestamp,
      reason: untrusted,
      expectedEffect: untrusted,
      executorChanged: z.boolean(),
      successDropped: z.boolean(),
      ...runCounts,
      costCents: count,
      attentionRuns: count,
    }),
  ),
  consecutiveFailures: count,
});

const loopRun = automationRun.extend({
  payload: z.record(z.string(), z.unknown()).describe(UNTRUSTED),
  resolvedContext: z
    .array(
      z.object({
        kind: z.enum(contextKinds),
        title: z.string(),
        items: z.array(untrusted),
      }),
    )
    .nullable(),
  transcript: z.array(
    z.object({
      prompt: untrusted,
      answer: untrusted,
      steps: z.array(
        z.object({
          id: z.string(),
          tool: z.string(),
          label: z.string(),
          failed: z.boolean(),
          entities: z
            .array(
              z.object({
                kind: z.enum(agentEntityKinds),
                id: z.string(),
                label: z.string(),
              }),
            )
            .optional(),
        }),
      ),
    }),
  ),
  awaitingApproval: z.boolean(),
  awaitingInput: untrusted.nullable(),
  approvedByName: z.string().nullable(),
});

const loopSettings = z.object({
  ...loopSettingsSchema.shape,
  revision: count,
  centsPerThousandTokens: count,
  usage: z.object({ runs: count, tokens: count, costCents: count }),
});

const loopSource = z.object({
  source,
  enabled: z.boolean(),
  trustedBy: count,
  configured: z.boolean(),
  rotatedAt: timestamp.nullable(),
  lastRejection: z
    .object({ reason: z.enum(loopRejectionReasons), at: timestamp })
    .nullable(),
});

const documentSummary = z.object({ id, title: z.string(), teamId: id });

const loopDocument = documentSummary.extend({
  sections: z.array(
    z.object({
      id,
      position: count,
      heading: z.string(),
      body: untrusted,
      automationRunId: id.nullable(),
      createdAt: timestamp,
    }),
  ),
});

const loopAction = (
  path: string,
  operationId: string,
  summary: string,
  description: string,
  extra: Extras = {},
) =>
  operation({
    method: "POST",
    path: `/loops/{loopId}/${path}`,
    operationId,
    summary,
    description,
    tag: TAG,
    area: AREA,
    ...extra,
  });

const runAction = (
  path: string,
  operationId: string,
  summary: string,
  description: string,
  extra: Extras = {},
) =>
  operation({
    method: "POST",
    path: `/loop-runs/{runId}/${path}`,
    operationId,
    summary,
    description,
    tag: TAG,
    area: AREA,
    ...extra,
  });

export const loopsContract = {
  list: operation({
    method: "GET",
    path: "/loops",
    operationId: "list_loops",
    summary: "List automations and schedules with their results",
    description:
      "Lists automations and schedules with run counts, cost and when they run next.",
    tag: TAG,
    area: AREA,
    synonyms: ["agents", "loops"],
  })
    .input(z.object(cursorQuery))
    .output(page(loopSummary)),
  get: operation({
    method: "GET",
    path: "/loops/{loopId}",
    operationId: "get_loop",
    summary: "Get an automation's configuration and history",
    description:
      "Returns an automation or schedule with its configuration, memory, lessons, trials and revisions.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ loopId }))
    .output(loop),
  install: operation({
    method: "POST",
    path: "/loops",
    operationId: "install_loop_template",
    summary: "Install an automation template",
    description: "Creates an automation from a template.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(loopTemplateInstallSchema)
    .output(loop),
  updateConfig: operation({
    method: "PUT",
    path: "/loops/{loopId}/config",
    operationId: "update_loop_config",
    summary: "Change where and how an automation runs",
    description:
      "Replaces an automation's executor, guardrails, context and trusted sources. change records why.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(
      z.object({
        loopId,
        config: loopConfigSchema,
        change: revisionChangeSchema.optional(),
      }),
    )
    .output(loop),
  setMemory: operation({
    method: "POST",
    path: "/loops/{loopId}/memory",
    operationId: "set_loop_memory",
    summary: "Remember a value for an automation",
    description:
      "Stores a value the automation reads on every run. An existing key is replaced.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        loopId,
        key: memoryKeySchema,
        value: loopMemoryEntrySchema.shape.value,
      }),
    )
    .output(loop),
  deleteMemory: operation({
    method: "DELETE",
    path: "/loops/{loopId}/memory/{key}",
    operationId: "delete_loop_memory",
    summary: "Forget an automation's value",
    description: "Removes a remembered value.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
  })
    .input(z.object({ loopId, key: memoryKeySchema }))
    .output(z.void()),
  saveLesson: loopAction(
    "lessons",
    "save_loop_lesson",
    "Teach an automation a lesson",
    "Adds a lesson the automation follows on every run. Pass the current version to replace a lesson's content.",
  )
    .input(z.object({ loopId, ...loopLessonSaveSchema.shape }))
    .output(loop),
  updateLesson: operation({
    method: "PATCH",
    path: "/loops/{loopId}/lessons/{lessonId}",
    operationId: "update_loop_lesson",
    summary: "Retire or restore a lesson",
    description:
      "Retires a lesson so the automation stops using it, or restores a retired one.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        loopId,
        lessonId,
        version: loopLessonRetireSchema.shape.version,
        retired: loopLessonRetireSchema.shape.retired,
        reason: loopLessonRetireSchema.shape.reason,
      }),
    )
    .output(loop),
  startTrial: loopAction(
    "trials",
    "start_loop_trial",
    "Try an automation change on past runs",
    "Replays recent runs with a changed automation without publishing the change.",
    {
      successStatus: 201,
      mcp: "excluded",
      reason: browserOnly,
      access: "session",
    },
  )
    .input(
      z.object({
        loopId,
        ...loopTrialStartSchema.omit({ revision: true }).shape,
      }),
    )
    .output(z.object({ trialId: id })),
  decideTrial: operation({
    method: "PATCH",
    path: "/loops/{loopId}/trials/{trialId}",
    operationId: "decide_loop_trial",
    summary: "Publish or discard a trial",
    description:
      "Publishing makes the trial's automation the current version. Discarding keeps the current one.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(
      z.object({
        loopId,
        trialId,
        state: z.enum(["published", "discarded"]),
      }),
    )
    .output(loop),
  kill: loopAction(
    "kill",
    "kill_loop",
    "Stop an automation immediately",
    "Stops its runs. No new runs start until it is revived.",
  )
    .input(z.object({ loopId }))
    .output(loop),
  revive: loopAction(
    "revive",
    "revive_loop",
    "Revive a killed automation",
    "Lets a killed automation start runs again.",
    { mcp: "excluded", reason: browserOnly, access: "session" },
  )
    .input(z.object({ loopId }))
    .output(loop),
  dryRun: loopAction(
    "dry-run",
    "start_loop_dry_run",
    "Dry-run an automation",
    "Runs the automation without changing anything. Pass runId to repeat a past run's input.",
  )
    .input(z.object({ loopId, runId: runId.nullable().default(null) }))
    .output(z.object({ runId: id })),
  getRun: operation({
    method: "GET",
    path: "/loop-runs/{runId}",
    operationId: "get_loop_run",
    summary: "Get an automation run with its transcript",
    description:
      "Returns a run with its input, context, agent transcript and whether it waits for approval or an answer.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ runId }))
    .output(loopRun),
  approveRun: runAction(
    "approve",
    "approve_loop_run",
    "Approve a waiting run",
    "Lets a run that waits for approval continue.",
  )
    .input(z.object({ runId }))
    .output(loopRun),
  answerRun: runAction(
    "answer",
    "answer_loop_run",
    "Answer a run's question",
    "Sends the answer a waiting run asked for.",
  )
    .input(z.object({ runId, value: z.string().trim().min(1).max(4_000) }))
    .output(loopRun),
  replayRun: runAction(
    "replay",
    "replay_loop_run",
    "Replay a run",
    "Starts a new run with the same input.",
  )
    .input(z.object({ runId }))
    .output(z.object({ runId: id })),
  getSettings: operation({
    method: "GET",
    path: "/loop-settings",
    operationId: "get_loop_settings",
    summary: "Get automation settings",
    description:
      "Returns whether automations may run, their code access, default placement, budgets, retention and this month's usage.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(loopSettings),
  updateSettings: operation({
    method: "PUT",
    path: "/loop-settings",
    operationId: "update_loop_settings",
    summary: "Change automation settings",
    description: "Replaces the organization's automation settings.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: "Organization settings change in the browser.",
    access: "session",
  })
    .input(loopSettingsSchema)
    .output(loopSettings),
  listSources: operation({
    method: "GET",
    path: "/loop-sources",
    operationId: "list_loop_sources",
    summary: "List event sources",
    description:
      "Lists the sources that can start automations, whether they are on and their last rejected event.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object(cursorQuery))
    .output(page(loopSource)),
  updateSource: operation({
    method: "PATCH",
    path: "/loop-sources/{source}",
    operationId: "update_loop_source",
    summary: "Turn an event source on or off",
    description: "Turns an event source on or off for the organization.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: "Organization settings change in the browser.",
    access: "session",
  })
    .input(z.object({ source, enabled: z.boolean() }))
    .output(loopSource),
  rotateSourceSecret: operation({
    method: "POST",
    path: "/loop-sources/{source}/rotate-secret",
    operationId: "rotate_loop_source_secret",
    summary: "Replace an event source's address",
    description:
      "Creates a new secret address for an event source. The old address stops working.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: "Returns a secret address that is shown once in the browser.",
    access: "session",
  })
    .input(z.object({ source }))
    .output(z.object({ source, url: z.string(), secret: z.string() })),
  listDocuments: operation({
    method: "GET",
    path: "/documents",
    operationId: "list_documents",
    summary: "List documents",
    description: "Lists the documents automations write to.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ teamId: teamId.optional(), ...cursorQuery }))
    .output(page(documentSummary)),
  createDocument: operation({
    method: "POST",
    path: "/documents",
    operationId: "create_document",
    summary: "Create a document",
    description: "Creates an empty document automations can write to.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(documentInputSchema)
    .output(documentSummary),
  getDocument: operation({
    method: "GET",
    path: "/documents/{documentId}",
    operationId: "get_document",
    summary: "Read a document",
    description: "Returns a document with its sections.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ documentId }))
    .output(loopDocument),
};
