import {
  mediaRequestSchema,
  mediaResponseSchema,
} from "@machdoch/fleet-protocol/media";
export * from "@machdoch/fleet-protocol/media";
import {
  ralphRequestSchema,
  ralphResponseSchema,
} from "@machdoch/fleet-protocol/ralph";
export * from "@machdoch/fleet-protocol/ralph";
import {
  schedulerRequestSchema,
  schedulerResponseSchema,
} from "@machdoch/fleet-protocol/scheduler";
export * from "@machdoch/fleet-protocol/scheduler";
import {
  instructionRequestSchema,
  instructionResponseSchema,
} from "@machdoch/fleet-protocol/instructions";
export * from "@machdoch/fleet-protocol/instructions";
export * from "@machdoch/fleet-protocol/operation";
import {
  workspaceRequestSchema,
  workspaceResponseSchema,
} from "@machdoch/fleet-protocol/workspace";
export * from "@machdoch/fleet-protocol/workspace";
import {
  deviceSettingsRequestSchema,
  deviceSettingsResponseSchema,
} from "@machdoch/fleet-protocol/device-settings";
export * from "@machdoch/fleet-protocol/device-settings";
export { createFleetSessionId } from "@machdoch/fleet-protocol/session-routing";
import { z } from "zod";
import { utf16String } from "@machdoch/fleet-protocol/unicode";
import { contextWindowSchema } from "@machdoch/fleet-protocol/context-window";
import { memoryApplicabilitySchema } from "@machdoch/fleet-protocol/memory-applicability";
import { speechRequestSchema, speechResponseSchema } from "@machdoch/fleet-protocol/speech";
export * from "@machdoch/fleet-protocol/speech";
import { taskTimeoutSchema } from "@machdoch/fleet-protocol/task-thinking";
import {
  MAX_GOAL_OBJECTIVE_CHARS,
  modelProviderSchema,
  runModeSchema,
  reasoningModeSchema,
  promptEnhancementModeSchema,
} from "@machdoch/fleet-protocol/runtime-options";
export {
  reasoningModeSchema,
  promptEnhancementModeSchema,
} from "@machdoch/fleet-protocol/runtime-options";
import {
  composerCommandSchema,
  composerSnapshotShape,
  composerSubmitOptionsShape,
  contextPackVariableValuesSchema,
  productAttachmentSchema,
  maximumComposerTextCharacters,
} from "@machdoch/fleet-protocol/composer-contract";
export * from "@machdoch/fleet-protocol/composer-contract";
import {
  contextPackCommandSchema,
  contextPackTextSchema,
} from "@machdoch/fleet-protocol/context-pack-contract";
export * from "@machdoch/fleet-protocol/context-pack-contract";
import { hostTelemetrySchema } from "@machdoch/fleet-protocol/telemetry";
export {
  hostTelemetrySchema,
  type HostTelemetry,
} from "@machdoch/fleet-protocol/telemetry";

export const workspaceRunsCapability = "workspace-runs.v1";
export const workspacePreviewsCapability = "workspace-previews.v1";
export const appUpdateCapability = "app-update.v1";
export const redactedRunValue = "__MACHDOCH_REDACTED__";
const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const port = z.number().int().min(1024).max(65535);
const localUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
        !url.username &&
        !url.password &&
        !url.hash &&
        Number(url.port) >= 1024
      );
    } catch {
      return false;
    }
  }, "Use an HTTP loopback URL with a port of 1024 or higher.");
const runGroup = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((value) => !/\p{Cc}/u.test(value));
const runInputValue = z
  .string()
  .max(1024)
  .refine((value) => !/\p{Cc}/u.test(value));
const runInputLabel = z.string().trim().min(1).max(120);
const runInputFields = {
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
  label: runInputLabel,
  description: z.string().max(500).optional(),
};
export const runInputSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...runInputFields,
    type: z.literal("select"),
    options: z
      .array(
        z.strictObject({
          value: runInputValue,
          label: runInputLabel.optional(),
        }),
      )
      .min(1)
      .max(64),
    default: runInputValue.optional(),
  }),
  z.strictObject({
    ...runInputFields,
    type: z.literal("text"),
    default: runInputValue.default(""),
    required: z.boolean().default(false),
  }),
  z.strictObject({
    ...runInputFields,
    type: z.literal("boolean"),
    default: z.boolean().default(false),
    trueValue: runInputValue.default("true"),
    falseValue: runInputValue.default("false"),
  }),
]);
export type RunInput = z.infer<typeof runInputSchema>;
export const runTaskSchema = z.strictObject({
  id,
  name: z.string().trim().min(1).max(120),
  kind: z.literal("task"),
  primary: z.boolean(),
  runType: z.enum(["service", "job"]).default("service"),
  group: runGroup.optional(),
  command: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    .refine((v) => !v.includes("\0")),
  workingDirectory: z
    .string()
    .max(2048)
    .refine((v) => !v.includes("\0"))
    .default("."),
  environment: z
    .record(
      z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
      z
        .string()
        .max(8000)
        .refine((v) => !v.includes("\0")),
    )
    .refine((v) => Object.keys(v).length <= 64)
    .default({}),
  hotReload: z.boolean().default(false),
  ports: z
    .array(port)
    .max(8)
    .refine((v) => new Set(v).size === v.length)
    .default([]),
  urls: z.array(localUrl).max(8).default([]),
  healthCheck: z
    .strictObject({
      kind: z.enum(["tcp", "http"]),
      host: z.enum(["localhost", "127.0.0.1", "::1"]).nullish(),
      port: port.nullish(),
      url: localUrl.nullish(),
      restartOnFailure: z.boolean(),
    })
    .refine(
      (v) => (v.kind === "tcp" ? Boolean(v.port) : Boolean(v.url)),
      "Health check target is required.",
    )
    .nullish(),
  restartPolicy: z
    .strictObject({
      onCrash: z.boolean().default(false),
      maxRestarts: z.number().int().min(0).max(20).default(5),
      windowMs: z.number().int().min(1000).max(3600000).default(60000),
      backoffMs: z.number().int().min(100).max(60000).default(1000),
      maxBackoffMs: z.number().int().min(100).max(300000).default(30000),
    })
    .refine((v) => v.maxBackoffMs >= v.backoffMs)
    .default({
      onCrash: false,
      maxRestarts: 5,
      windowMs: 60000,
      backoffMs: 1000,
      maxBackoffMs: 30000,
    }),
});
export const runDocumentSchema = z
  .strictObject({
    schemaVersion: z.literal(2),
    inputs: z.array(runInputSchema).max(64).default([]),
    configurations: z
      .array(
        z.discriminatedUnion("kind", [
          runTaskSchema,
          z.strictObject({
            id,
            name: z.string().trim().min(1).max(120),
            kind: z.literal("composite"),
            primary: z.boolean(),
            group: runGroup.optional(),
            children: z.array(id).min(1).max(16),
            startOrder: z.enum(["parallel", "sequence"]).default("parallel"),
          }),
        ]),
      )
      .max(32),
  })
  .superRefine((doc, ctx) => {
    const ids = new Set<string>();
    const children = new Set<string>();
    const inputIds = new Set(doc.inputs.map((input) => input.id));
    const fail = (message: string): void =>
      ctx.addIssue({ code: "custom", message });
    if (inputIds.size !== doc.inputs.length)
      fail("Run input ids must be unique.");
    for (const input of doc.inputs)
      if (
        input.type === "select" &&
        input.default !== undefined &&
        !input.options.some((option) => option.value === input.default)
      )
        fail("A select input default must be one of its options.");
    if (
      doc.configurations.length &&
      doc.configurations.filter((c) => c.primary).length !== 1
    )
      fail("Select exactly one primary configuration.");
    for (const c of doc.configurations) {
      if (ids.has(c.id)) fail("Configuration ids must be unique.");
      ids.add(c.id);
      if (c.kind === "task") {
        if (c.runType === "job" && (c.healthCheck || c.restartPolicy.onCrash))
          fail("Jobs cannot use a health check or restart on crash.");
        for (const text of [c.command, ...Object.values(c.environment)])
          for (const [, inputId] of text.matchAll(
            /\$\{input:([A-Za-z0-9][A-Za-z0-9_-]{0,63})\}/gu,
          ))
            if (!inputIds.has(inputId!))
              fail(`Configuration ${c.id} references an undefined input.`);
      }
      if (c.kind === "composite")
        for (const child of c.children) {
          if (
            children.has(child) ||
            !doc.configurations.some(
              (entry) => entry.id === child && entry.kind === "task",
            )
          )
            fail("Composite children must be unique tasks and cannot overlap.");
          children.add(child);
        }
    }
  });
export type RunDocument = z.infer<typeof runDocumentSchema>;
export type RunTask = z.infer<typeof runTaskSchema>;
export const runCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("save"),
    commandId: z.string().uuid(),
    document: runDocumentSchema,
    expectedRevision: z.string().max(64),
  }),
  z.strictObject({
    action: z.enum(["start", "stop", "restart"]),
    commandId: z.string().uuid(),
    configurationId: id,
  }),
]);
export type RunCommand = z.infer<typeof runCommandSchema>;
export const runSnapshotSchema = z.strictObject({
  workspace: z.string().max(12000),
  revision: z.string().max(64),
  document: runDocumentSchema,
  statuses: z
    .array(
      z.strictObject({
        id,
        state: z.enum([
          "stopped",
          "starting",
          "running",
          "unhealthy",
          "restarting",
          "crashed",
          "stopping",
        ]),
        pid: z.number().int().positive().nullable(),
        startedAt: z.number().nullable(),
        exitCode: z.number().nullable(),
        restartCount: z.number().int().nonnegative(),
        health: utf16String(240).nullable(),
        logs: z
          .array(
            z.strictObject({
              sequence: z.number(),
              at: z.number(),
              stream: z.enum(["system", "stdout", "stderr"]),
              line: z.string().max(2048),
            }),
          )
          .max(120),
      }),
    )
    .max(32),
  host: z.strictObject({
    platform: z.string().max(40),
    uptimeSeconds: z.number(),
    cpuPercent: z.number().nullable(),
    totalMemory: z.number(),
    freeMemory: z.number(),
    serviceMemory: z.number(),
  }),
});
export type RunSnapshot = z.infer<typeof runSnapshotSchema>;
export const previewTargetSchema = z.strictObject({
  workspace: z.string().trim().min(1).max(12000),
  configurationId: id,
  port,
});
export type PreviewTarget = z.infer<typeof previewTargetSchema>;

export const gatewayProtocolVersion = 4;
export const maximumGatewayMessageBytes = 4 * 1024 * 1024;
export const maximumManagedSettingsDeliveryBytes = 18 * 1024 * 1024;
export const productCapability = "product.v4";
export const productSnapshotVersion = 5;
export const managedSettingsSchemaVersion = 3;
export const legacyManagedSettingsSchemaVersion = 2;
export const maximumManagedSettingsCollectionEntries = 128;
export const maximumManagedSettingsSecrets = 128;
export const maximumManagedSettingsLayers = 8;
export const maximumManagedMcpServers = 64;
export const managedSettingsPolicyFields = [
  "model",
  "mode",
  "reasoning",
  "webSearchProvider",
  "theme",
  "density",
  "accent",
  "infinite",
  "executorTurns",
  "autopilotExecutorIterations",
] as const;
export type ManagedSettingsPolicyField =
  (typeof managedSettingsPolicyFields)[number];
export const managedSecretIdPattern = /^[a-z][a-z0-9_-]{0,63}$/;
export const managedMcpSecretIdPattern = /^mcp_[a-z0-9_-]{1,60}$/;
/** Matches one `{{secret:<id>}}` placeholder; capture group 1 is the id. */
export const managedSecretPlaceholderPattern =
  /\{\{secret:([a-z][a-z0-9_-]{0,63})\}\}/u;

export const isManagedSettingsPolicyKey = (value: string): boolean =>
  (managedSettingsPolicyFields as readonly string[]).includes(value) ||
  (value.startsWith("secret:") &&
    managedSecretIdPattern.test(value.slice("secret:".length)));

const serializedJsonBytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength;

export const serializedGatewayMessageBytes = (message: unknown): number =>
  serializedJsonBytes(message);

export interface FleetManagedSettingsDefaults {
  provider: string | null;
  model: string | null;
  mode: string | null;
  reasoning: string | null;
  webSearchProvider: string | null;
  theme: string | null;
  density: string | null;
  accent: string | null;
}

export interface FleetManagedSettingsDocument {
  defaults: FleetManagedSettingsDefaults;
  agentLimits: {
    infinite: boolean | null;
    executorTurns: number | null;
    autopilotExecutorIterations: number | null;
  };
  instructions: Array<{
    id: string;
    name: string;
    body: string;
    enabled: boolean;
    global: boolean;
    tags: string[];
  }>;
  contextPacks: Array<{
    id: string;
    name: string;
    instructions: string;
    prompt: string;
    provider: string | null;
    model: string | null;
    mode: string | null;
    reasoning: string | null;
    contextWindow?: import("./context-window.js").ContextWindow | undefined;
    temporary?: boolean | undefined;
    useWorkspaceMemory?: boolean | undefined;
    variables: Array<{
      name: string;
      defaultValue: string | null;
    }>;
    triggerPhrases: string[];
    pathPatterns: string[];
    promptEnhancementMode: "off" | "simple" | "web-search" | null;
    interviewEnabled: boolean | null;
    sessionMemoryEnabled: boolean | null;
    useGlobalMemory: boolean | null;
    uiControlEnabled: boolean | null;
  }>;
  prompts: FleetManagedPrompt[];
  /**
   * Keys whose managed value always wins. Absent in documents written before
   * schema version 3, which means every configured value is enforced.
   */
  policy?: FleetManagedSettingsPolicy | undefined;
  mcpServers?: FleetManagedMcpServer[] | undefined;
}

export interface FleetManagedSettingsPolicy {
  /** Entries are {@link ManagedSettingsPolicyField} values or `secret:<id>`. */
  enforced: string[];
}

export interface FleetManagedMcpServer {
  id: string;
  title: string | null;
  enabled: boolean;
  /** Values may contain `{{secret:<id>}}` placeholders for profile secrets. */
  transport:
    | {
        type: "stdio";
        command: string;
        args: string[];
        env: Record<string, string>;
      }
    | {
        type: "streamable-http" | "sse";
        url: string;
        headers: Record<string, string>;
      };
}

export interface FleetManagedPrompt {
  id: string;
  relativePath: string;
  content: string;
}

export interface FleetManagedSettingsLayer {
  profileId: string;
  name: string;
  revision: number;
}

export interface FleetManagedSettingsDelivery {
  schemaVersion:
    | typeof managedSettingsSchemaVersion
    | typeof legacyManagedSettingsSchemaVersion;
  managerId: string;
  /** Effective settings; with several layers this is their composition. */
  profile: {
    profileId: string;
    name: string;
    revision: number;
    document: FleetManagedSettingsDocument;
    secrets: Record<string, string>;
  } | null;
  /** Assigned profiles, highest priority first (schema version 3). */
  layers?: FleetManagedSettingsLayer[] | undefined;
}

export interface FleetManagedSettingsLayerIdentity {
  profileId: string;
  revision: number;
}

export type FleetManagedSettingsSyncReport =
  | {
      managerId: string;
      status: "applied";
      profileId: string | null;
      revision: number | null;
      layers?: FleetManagedSettingsLayerIdentity[] | undefined;
      warnings?: string[] | undefined;
    }
  | {
      managerId: string;
      status: "failed";
      profileId: string | null;
      revision: number | null;
      error: string;
      layers?: FleetManagedSettingsLayerIdentity[] | undefined;
    };

export const createFleetManagedSettingsEtag = (delivery: {
  schemaVersion?: number | undefined;
  managerId: string;
  profile: { profileId: string; revision: number } | null;
  layers?: FleetManagedSettingsLayerIdentity[] | undefined;
}): string => {
  if ((delivery.schemaVersion ?? legacyManagedSettingsSchemaVersion) >= 3) {
    const layers = delivery.profile
      ? delivery.layers?.length
        ? delivery.layers
        : [delivery.profile]
      : [];
    return layers.length
      ? `"managed-settings.v3.${delivery.managerId}.${layers.map((layer) => `${layer.profileId}.${layer.revision}`).join("+")}"`
      : `"managed-settings.v3.${delivery.managerId}.unassigned"`;
  }
  return delivery.profile
    ? `"managed-settings.${delivery.managerId}.${delivery.profile.profileId}.${delivery.profile.revision}"`
    : `"managed-settings.${delivery.managerId}.unassigned"`;
};

const identifier = z.string().trim().min(1).pipe(utf16String(240));
const commandId = z.string().trim().min(1).max(128).optional();
const shortText = z.string().trim().min(1).pipe(utf16String(240));
const text = utf16String(12_000);
const commandText = z.string().trim().min(1).pipe(utf16String(8_000));
const composerCommandText = z
  .string()
  .trim()
  .min(1)
  .pipe(utf16String(maximumComposerTextCharacters));
const workspace = z.string().trim().min(1).pipe(utf16String(12_000));
const baseCommandShape = { commandId };
const sessionCommandShape = { ...baseCommandShape, sessionId: identifier };
const taskCommandShape = { ...baseCommandShape, taskId: identifier };

const taskCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...taskCommandShape, kind: z.literal("cancel") }),
  z.strictObject({ ...taskCommandShape, kind: z.literal("retry") }),
  z.strictObject({ ...taskCommandShape, kind: z.literal("continue") }),
]);

const simpleSessionCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("reset-session-time"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("move-session-to-top"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("activate-session"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("archive-session"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("pin-session"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("duplicate-session"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("branch-session"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("delete-session"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("clear-session-history"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("clear-session-mode"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("clear-session-reasoning"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("clear-attachments"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("pause-queue"),
  }),
  z.strictObject({
    ...sessionCommandShape,
    kind: z.literal("resume-queue"),
  }),
]);

export const productMediaTargetSchema = z.enum(["image", "svg"]);
export const productMediaAspectRatioSchema = z.enum([
  "1:1",
  "4:5",
  "16:9",
  "9:16",
]);
export const productMediaOutputFormatSchema = z.enum([
  "png",
  "jpeg",
  "webp",
  "svg",
]);

const managedSettingsText = z
  .string()
  .max(128 * 1024)
  .refine((value) => !value.includes("\0"), {
    message: "Managed settings text must not contain null bytes.",
  });
const managedSettingsName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/\p{Cc}/u.test(value));
const managedSettingsListValue = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((value) => !/\p{Cc}/u.test(value));
const managedSettingsIdentifier = (prefix: "manager" | "profile") =>
  z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9_-]{24}$`));
const managedSettingsUuid = z.string().uuid();

const managedSettingsReasoningSchema = reasoningModeSchema;
const managedSettingsNullableText = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .nullable();

const managedSettingsDefaultsSchema = z
  .strictObject({
    provider: modelProviderSchema.nullable(),
    model: managedSettingsNullableText,
    mode: runModeSchema.nullable(),
    reasoning: managedSettingsReasoningSchema.nullable(),
    webSearchProvider: z
      .enum(["none", "perplexity", "tavily", "serper"])
      .nullable(),
    theme: z.enum(["dark", "light"]).nullable(),
    density: z.enum(["comfortable", "compact"]).nullable(),
    accent: z.enum(["sky", "emerald", "violet", "amber"]).nullable(),
  })
  .refine((defaults) => defaults.model === null || defaults.provider !== null, {
    message: "A default model requires a provider.",
  });

const managedSettingsInstructionSchema = z
  .strictObject({
    id: managedSettingsUuid,
    name: managedSettingsName,
    body: managedSettingsText.min(1),
    enabled: z.boolean(),
    global: z.boolean(),
    tags: z
      .array(
        managedSettingsListValue.max(80).refine((tag) => !tag.includes(",")),
      )
      .max(64),
  })
  .superRefine((instruction, context) => {
    const tags = instruction.tags.map((tag) => tag.toLocaleLowerCase());
    if (new Set(tags).size !== tags.length) {
      context.addIssue({
        code: "custom",
        message: "Instruction tags must be unique.",
      });
    }
  });

const managedSettingsContextPackSchema = z
  .strictObject({
    id: managedSettingsUuid,
    name: managedSettingsName,
    instructions: contextPackTextSchema,
    prompt: contextPackTextSchema,
    provider: modelProviderSchema.nullable(),
    model: managedSettingsNullableText,
    mode: runModeSchema.nullable(),
    reasoning: managedSettingsReasoningSchema.nullable(),
    contextWindow: contextWindowSchema.optional(),
    temporary: z.boolean().optional(),
    useWorkspaceMemory: z.boolean().optional(),
    variables: z
      .array(
        z.strictObject({
          name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,79}$/),
          defaultValue: z
            .string()
            .max(8_000)
            .refine((value) => !value.includes("\0"))
            .nullable(),
        }),
      )
      .max(64),
    triggerPhrases: z.array(managedSettingsListValue).max(64),
    pathPatterns: z.array(managedSettingsListValue).max(64),
    promptEnhancementMode: promptEnhancementModeSchema.nullable(),
    interviewEnabled: z.boolean().nullable(),
    sessionMemoryEnabled: z.boolean().nullable(),
    useGlobalMemory: z.boolean().nullable(),
    uiControlEnabled: z.boolean().nullable(),
  })
  .superRefine((pack, context) => {
    if ((pack.provider === null) !== (pack.model === null)) {
      context.addIssue({
        code: "custom",
        message: "Context pack provider and model must be set together.",
      });
    }
    if (!pack.instructions && !pack.prompt) {
      context.addIssue({
        code: "custom",
        message: "A context pack requires instructions or a prompt.",
      });
    }
    const variableNames = pack.variables.map((variable) => variable.name);
    if (new Set(variableNames).size !== variableNames.length) {
      context.addIssue({
        code: "custom",
        message: "Context pack variable names must be unique.",
      });
    }
  });

const managedSettingsPromptSchema = z.strictObject({
  id: managedSettingsUuid,
  relativePath: z
    .string()
    .trim()
    .min(1)
    .max(1_000)
    .refine(
      (value) => {
        if (
          value.includes("\\") ||
          value.startsWith("/") ||
          !value.endsWith(".prompt.md")
        ) {
          return false;
        }
        const components = value.split("/");
        return (
          components.length <= 16 &&
          components.every(
            (component) =>
              component !== "." &&
              component !== ".." &&
              /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(component),
          )
        );
      },
      { message: "Prompt path is invalid." },
    ),
  content: managedSettingsText.min(1),
});

const managedSettingsPolicySchema = z
  .strictObject({
    enforced: z
      .array(
        z.string().refine(isManagedSettingsPolicyKey, {
          message: "Managed settings policy key is invalid.",
        }),
      )
      .max(managedSettingsPolicyFields.length + maximumManagedSettingsSecrets),
  })
  .refine((policy) => new Set(policy.enforced).size === policy.enforced.length, {
    message: "Managed settings policy keys must be unique.",
  });

const managedMcpValue = z
  .string()
  .max(8_192)
  .refine((value) => !value.includes("\0"));
const managedMcpEntries = (key: z.ZodString) =>
  z
    .record(key, managedMcpValue)
    .refine((entries) => Object.keys(entries).length <= 64, {
      message: "Managed MCP servers support at most 64 entries per map.",
    });
const managedMcpUrl = z
  .string()
  .trim()
  .min(1)
  .max(4_000)
  .refine(
    (value) => {
      if (/\p{Cc}/u.test(value)) return false;
      try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "Managed MCP server URL is invalid." },
  );

export const managedMcpServerSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  title: managedSettingsNullableText,
  enabled: z.boolean(),
  transport: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("stdio"),
      command: z
        .string()
        .trim()
        .min(1)
        .max(4_000)
        .refine((value) => !/\p{Cc}/u.test(value)),
      args: z.array(managedMcpValue).max(128),
      env: managedMcpEntries(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/)),
    }),
    z.strictObject({
      type: z.enum(["streamable-http", "sse"]),
      url: managedMcpUrl,
      headers: managedMcpEntries(
        z.string().regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/),
      ),
    }),
  ]),
});

export const managedSettingsDocumentSchema = z
  .strictObject({
    defaults: managedSettingsDefaultsSchema,
    agentLimits: z.strictObject({
      infinite: z.boolean().nullable(),
      executorTurns: z.number().int().min(1).max(100_000).nullable(),
      autopilotExecutorIterations: z
        .number()
        .int()
        .min(1)
        .max(100_000)
        .nullable(),
    }),
    instructions: z
      .array(managedSettingsInstructionSchema)
      .max(maximumManagedSettingsCollectionEntries),
    contextPacks: z
      .array(managedSettingsContextPackSchema)
      .max(maximumManagedSettingsCollectionEntries),
    prompts: z
      .array(managedSettingsPromptSchema)
      .max(maximumManagedSettingsCollectionEntries),
    policy: managedSettingsPolicySchema.optional(),
    mcpServers: z
      .array(managedMcpServerSchema)
      .max(maximumManagedMcpServers)
      .optional(),
  })
  .superRefine((document, context) => {
    const mcpIds = (document.mcpServers ?? []).map((server) => server.id);
    if (new Set(mcpIds).size !== mcpIds.length) {
      context.addIssue({
        code: "custom",
        message: "MCP server ids must be unique.",
      });
    }
    const ensureUnique = (
      values: Array<{ id: string; name: string }>,
      label: string,
    ) => {
      const ids = values.map((value) => value.id);
      const names = values.map((value) => value.name.toLocaleLowerCase());
      if (
        new Set(ids).size !== ids.length ||
        new Set(names).size !== names.length
      ) {
        context.addIssue({
          code: "custom",
          message: `${label} ids and names must be unique.`,
        });
      }
    };
    ensureUnique(document.instructions, "Instruction");
    ensureUnique(document.contextPacks, "Context pack");
    const promptIds = document.prompts.map((prompt) => prompt.id);
    const promptPaths = document.prompts.map((prompt) =>
      prompt.relativePath.toLocaleLowerCase(),
    );
    if (
      new Set(promptIds).size !== promptIds.length ||
      new Set(promptPaths).size !== promptPaths.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Prompt ids and paths must be unique.",
      });
    }
  });

export const fleetManagedSettingsDeliverySchema = z
  .strictObject({
    schemaVersion: z.union([
      z.literal(managedSettingsSchemaVersion),
      z.literal(legacyManagedSettingsSchemaVersion),
    ]),
    managerId: managedSettingsIdentifier("manager"),
    layers: z
      .array(
        z.strictObject({
          profileId: managedSettingsIdentifier("profile"),
          name: managedSettingsName.max(120),
          revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        }),
      )
      .min(1)
      .max(maximumManagedSettingsLayers)
      .optional(),
    profile: z
      .strictObject({
        profileId: managedSettingsIdentifier("profile"),
        name: managedSettingsName.max(120),
        revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        document: managedSettingsDocumentSchema,
        secrets: z.record(
          z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
          z
            .string()
            .min(1)
            .max(8_192)
            .refine((value) => !value.includes("\0")),
        ),
      })
      .superRefine((profile, context) => {
        if (
          Object.keys(profile.secrets).length > maximumManagedSettingsSecrets
        ) {
          context.addIssue({
            code: "custom",
            message: "Managed settings support at most 128 secrets.",
          });
        }
      })
      .nullable(),
  })
  .superRefine((delivery, context) => {
    if (delivery.schemaVersion === legacyManagedSettingsSchemaVersion) {
      const document = delivery.profile?.document;
      if (
        delivery.layers !== undefined ||
        document?.policy !== undefined ||
        document?.mcpServers !== undefined
      ) {
        context.addIssue({
          code: "custom",
          message: "Managed settings fields require schema version 3.",
        });
      }
    }
    if (
      delivery.layers !== undefined &&
      (delivery.profile === null ||
        delivery.layers[0]?.profileId !== delivery.profile.profileId ||
        new Set(delivery.layers.map((layer) => layer.profileId)).size !==
          delivery.layers.length)
    ) {
      context.addIssue({
        code: "custom",
        message: "Managed settings layers are inconsistent.",
      });
    }
    if (serializedJsonBytes(delivery) > maximumManagedSettingsDeliveryBytes) {
      context.addIssue({
        code: "custom",
        message: "Managed settings delivery exceeds the 18 MiB payload budget.",
      });
    }
  });

export const ralphScopeSchema = z.enum(["workspace", "user"]);

export const composerHistorySelectionSchema = z.strictObject({
  index: z.number().int().min(0).max(10_000),
  prompt: utf16String(maximumComposerTextCharacters),
  attachmentIds: z.array(identifier).max(64),
  previousDraft: utf16String(maximumComposerTextCharacters),
  previousAttachmentIds: z.array(identifier).max(64),
});

export type ComposerHistorySelection = z.infer<
  typeof composerHistorySelectionSchema
>;

const ralphParameterNameSchema = z.string().refine(
  (name) => {
    const length = name.trim().length;
    return length >= 1 && length <= 240;
  },
  { message: "RALPH parameter names must contain 1 to 240 characters." },
);

const ralphParametersSchema = z
  .record(ralphParameterNameSchema, z.string().max(8_000))
  .refine((parameters) => Object.keys(parameters).length <= 64, {
    message: "RALPH runs support at most 64 parameters.",
  })
  .superRefine((parameters, context) => {
    const normalizedNames = Object.keys(parameters).map((name) => name.trim());
    if (new Set(normalizedNames).size !== normalizedNames.length) {
      context.addIssue({
        code: "custom",
        message: "RALPH parameter names must be unique after trimming.",
      });
    }
  })
  .transform((parameters) =>
    Object.fromEntries(
      Object.entries(parameters).map(([name, value]) => [name.trim(), value]),
    ),
  );

const ralphRuntimeCommandShape = {
  ...baseCommandShape,
  workspace,
  scope: ralphScopeSchema,
  provider: shortText,
  model: shortText,
  reasoning: reasoningModeSchema,
  maxTransitions: z.number().int().min(1).max(1_000_000).optional(),
};

export const projectNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u,
    "Use letters, numbers, dots, dashes, or underscores.",
  )
  .refine(
    (name) =>
      !name.endsWith(".") &&
      !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(name),
    "This folder name is reserved.",
  );

export const workspaceCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...baseCommandShape,
    kind: z.literal("create-project"),
    name: projectNameSchema,
    initializeGit: z.boolean(),
  }),
  z.strictObject({
    ...baseCommandShape,
    kind: z.literal("clone-project"),
    name: projectNameSchema,
    repository: z.string().trim().min(1).max(2048),
    branch: z.string().trim().min(1).max(240).optional(),
    shallow: z.boolean(),
  }),
  z.strictObject({
    ...baseCommandShape,
    kind: z.literal("import-project"),
    name: projectNameSchema,
  }),
  z.strictObject({
    ...baseCommandShape,
    kind: z.literal("cancel-project-operation"),
    projectId: identifier,
  }),
  z.strictObject({
    ...baseCommandShape,
    kind: z.literal("retry-project-operation"),
    projectId: identifier,
  }),
  z.strictObject({
    ...baseCommandShape,
    kind: z.literal("forget-project"),
    projectId: identifier,
  }),
]);
export type WorkspaceCommand = z.infer<typeof workspaceCommandSchema>;

export const productCommandSchema = z
  .discriminatedUnion("kind", [
    ...workspaceCommandSchema.options,
    ...taskCommandSchema.options,
    ...composerCommandSchema.options,
    ...contextPackCommandSchema.options,
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("edit-message"),
      messageId: identifier,
      prompt: composerCommandText,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("replay-message"),
      messageId: identifier,
    }),
    z.strictObject({
      ...sessionCommandShape,
      ...composerSubmitOptionsShape,
      kind: z.literal("submit-message"),
      prompt: composerCommandText,
      goalObjective: z
        .string()
        .trim()
        .min(1)
        .max(MAX_GOAL_OBJECTIVE_CHARS)
        .optional(),
      promptEnhancementMode: promptEnhancementModeSchema,
      interviewEnabled: z.boolean(),
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("open-quick-chat"),
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("create-session"),
      workspace: workspace.optional(),
      specialKind: z.literal("pose").optional(),
      poseScene: z
        .strictObject({
          aspectRatio: z.enum(["1:1", "4:5", "16:9", "9:16"]),
          people: z
            .array(
              z.strictObject({
                pose: z.enum([
                  "standing",
                  "sitting",
                  "walking",
                  "waving",
                  "arms-up",
                ]),
                x: z.number().min(0.1).max(0.9),
                y: z.number().min(0.35).max(1),
                scale: z.number().min(0.2).max(0.9),
                mirror: z.boolean(),
                joints: z
                  .array(
                    z.strictObject({
                      x: z.number().min(0).max(1),
                      y: z.number().min(0).max(1),
                    }),
                  )
                  .length(18)
                  .optional(),
              }),
            )
            .min(1)
            .max(4),
        })
        .optional(),
    }),
    ...simpleSessionCommandSchema.options,
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("rename-session"),
      title: shortText,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("tag-session"),
      tags: z.array(z.string().trim().min(1).max(64)).max(24),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("update-draft"),
      prompt: utf16String(maximumComposerTextCharacters),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("restore-prompt-history"),
      prompt: utf16String(maximumComposerTextCharacters),
      history: composerHistorySelectionSchema,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-session-model"),
      provider: shortText,
      model: shortText,
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("refresh-provider-models"),
      provider: shortText,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-session-mode"),
      mode: z.enum(["ask", "machdoch"]),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-adaptive-controller"),
      mode: z.enum(["default", "enabled", "disabled"]),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-parallel-agent-mode"),
      mode: z.enum(["disabled", "read-only", "machdoch", "native"]),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-goal-mode"),
      mode: z.enum(["machdoch", "native"]),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-session-reasoning"),
      reasoning: reasoningModeSchema,
    }),
    z.strictObject({ ...sessionCommandShape, kind: z.literal("set-session-context-window"), mode: z.union([z.literal("inherit"), contextWindowSchema]) }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-session-workspace"),
      workspace,
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("add-workspace"),
      workspace,
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("remove-workspace"),
      workspace,
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("relink-workspace"),
      workspace,
      destinationWorkspace: workspace,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("clear-session-workspace"),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-session-git-branch"),
      branch: z.string().trim().min(1).max(240),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("clear-session-git-branch"),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-prompt-enhancement-mode"),
      promptEnhancementMode: promptEnhancementModeSchema,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-interview"),
      enabled: z.boolean(),
    }),
    z.strictObject({
      ...taskCommandShape,
      kind: z.literal("cancel-prompt-enhancement"),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-session-memory"),
      enabled: z.boolean(),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("forget-session-memory"),
      memoryId: identifier,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-global-memory"),
      enabled: z.boolean(),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-workspace-memory"),
      enabled: z.boolean(),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-ui-control"),
      enabled: z.boolean(),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("remove-attachment"),
      attachmentId: identifier,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("apply-context-pack"),
      contextPackId: identifier,
      variableValues: contextPackVariableValuesSchema.optional(),
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("delete-context-pack"),
      contextPackId: identifier,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("save-message-context-pack"),
      messageId: identifier,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("speak-message"),
      messageId: identifier,
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("share-message"),
      messageId: identifier,
      targetSessionId: identifier,
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("stop-speaking"),
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("set-auto-speak"),
      enabled: z.boolean(),
    }),
    z.strictObject({
      ...sessionCommandShape,
      kind: z.literal("set-speech-input-recording"),
      enabled: z.boolean(),
    }),
    z.strictObject({
      ...ralphRuntimeCommandShape,
      kind: z.literal("ralph-run"),
      flowId: identifier,
      parameters: ralphParametersSchema,
      isolated: z.boolean().optional(),
    }),
    z.strictObject({
      ...ralphRuntimeCommandShape,
      kind: z.literal("ralph-resume-run"),
      runId: identifier,
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("generate-media"),
      prompt: commandText,
      target: productMediaTargetSchema,
      modelId: identifier,
      aspectRatio: productMediaAspectRatioSchema,
      outputCount: z.number().int().min(1).max(8),
      outputFormat: productMediaOutputFormatSchema,
      transparentBackground: z.boolean(),
    }),
    z.strictObject({
      ...baseCommandShape,
      kind: z.literal("cancel-media-run"),
      runId: identifier,
    }),
  ])
  .superRefine((command, context) => {
    if (
      command.kind === "share-message" &&
      command.targetSessionId === command.sessionId
    ) {
      context.addIssue({
        code: "custom",
        path: ["targetSessionId"],
        message: "Choose a different chat.",
      });
    }
    if (
      command.kind === "generate-media" &&
      !(
        (command.target === "image" &&
          ["png", "jpeg", "webp"].includes(command.outputFormat)) ||
        (command.target === "svg" && command.outputFormat === "svg")
      )
    ) {
      context.addIssue({
        code: "custom",
        path: ["outputFormat"],
        message: "Output format must be compatible with the media target.",
      });
    }
  });

export type ProductCommand = z.infer<typeof productCommandSchema>;
export type ProductCommandKind = ProductCommand["kind"];

const timestamp = z.number().int().nonnegative();
const optionalTimestamp = timestamp.optional();

export const productMemoryEntrySchema = z.strictObject({
  applicability: memoryApplicabilitySchema.optional(),
  id: identifier,
  content: text,
  createdAt: timestamp,
  sourceSession: z
    .strictObject({
      id: identifier,
      title: text,
    })
    .optional(),
});

export type ProductMemoryEntry = z.infer<typeof productMemoryEntrySchema>;

export const productGoalSchema = z.strictObject({
  id: identifier,
  objective: z.string().trim().min(1).max(MAX_GOAL_OBJECTIVE_CHARS),
  mode: z.enum(["machdoch", "native"]),
  status: z.enum(["active", "paused", "blocked", "budget-limited", "complete"]),
  turns: z.number().int().nonnegative(),
  tokensUsed: z.number().int().nonnegative(),
  elapsedMs: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().optional(),
  tokenBudget: z.number().int().positive().optional(),
  turnBudget: z.number().int().positive().optional(),
  timeBudgetMs: z.number().int().positive().optional(),
  costBudgetUsd: z.number().positive().optional(),
  verifiedRequirements: z.number().int().nonnegative().optional(),
  totalRequirements: z.number().int().nonnegative().optional(),
  reason: text,
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type ProductGoal = z.infer<typeof productGoalSchema>;

export const productSessionSchema = z.strictObject({
  id: identifier,
  title: text,
  status: shortText,
  workspace: workspace.optional(),
  gitBranch: utf16String(240).optional(),
  provider: utf16String(240),
  model: utf16String(240),
  mode: utf16String(240).optional(),
  effectiveMode: utf16String(240),
  parallelAgentMode: z
    .enum(["disabled", "read-only", "machdoch", "native"])
    .optional(),
  goalMode: z.enum(["machdoch", "native"]).optional(),
  reasoning: utf16String(240).optional(),
  effectiveReasoning: utf16String(240).optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
  archivedAt: optionalTimestamp,
  pinnedAt: optionalTimestamp,
  tags: z.array(z.string().max(64)).max(24),
  messageCount: z.number().int().nonnegative(),
  promptHistoryCount: z.number().int().nonnegative(),
  attachmentCount: z.number().int().nonnegative(),
  runningTaskId: identifier.optional(),
  canRename: z.boolean(),
  canResetTime: z.boolean().optional(),
  canMoveToTop: z.boolean().optional(),
  unread: z.boolean().optional(),
  needsInput: z.boolean().optional(),
  canDelete: z.boolean(),
  canArchive: z.boolean(),
  canPin: z.boolean(),
  canDuplicate: z.boolean(),
  canBranch: z.boolean(),
  specialKind: utf16String(240).optional(),
});

export type ProductSession = z.infer<typeof productSessionSchema>;

const traceEntrySchema = z.strictObject({
  label: text,
  detail: text,
  tone: utf16String(240).optional(),
  timestamp: optionalTimestamp,
});

export const productMessageSchema = z.strictObject({
  mcpAppIds: z.array(z.string().uuid()).max(100).optional(),
  id: identifier,
  role: z.string().max(64),
  content: text,
  rawContent: text.optional(),
  originalPrompt: text.optional(),
  workspace: workspace.nullable().optional(),
  createdAt: optionalTimestamp,
  taskId: identifier.optional(),
  taskAction: z
    .strictObject({
      kind: z.enum(["retry-task", "continue-task"]),
      objective: text,
    })
    .optional(),
  presentation: z.enum(["message", "prompt-enhancement"]),
  attachments: z.array(productAttachmentSchema).max(64),
  source: z
    .strictObject({
      kind: z.string().max(64),
      status: z.string().max(64).optional(),
      title: text.optional(),
      summary: text.optional(),
      mode: z.string().max(64).optional(),
      entries: z.array(traceEntrySchema).max(24),
      timeline: z.array(traceEntrySchema).max(40),
      timeout: taskTimeoutSchema.optional(),
    })
    .optional(),
  actions: z.strictObject({
    canEdit: z.boolean().optional(),
    canReplay: z.boolean().optional(),
    canRetry: z.boolean(),
    canContinue: z.boolean(),
    canSaveAsContextPack: z.boolean(),
    canSpeak: z.boolean(),
    isSpeaking: z.boolean(),
  }),
});

export type ProductMessage = z.infer<typeof productMessageSchema>;

const runtimeCapabilitySchema = z.strictObject({
  available: z.boolean(),
  reason: text.optional(),
});

const schedulerJobSchema = z.strictObject({
  id: identifier,
  name: text,
  status: z.string().max(64),
  schedule: text,
  promptPreview: text,
  nextRunAt: optionalTimestamp,
  lastStartedAt: optionalTimestamp,
  lastFinishedAt: optionalTimestamp,
});

const schedulerRunSchema = z.strictObject({
  id: identifier,
  jobId: identifier,
  source: z.string().max(64),
  status: z.string().max(64),
  scheduledFor: timestamp,
  updatedAt: timestamp,
  attempt: z.number().int().nonnegative(),
  maxAttempts: z.number().int().nonnegative(),
  startedAt: optionalTimestamp,
  finishedAt: optionalTimestamp,
  nextAttemptAt: optionalTimestamp,
  error: text.optional(),
  summary: text.optional(),
});

const productModelProviderSchema = z.strictObject({
  provider: utf16String(240),
  label: text,
  available: z.boolean(),
  loading: z.boolean().optional(),
  error: text.optional(),
  models: z
    .array(
      z.strictObject({
        id: utf16String(240),
        label: text,
        reasoningOptions: z.array(reasoningModeSchema).min(1).max(10),
      }),
    )
    .max(256),
});

export const ralphVariableTypeSchema = z.enum([
  "string",
  "text",
  "path",
  "file",
  "files",
  "url",
  "number",
  "boolean",
  "image",
  "images",
  "model",
  "provider",
  "pack",
]);

const productRalphFlowSchema = z.strictObject({
  id: identifier,
  alias: identifier.optional(),
  name: text,
  scope: ralphScopeSchema,
  description: text.optional(),
  blockCount: z.number().int().nonnegative(),
  edgeCount: z.number().int().nonnegative(),
  variables: z
    .array(
      z.strictObject({
        name: identifier,
        type: ralphVariableTypeSchema,
        default: text.optional(),
        required: z.boolean(),
      }),
    )
    .max(64),
  maxTransitions: z.number().int().min(1).max(1_000_000).optional(),
});

const productRalphRunSchema = z.strictObject({
  id: identifier,
  flowId: identifier,
  flowName: text,
  scope: ralphScopeSchema,
  status: z.enum([
    "running",
    "completed",
    "crashed",
    "blocked",
    "stopped",
    "waiting-for-input",
    "abandoned",
    "partial",
  ]),
  summary: text,
  worktreePath: text.optional(),
  createdAt: timestamp,
  finishedAt: optionalTimestamp,
  blockCount: z.number().int().nonnegative(),
  eventCount: z.number().int().nonnegative(),
  taskId: identifier.optional(),
  cancellable: z.boolean(),
  recoverable: z.boolean(),
});

export const productRalphSchema = z.strictObject({
  editorAvailable: z.boolean().optional(),
  workspaceRoot: workspace.optional(),
  loading: z.boolean(),
  error: text.optional(),
  flows: z.array(productRalphFlowSchema).max(160),
  runs: z.array(productRalphRunSchema).max(160),
  updatedAt: timestamp,
});

export type ProductRalph = z.infer<typeof productRalphSchema>;

const productMediaModelSchema = z.strictObject({
  id: identifier,
  label: text,
  target: z.enum(["local", "remote"]),
  targets: z.array(productMediaTargetSchema).min(1).max(2),
  recommended: z.boolean(),
  costHint: text.optional(),
});

const productMediaAssetSchema = z.strictObject({
  id: identifier,
  runId: identifier,
  kind: z.enum(["image", "video", "vector", "report", "audio", "splat", "mesh"]),
  mimeType: z.string().max(80),
  byteSize: z.number().int().nonnegative(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  createdAt: z.string().max(80),
  previewDataUrl: z
    .string()
    .max(120_000)
    .refine((value) => value.startsWith("data:image/"))
    .optional(),
  tags: z.array(z.string().max(80)).max(8),
});

const productMediaRunSchema = z.strictObject({
  id: identifier,
  status: z.enum([
    "queued",
    "running",
    "waiting-for-review",
    "canceling",
    "completed",
    "failed",
    "canceled",
  ]),
  createdAt: z.string().max(80),
  updatedAt: z.string().max(80),
  prompt: text,
  modelLabel: text,
  target: z.enum(["local", "remote"]).nullable(),
  outputCount: z.number().int().nonnegative(),
  progress: z.number().min(0).max(1),
  currentStep: text,
  error: text.optional(),
});

export const productMediaSchema = z.strictObject({
  loading: z.boolean(),
  error: text.optional(),
  runtimeMode: z.enum(["native", "browser-preview"]).optional(),
  generation: z.strictObject({
    prompt: z.string().max(8_000),
    target: productMediaTargetSchema,
    modelId: identifier.optional(),
    aspectRatio: productMediaAspectRatioSchema,
    outputCount: z.number().int().min(1).max(8),
    outputFormat: productMediaOutputFormatSchema,
    transparentBackground: z.boolean(),
    available: z.boolean(),
    unavailableReason: text.optional(),
  }),
  models: z.array(productMediaModelSchema).max(128),
  assets: z.array(productMediaAssetSchema).max(48),
  assetCount: z.number().int().nonnegative(),
  runs: z.array(productMediaRunSchema).max(80),
  runCount: z.number().int().nonnegative(),
  busy: z.boolean(),
  updatedAt: timestamp,
});

export type ProductMedia = z.infer<typeof productMediaSchema>;

export const projectSchema = z.strictObject({
  id: z.string().uuid(),
  name: projectNameSchema,
  kind: z.enum(["empty", "git", "imported"]),
  status: z.enum(["creating", "cloning", "ready", "failed", "cancelled"]),
  repository: z.string().max(2048).optional(),
  branch: utf16String(240).optional(),
  shallow: z.boolean().optional(),
  initializeGit: z.boolean().optional(),
  error: z.string().max(1000).optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type FleetProject = z.infer<typeof projectSchema>;

export const projectLibrarySchema = z.strictObject({
  root: workspace,
  projects: z
    .array(
      projectSchema.extend({
        workspace,
        progress: z.string().max(500).optional(),
      }),
    )
    .max(100),
  maximumProjects: z.number().int().positive(),
  maximumConcurrentOperations: z.number().int().positive(),
});

export const productShellSchema = z.strictObject({
  sessionRoutingAvailable: z.boolean().optional(),
  workspaceToolsMode: z.enum(["full", "library"]).optional(),
  projectLibrary: projectLibrarySchema.optional(),
  poseSceneSvg: z.string().max(64_000).optional(),
  version: z.literal(productSnapshotVersion),
  capturedAt: timestamp,
  activeSessionId: identifier.optional(),
  sessions: z.array(productSessionSchema).max(80),
  workspaces: z
    .array(
      z.strictObject({
        root: workspace,
        label: text,
        sessionCount: z.number().int().nonnegative(),
      }),
    )
    .max(128),
  visibleMessages: z.array(productMessageSchema).max(80),
  composer: z
    .strictObject({
      ...composerSnapshotShape,
      sessionId: identifier,
      draft: z.string().max(8_000),
      history: z
        .array(
          z.strictObject({
            index: z.number().int().min(0).max(10_000),
            prompt: z.string().max(8_000),
            attachments: z.array(productAttachmentSchema).max(64),
          }),
        )
        .max(30)
        .optional(),
      provider: utf16String(240),
      providerLabel: text,
      model: utf16String(240),
      modelLabel: text,
      modelCatalogLoading: z.boolean(),
      modelCatalog: z.array(productModelProviderSchema).max(32),
      mode: z.enum(["ask", "machdoch"]),
      defaultMode: z.enum(["ask", "machdoch"]),
      adaptiveController: z
        .strictObject({
          override: z.boolean().nullable(),
          defaultEnabled: z.boolean().nullable(),
        })
        .optional(),
      parallelAgentMode: z
        .enum(["disabled", "read-only", "machdoch", "native"])
        .optional(),
      availableParallelAgentModes: z
        .array(z.enum(["disabled", "read-only", "machdoch", "native"]))
        .optional(),
      goalMode: z.enum(["machdoch", "native"]).optional(),
      availableGoalModes: z.array(z.enum(["machdoch", "native"])).optional(),
      goal: productGoalSchema.nullable().optional(),
      reasoning: reasoningModeSchema,
      defaultReasoning: reasoningModeSchema,
      contextWindow: contextWindowSchema.optional(),
      workspaceContextWindow: contextWindowSchema.optional(),
      contextWindowTokens: z.number().int().positive().nullable().optional(),
      longContextWindowTokens: z.number().int().positive().nullable().optional(),
      reasoningOptions: z.array(reasoningModeSchema).min(1).max(10),
      promptEnhancementMode: promptEnhancementModeSchema,
      interviewEnabled: z.boolean(),
      interviewAvailable: z.boolean(),
      workspace: workspace.optional(),
      workspaceLabel: text,
      canSend: z.boolean(),
      sendDisabledReason: text.optional(),
      isExecuting: z.boolean(),
      sessionMemoryEnabled: z.boolean(),
      sessionMemory: z.array(productMemoryEntrySchema).max(24),
      workspaceMemoryAvailable: z.boolean().optional(),
      workspaceMemoryEnabled: z.boolean().optional(),
      globalMemoryAvailable: z.boolean(),
      globalMemoryEnabled: z.boolean(),
      uiControlAvailable: z.boolean(),
      uiControlEnabled: z.boolean(),
      uiControlDescription: text,
      attachments: z.array(productAttachmentSchema).max(64),
      chooserProviders: z.array(utf16String(240)).max(32),
      matchedContextPackIds: z
        .array(identifier)
        .max(maximumManagedSettingsCollectionEntries),
    })
    .optional(),
  runtime: z
    .strictObject({
      loading: z.boolean(),
      error: text.optional(),
      hasAnyProvider: z.boolean(),
      providerStatuses: z
        .array(
          z.strictObject({
            provider: utf16String(240),
            available: z.boolean(),
            reason: text.optional(),
          }),
        )
        .max(32),
      mode: utf16String(240).optional(),
      reasoning: utf16String(240).optional(),
      uiControl: runtimeCapabilitySchema.optional(),
      webSearch: runtimeCapabilitySchema.optional(),
    })
    .optional(),
  scheduler: z
    .strictObject({
      workspaceRoot: workspace.optional(),
      loading: z.boolean(),
      error: text.optional(),
      jobs: z.array(schedulerJobSchema).max(80),
      runs: z.array(schedulerRunSchema).max(120),
      updatedAt: timestamp,
    })
    .optional(),
  ralph: productRalphSchema.optional(),
  contextPacks: z
    .array(
      z.strictObject({
        id: identifier,
        name: text,
        scope: z.enum(["workspace", "global"]).optional(),
        scopeLabel: text.optional(),
        workspace: workspace.optional(),
        instructionsPreview: text,
        promptPreview: text,
        attachmentCount: z.number().int().nonnegative(),
        variables: z.array(utf16String(240)).max(64),
        matched: z.boolean(),
        provider: utf16String(240).optional(),
        model: utf16String(240).optional(),
        mode: utf16String(240).optional(),
        reasoning: utf16String(240).optional(),
        promptEnhancementMode: utf16String(240).optional(),
        interviewEnabled: z.boolean().optional(),
        sessionMemoryEnabled: z.boolean().optional(),
        useGlobalMemory: z.boolean().optional(),
        uiControlEnabled: z.boolean().optional(),
      }),
    )
    .max(maximumManagedSettingsCollectionEntries),
  instructions: z
    .strictObject({
      loading: z.boolean(),
      revision: z.number().int().nonnegative().optional(),
      error: text.optional(),
      profiles: z
        .array(
          z.strictObject({
            id: identifier,
            name: text,
            description: text.optional(),
            body: text.optional(),
            enabled: z.boolean(),
            global: z.boolean(),
            tags: z.array(z.string().max(80)).max(64),
          }),
        )
        .max(128),
    })
    .optional(),
  promptHistory: z.array(z.string().max(8_000)).max(30),
  voice: z
    .strictObject({
      supported: z.boolean(),
      autoSpeakResponses: z.boolean(),
      speakingMessageId: identifier.optional(),
      speechInputSupported: z.boolean(),
      speechInputEnabled: z.boolean(),
      speechInputRecording: z.boolean(),
      speechInputBusy: z.boolean(),
      speechInputStatus: text.optional(),
    })
    .optional(),
  quickTask: z
    .strictObject({
      status: z.string().max(64),
      draft: z.string().max(8_000),
      isExecuting: z.boolean(),
      provider: utf16String(240),
      model: utf16String(240),
      autopilotEnabled: z.boolean(),
      globalMemoryEnabled: z.boolean(),
      uiControlEnabled: z.boolean(),
      attachmentCount: z.number().int().nonnegative(),
    })
    .optional(),
  media: productMediaSchema.optional(),
});

export type ProductShell = z.infer<typeof productShellSchema>;

const taskSessionSchema = z.strictObject({
  taskId: identifier,
  task: text,
  mode: z.string().max(64),
  state: z.string().max(64),
  message: text,
  cancellable: z.boolean(),
  startedAt: timestamp,
  updatedAt: timestamp,
  progressCount: z.number().int().nonnegative(),
  logs: z.array(
    z.strictObject({
      createdAt: timestamp,
      stream: z.string().max(64),
      toolName: utf16String(240).optional(),
      chunk: text,
    }),
  ),
  timeline: z.array(
    z.strictObject({
      createdAt: timestamp,
      kind: z.string().max(64),
      phase: z.string().max(64),
      label: text,
      detail: text.optional(),
      tone: z.string().max(64).optional(),
      toolName: utf16String(240).optional(),
    }),
  ),
});

export const productSnapshotSchema = z.strictObject({
  telemetry: hostTelemetrySchema.optional(),
  enabled: z.boolean(),
  serverTime: timestamp,
  eventId: timestamp,
  sessions: z.array(taskSessionSchema).max(128),
  commands: z
    .array(
      z.strictObject({
        commandId: identifier,
        kind: z.string().max(64),
        taskId: identifier.optional(),
        sessionId: identifier.optional(),
        promptPreview: text.optional(),
        title: text.optional(),
        targetPreview: text.optional(),
        createdAt: timestamp,
      }),
    )
    .max(100),
  shell: productShellSchema.optional(),
});

export type ProductSnapshot = z.infer<typeof productSnapshotSchema>;

export const commandReceiptSchema = z.strictObject({
  commandId: identifier,
  duplicate: z.boolean(),
});

export type CommandReceipt = z.infer<typeof commandReceiptSchema>;

export const hostRequestSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("deviceSettings"),
    request: deviceSettingsRequestSchema,
  }),
  z.strictObject({
    type: z.literal("workspace"),
    request: workspaceRequestSchema,
  }),
  z.strictObject({
    type: z.literal("instructions"),
    request: instructionRequestSchema,
  }),
  z.strictObject({ type: z.literal("speech"), request: speechRequestSchema }),
  z.strictObject({ type: z.literal("media"), request: mediaRequestSchema }),
  z.strictObject({ type: z.literal("ralph"), request: ralphRequestSchema }),
  z.strictObject({
    type: z.literal("scheduler"),
    request: schedulerRequestSchema,
  }),
  z.strictObject({
    type: z.literal("getWorkspaceRuns"),
    workspace,
    includeLogs: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("executeWorkspaceRun"),
    workspace,
    command: runCommandSchema,
  }),
  z.strictObject({
    type: z.literal("validatePreviewTarget"),
    target: previewTargetSchema,
  }),
  z.strictObject({
    type: z.literal("openPreviewTunnel"),
    target: previewTargetSchema,
    tunnelId: z.string().uuid(),
    token: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.strictObject({ type: z.literal("getProductSnapshot") }),
  z.strictObject({
    type: z.literal("executeProductCommand"),
    command: productCommandSchema,
  }),
  z.strictObject({ type: z.literal("installUpdate") }),
]);

export type HostRequest = z.infer<typeof hostRequestSchema>;

export const hostResponseSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("deviceSettings"),
    response: deviceSettingsResponseSchema,
  }),
  z.strictObject({
    type: z.literal("workspace"),
    response: workspaceResponseSchema,
  }),
  z.strictObject({
    type: z.literal("instructions"),
    response: instructionResponseSchema,
  }),
  z.strictObject({ type: z.literal("speech"), response: speechResponseSchema }),
  z.strictObject({ type: z.literal("media"), response: mediaResponseSchema }),
  z.strictObject({ type: z.literal("ralph"), response: ralphResponseSchema }),
  z.strictObject({
    type: z.literal("scheduler"),
    response: schedulerResponseSchema,
  }),
  z.strictObject({
    type: z.literal("workspaceRuns"),
    snapshot: runSnapshotSchema,
  }),
  z.strictObject({ type: z.literal("previewTunnelReady") }),
  z.strictObject({ type: z.literal("previewTargetReady") }),
  z.strictObject({
    type: z.literal("productSnapshot"),
    snapshot: productSnapshotSchema,
  }),
  z.strictObject({
    type: z.literal("commandAccepted"),
    receipt: commandReceiptSchema,
  }),
  z.strictObject({
    type: z.literal("appUpdate"),
    status: z.enum(["current", "installing"]),
    version: z.string().trim().min(1).max(40),
  }),
  z.strictObject({
    type: z.literal("error"),
    code: z.enum(["invalidRequest", "conflict", "unavailable", "internal"]),
    message: text,
  }),
]);

export type HostResponse = z.infer<typeof hostResponseSchema>;

export const managerMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("request"),
    requestId: identifier,
    request: hostRequestSchema,
  }),
  z.strictObject({ type: z.literal("disconnect"), reason: text }),
]);

export type ManagerMessage = z.infer<typeof managerMessageSchema>;

const hostMessageShapeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("hello"),
    instanceId: identifier,
    protocolVersion: z.literal(gatewayProtocolVersion),
    productVersion: z.string().trim().min(1).max(40),
    capabilities: z.array(z.string().min(1).max(64)).max(16),
  }),
  z.strictObject({ type: z.literal("heartbeat"), sentAt: timestamp }),
  z.strictObject({
    type: z.literal("response"),
    requestId: identifier,
    response: hostResponseSchema,
  }),
]);

export const hostMessageSchema = hostMessageShapeSchema.superRefine(
  (message, context) => {
    if (serializedGatewayMessageBytes(message) > maximumGatewayMessageBytes) {
      context.addIssue({
        code: "custom",
        message: "Gateway message exceeds the 4 MiB payload budget.",
      });
    }
  },
);

export type HostMessage = z.infer<typeof hostMessageSchema>;
