import { createHash } from "node:crypto";
import { workspaceLibraryCapability } from "@machdoch/fleet-protocol/workspace-library";
import {
  speechRequestSchema,
  speechCapability,
  mediaRequestSchema,
  ralphRequestSchema,
  ralphEditorCapability,
  schedulerRequestSchema,
  schedulerEditorCapability,
  instructionRequestSchema,
  instructionEditorCapability,
  workspaceRequestSchema,
  workspaceToolsCapability,
  maximumWorkspaceRequestBodyBytes,
  deviceSettingsRequestSchema,
  deviceSettingsCapability,
  maximumDeviceSettingsRequestBodyBytes,
  hostRequestSchema,
  appUpdateCapability,
} from "@machdoch/fleet-protocol";
import {
  createFleetManagedSettingsEtag,
  gatewayProtocolVersion,
  legacyManagedSettingsSchemaVersion,
  managedMcpSecretIdPattern,
  managedSettingsPolicyFields,
  managedSettingsSchemaVersion,
  maximumManagedMcpServers,
  maximumManagedSettingsDeliveryBytes,
  maximumManagedSettingsLayers,
  maximumManagedSettingsSecrets,
  productCommandSchema,
  runCommandSchema,
  type FleetManagedSettingsDelivery,
  type FleetManagedSettingsSyncReport,
} from "@machdoch/fleet-protocol";
import {
  composeManagedSettingsLayers,
  toLegacyManagedSettingsDocument,
} from "@machdoch/fleet-protocol/managed-settings";
import { AuthenticationError } from "@pureportal/oauth";
import { z } from "zod";
import { handleCloudApi } from "./cloud/api";
import { isIntegrationRoute } from "./cloud/integrations/integration-routes";
import { cloudDesktopClient } from "./cloud/identity";
import { streamSpeechAudio } from "./speech-audio";
import { scopeSpeechRequest } from "./speech-identity";
import {
  captureEnrollmentSettings,
  listEnrollmentSettings,
  readEnrollmentSettings,
  requestSnapshotRefresh,
  snapshotStatus,
  uploadSnapshotSettings,
} from "./enrollment-settings";
import {
  applySettingsItem,
  settingsItemKinds,
  settingsItemLabels,
  SettingsItemConflictError,
} from "../lib/settings-items";
import {
  createProposal,
  getPendingProposal,
  listProposals,
  resolveProposal,
  SettingsProposalLimitError,
} from "./settings-proposals";
import packageJson from "../../package.json";
import { productVersionStatus } from "../lib/product-version";
import {
  agentAccessSchema,
  canSeeClient,
  canUseClient,
} from "../lib/client-access";
import { collectFleetStatus } from "./fleet-status";
import { fleetSessionRequestSchema } from "../lib/fleet-session-routing";
import { openFleetSession } from "./fleet-sessions";
import {
  relayInstanceRequest as relay,
  requireManagedInstance,
  requireUsableInstance,
  throwHostError,
} from "./instance-relay";
import { getPreviewHub, previewOpenSchema } from "./previews";
import {
  createId,
  createSecret,
  hashSecret,
  validateId,
  validateSecret,
} from "./crypto";
import { nowSeconds } from "./database";
import { errorResponse, HttpError } from "./errors";
import {
  FleetStoreError,
  type EnrollmentGrant,
  type EnrollmentInput,
  type FleetInstance,
} from "./fleet-store";
import { getCloudRuntime } from "./cloud/runtime";
import {
  bearerToken,
  cookieValue,
  sessionCookieName,
  requestAccess,
  requireMember,
  requireMemberMutation,
  requireMutation,
  requireManager,
} from "./request-auth";
import { getRuntime, type FleetRuntime } from "./runtime";
import {
  emptySettingsDocument,
  isCatalogSecretId,
  isSecretId,
  normalizeChangeSummary,
  normalizeProfileDescription,
  normalizeProfileName,
  normalizeSecret,
  secretDescriptors,
  SettingsValidationError,
  shortenText,
  validateSettingsDocument,
  validateSettingsItem,
  type ManagedSettingsDocument,
} from "./settings";
import {
  SettingsStoreError,
  type SettingsDelivery,
  type SettingsProfile,
} from "./settings-store";
import {
  maximumMediaRequestBodyBytes,
  maximumFleetSessionRequestBodyBytes,
} from "./request-limits";

const productOperationSchemas = {
  speech: speechRequestSchema,
  deviceSettings: deviceSettingsRequestSchema,
  media: mediaRequestSchema,
  ralph: ralphRequestSchema,
  scheduler: schedulerRequestSchema,
  instructions: instructionRequestSchema,
  workspace: workspaceRequestSchema,
};
const productOperationCapabilities: Partial<
  Record<
    keyof typeof productOperationSchemas,
    { capability: string; message: string }
  >
> = {
  speech: {
    capability: speechCapability,
    message: "Update this device to use Text to Speech remotely.",
  },
  deviceSettings: {
    capability: deviceSettingsCapability,
    message: "Device settings require a native client.",
  },
  ralph: {
    capability: ralphEditorCapability,
    message: "Update this device to edit RALPH flows.",
  },
  scheduler: {
    capability: schedulerEditorCapability,
    message: "Update this device to manage scheduled jobs.",
  },
  instructions: {
    capability: instructionEditorCapability,
    message: "Update this device to edit instructions.",
  },
  workspace: {
    capability: workspaceToolsCapability,
    message: "Workspace tools require a native client.",
  },
};
const maximumSettingsSyncReportBodyBytes = 16 * 1024;
const enrollmentSchema = z.strictObject({
  displayName: z.string(),
  instanceSecret: z.string(),
  productVersion: z.string(),
  protocolVersion: z.number().int(),
});
const createProfileSchema = z.strictObject({
  name: z.unknown(),
  description: z.unknown().optional(),
  sourceInstanceId: z.string().optional(),
});
const updateProfileSchema = z.strictObject({
  expectedRevision: z.number().int().positive(),
  name: z.unknown(),
  description: z.unknown().optional(),
  document: z.unknown(),
  changeSummary: z.unknown().optional(),
});
const expectedRevisionSchema = z.strictObject({
  expectedRevision: z.number().int().positive(),
});
const secretSchema = expectedRevisionSchema.extend({ value: z.unknown() });
const managerIdValueSchema = z
  .string()
  .refine((value) => validateId(value, "manager"));
const profileIdValueSchema = z
  .string()
  .refine((value) => validateId(value, "profile"));
const assignmentSchema = z.union([
  z.strictObject({ profileId: z.string().nullable() }),
  z.strictObject({
    profileIds: z
      .array(profileIdValueSchema)
      .max(maximumManagedSettingsLayers)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
]);
const settingsSyncLayersSchema = z
  .array(
    z.strictObject({
      profileId: profileIdValueSchema,
      revision: z.number().int().positive(),
    }),
  )
  .min(1)
  .max(maximumManagedSettingsLayers);
function layersMatchReportIdentity(value: {
  profileId: string | null;
  revision: number | null;
  layers?: Array<{ profileId: string; revision: number }> | undefined;
}): boolean {
  return (
    value.layers === undefined ||
    (value.layers[0]?.profileId === value.profileId &&
      value.layers[0]?.revision === value.revision)
  );
}
const proposalSchema = z.strictObject({
  kind: z.enum(settingsItemKinds),
  item: z.unknown(),
  note: z
    .string()
    .trim()
    .refine((value) => [...value].length <= 500)
    .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value.replaceAll("\n", " ")))
    .optional(),
});
const acceptProposalSchema = z.strictObject({
  profileId: profileIdValueSchema,
  expectedRevision: z.number().int().positive(),
  resolution: z.enum(["add", "replace", "keep-both"]),
});
const appliedSettingsSyncReportSchema = z
  .strictObject({
    managerId: managerIdValueSchema,
    status: z.literal("applied"),
    profileId: profileIdValueSchema.nullable(),
    revision: z.number().int().positive().nullable(),
    layers: settingsSyncLayersSchema.optional(),
    warnings: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .refine((value) => [...value].length <= 500)
          .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value)),
      )
      .max(32)
      .optional(),
  })
  .refine(
    (value) => (value.profileId === null) === (value.revision === null),
    "Applied settings identity is invalid.",
  )
  .refine(layersMatchReportIdentity, "Applied settings layers are invalid.");
const failedSettingsSyncReportSchema = z
  .strictObject({
    managerId: managerIdValueSchema,
    status: z.literal("failed"),
    profileId: profileIdValueSchema.nullable(),
    revision: z.number().int().positive().nullable(),
    error: z
      .string()
      .trim()
      .min(1)
      .refine((value) => [...value].length <= 1_000)
      .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value)),
    layers: settingsSyncLayersSchema.optional(),
  })
  .refine(
    (value) => (value.profileId === null) === (value.revision === null),
    "Failed settings identity is invalid.",
  )
  .refine(layersMatchReportIdentity, "Failed settings layers are invalid.");
const settingsSyncReportSchema = z.union([
  appliedSettingsSyncReportSchema,
  failedSettingsSyncReportSchema,
]);

export interface ApiRequestContext {
  clientAddress: string;
}

export async function handleApiRequest(
  request: Request,
  context: ApiRequestContext,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (
    pathname.startsWith("/api/v1/") ||
    pathname === "/api/docs" ||
    pathname === "/mcp" ||
    pathname.startsWith("/.well-known/oauth-") ||
    isIntegrationRoute(pathname)
  )
    return handleCloudApi(request, context.clientAddress);
  let response: Response;
  try {
    const runtime = getRuntime();
    const url = new URL(request.url);
    const path = apiPath(url.pathname);
    const token = cookieValue(request, sessionCookieName);
    response =
      token && path[0] !== "client" && path[0] !== "enroll"
        ? await runtime.database.withSession(hashSecret(token), () =>
            routeApi(runtime, request, path),
          )
        : await routeApi(runtime, request, path);
  } catch (error) {
    response = errorResponse(
      error instanceof SettingsValidationError
        ? new HttpError(400, error.message)
        : error,
    );
  }
  applyApiResponseHeaders(response);
  return response;
}

async function routeApi(
  runtime: FleetRuntime,
  request: Request,
  path: string[],
): Promise<Response> {
  const method = request.method;
  if (method === "POST" && matches(path, "enrollment-keys")) {
    return await createEnrollmentKey(runtime, request);
  }
  if (method === "GET" && matches(path, "enrollment-keys")) {
    await requireManager(runtime, request);
    return Response.json({
      grants: await runtime.fleetStore.listEnrollmentGrants(nowSeconds()),
    });
  }
  if (
    method === "DELETE" &&
    path[0] === "enrollment-keys" &&
    path.length === 2
  ) {
    await requireMutation(runtime, request);
    const grantId = path[1] ?? "";
    if (
      !validateId(grantId, "grant") ||
      !(await runtime.fleetStore.revokeEnrollmentGrant(grantId, nowSeconds()))
    ) {
      throw new HttpError(404, "Enrollment key is no longer available.");
    }
    return Response.json({ ok: true });
  }
  if (method === "POST" && matches(path, "enroll"))
    return await enroll(runtime, request);
  if (method === "GET" && matches(path, "instances"))
    return await listInstances(runtime, request);
  if (method === "GET" && matches(path, "fleet", "status")) {
    const status = await collectFleetStatus(
      runtime,
      request.signal,
      await requireMember(runtime, request),
    );
    await requireMember(runtime, request);
    return Response.json(status);
  }
  if (method === "POST" && matches(path, "fleet", "sessions")) {
    await requireMemberMutation(runtime, request);
    const input = await parseJson(
      request,
      fleetSessionRequestSchema,
      400,
      "Session request is invalid.",
      maximumFleetSessionRequestBodyBytes,
    );
    return Response.json(
      await openFleetSession(runtime, requestAccess(runtime, request), input),
      {
        status: 201,
      },
    );
  }
  if (method === "DELETE" && path[0] === "instances" && path.length === 2) {
    return await revokeInstance(runtime, request, path[1] ?? "");
  }
  if (
    method === "PUT" &&
    path[0] === "instances" &&
    path[1] &&
    path[2] === "agent-access" &&
    path.length === 3
  ) {
    const input = await parseJson(request, agentAccessSchema);
    await requireMutation(runtime, request);
    if (
      !(await runtime.fleetStore.setAgentAccess(path[1], input, nowSeconds()))
    )
      throw new HttpError(
        409,
        "Only organization clients have agent access settings.",
      );
    return Response.json({ ok: true });
  }
  if (
    method === "POST" &&
    path[0] === "instances" &&
    path[1] &&
    path[2] === "update" &&
    path.length === 3
  ) {
    return await updateInstance(runtime, request, path[1]);
  }
  if (
    method === "GET" &&
    path[0] === "instances" &&
    path[1] &&
    path[2] === "product" &&
    path[3] === "speech" &&
    path[4] === "assets" &&
    path[5] &&
    path.length === 6
  ) {
    return streamSpeechAudio(runtime, request, path[1], path[5]);
  }
  if (
    path[0] === "instances" &&
    path[2] === "product" &&
    path.length === 4 &&
    path[1]
  ) {
    if (method === "GET" && path[3] === "snapshot") {
      return await instanceProductSnapshot(runtime, request, path[1]);
    }
    if (
      method === "POST" &&
      path[3] &&
      Object.hasOwn(productOperationSchemas, path[3])
    ) {
      await requireUsableInstance(
        runtime,
        await requireMemberMutation(runtime, request),
        path[1],
      );
      const operation = path[3] as keyof typeof productOperationSchemas;
      const input = await parseJson(
        request,
        productOperationSchemas[operation],
        400,
        "Operation request is invalid.",
        operation === "workspace"
          ? maximumWorkspaceRequestBodyBytes
          : operation === "deviceSettings"
            ? maximumDeviceSettingsRequestBodyBytes
            : maximumMediaRequestBodyBytes,
      );
      await requireUsableInstance(
        runtime,
        await requireMemberMutation(runtime, request),
        path[1],
      );
      const capability = productOperationCapabilities[operation];
      if (
        capability &&
        !runtime.gateways.supportsCapability(path[1], capability.capability) &&
        !(
          operation === "workspace" &&
          runtime.gateways.supportsCapability(
            path[1],
            workspaceLibraryCapability,
          )
        )
      )
        throw new HttpError(409, capability.message);
      const response = await relay(
        runtime,
        path[1],
        hostRequestSchema.parse({
          type: operation,
          request:
            operation === "speech"
              ? scopeSpeechRequest(
                  speechRequestSchema.parse(input),
                  (await requireMember(runtime, request)).sessionHash,
                  path[1],
                )
              : input,
        }),
        request.signal,
      );
      await requireUsableInstance(
        runtime,
        await requireMember(runtime, request),
        path[1],
      );
      if (response.type === "error") throwHostError(response);
      if (response.type !== operation || !("response" in response))
        throw new HttpError(
          502,
          "Instance returned an invalid operation response.",
        );
      return Response.json(response.response);
    }
    if (method === "POST" && path[3] === "commands") {
      return await executeInstanceProductCommand(runtime, request, path[1]);
    }
  }
  if (
    method === "GET" &&
    path[0] === "instances" &&
    path[1] &&
    path[2] === "previews" &&
    path[3] &&
    path[4] === "launch" &&
    path.length === 5
  ) {
    const session = await requireMember(runtime, request);
    await requireUsableInstance(runtime, session, path[1]);
    return getPreviewHub(runtime).launchPage(
      path[3],
      session.sessionHash,
      path[1],
    );
  }
  if (
    path[0] === "instances" &&
    path[1] &&
    path.length === 3 &&
    ["runs", "previews"].includes(path[2] ?? "")
  ) {
    const instanceId = path[1];
    const session =
      method === "GET"
        ? await requireMember(runtime, request)
        : await requireMemberMutation(runtime, request);
    await requireUsableInstance(runtime, session, instanceId);
    const previews = getPreviewHub(runtime);
    if (path[2] === "previews") {
      if (method === "POST") {
        const input = await parseJson(request, previewOpenSchema);
        await requireMemberMutation(runtime, request);
        const launch = await previews.create(
          instanceId,
          session,
          input,
          request.signal,
        );
        return Response.json({
          url: `/api/instances/${encodeURIComponent(instanceId)}/previews/${launch.id}/launch#${launch.ticket}`,
          expiresAt: launch.expiresAt,
        });
      }
      if (method === "DELETE") {
        previews.revokeInstance(
          instanceId,
          new URL(request.url).searchParams.get("id") ?? undefined,
        );
        return Response.json({ ok: true });
      }
    } else {
      if (!runtime.gateways.supportsRuns(instanceId))
        throw new HttpError(
          503,
          "Services are unavailable on this client. Update the client and start its Cloud service.",
        );
      const workspace = new URL(request.url).searchParams.get("workspace");
      if (!workspace || workspace.length > 12000)
        throw new HttpError(400, "Select a project.");
      if (method === "GET") {
        const result = await relay(
          runtime,
          instanceId,
          {
            type: "getWorkspaceRuns",
            workspace,
            includeLogs: new URL(request.url).searchParams.get("logs") === "1",
          },
          request.signal,
        );
        await requireUsableInstance(
          runtime,
          await requireMember(runtime, request),
          instanceId,
        );
        if (result.type === "error") throwHostError(result);
        if (result.type !== "workspaceRuns")
          throw new HttpError(502, "Invalid service status.");
        return Response.json({
          snapshot: result.snapshot,
          previewsEnabled: previews.enabled,
          previews: await previews.list(instanceId),
        });
      }
      if (method === "POST") {
        const command = await parseJson(request, runCommandSchema);
        await requireUsableInstance(
          runtime,
          await requireMemberMutation(runtime, request),
          instanceId,
        );
        const result = await relay(
          runtime,
          instanceId,
          { type: "executeWorkspaceRun", workspace, command },
          request.signal,
        );
        if (result.type === "error") throwHostError(result);
        if (result.type !== "commandAccepted")
          throw new HttpError(502, "Invalid service command receipt.");
        await runtime.database.audit(
          nowSeconds(),
          `service.${command.action}`,
          instanceId,
          "success",
        );
        return Response.json(result.receipt, { status: 202 });
      }
    }
    throw new HttpError(405, "Method is not supported.");
  }
  if (path[0] === "settings")
    return await settingsApi(runtime, request, path.slice(1));
  if (
    path[0] === "client" &&
    path[1] === "settings" &&
    path[2] &&
    (path[3] === "enrollment" || path[3] === "snapshot") &&
    path.length === 4
  ) {
    const instanceId = path[2];
    const legacy = path[3] === "enrollment";
    if (method === "GET") {
      await authenticateSettingsInstance(runtime, request, instanceId);
      const status = await snapshotStatus(runtime.database, instanceId);
      const requested = runtime.settingsCipher !== null && status.requested;
      return Response.json(
        legacy
          ? { captureRequired: requested }
          : { requested, capturedAt: status.capturedAt },
      );
    }
    if (method === "PUT") {
      await authenticateSettingsInstance(runtime, request, instanceId);
      if (!runtime.settingsCipher) return new Response(null, { status: 204 });
      const input = await parseJson(
        request,
        z.unknown(),
        400,
        "Settings document is invalid.",
        runtime.config.settingsManager.limits.maximumDocumentBytes,
      );
      await authenticateSettingsInstance(runtime, request, instanceId);
      const document = validateSettingsDocument(
        input,
        runtime.config.settingsManager.limits,
      );
      await (legacy ? captureEnrollmentSettings : uploadSnapshotSettings)(
        runtime.database,
        runtime.settingsCipher,
        instanceId,
        document,
        nowSeconds(),
      );
      return new Response(null, { status: 204 });
    }
  }
  if (
    method === "POST" &&
    path[0] === "client" &&
    path[1] === "settings" &&
    path[2] &&
    path[3] === "proposals" &&
    path.length === 4
  ) {
    const instanceId = path[2];
    await authenticateSettingsInstance(runtime, request, instanceId);
    if (!runtime.settingsCipher)
      throw new HttpError(404, "Route was not found.");
    const input = await parseJson(
      request,
      proposalSchema,
      400,
      "Settings proposal is invalid.",
      runtime.config.settingsManager.limits.maximumDocumentBytes,
    );
    await authenticateSettingsInstance(runtime, request, instanceId);
    const item = validateSettingsItem(input.kind, input.item);
    try {
      const proposalId = await createProposal(
        runtime.database,
        runtime.settingsCipher,
        instanceId,
        input.kind,
        item,
        input.note || null,
        nowSeconds(),
      );
      return Response.json({ proposalId }, { status: 201 });
    } catch (error) {
      if (error instanceof SettingsProposalLimitError)
        throw new HttpError(409, error.message);
      throw error;
    }
  }
  if (
    method === "GET" &&
    path[0] === "client" &&
    path[1] === "settings" &&
    path.length === 3
  ) {
    return await deliverSettings(runtime, request, path[2] ?? "");
  }
  if (
    method === "PUT" &&
    path[0] === "client" &&
    path[1] === "settings" &&
    path[2] &&
    path[3] === "sync-status" &&
    path.length === 4
  ) {
    return await reportSettingsSync(runtime, request, path[2]);
  }
  if (
    method === "GET" &&
    path[0] === "client" &&
    path[1] === "integrations" &&
    path[2] &&
    path.length === 3
  ) {
    await authenticateSettingsInstance(runtime, request, path[2]);
    return Response.json({
      integrations: await (
        await getCloudRuntime()
      ).integrations.service.managedIntegrations(),
    });
  }
  if (path[0] === "gateway" && path[1] === "connect") {
    throw new HttpError(426, "WebSocket upgrade is required.");
  }
  throw new HttpError(404, "Route was not found.");
}

async function createEnrollmentKey(
  runtime: FleetRuntime,
  request: Request,
): Promise<Response> {
  await requireMutation(runtime, request);
  const enrollmentKey = createSecret("mch_enroll");
  let grant: EnrollmentGrant;
  try {
    grant = await runtime.fleetStore.createEnrollmentGrant(
      enrollmentKey,
      nowSeconds(),
      runtime.config.enrollmentPolicy,
    );
  } catch (error) {
    if (error instanceof FleetStoreError && error.code === "enrollment-limit") {
      throw new HttpError(
        409,
        "The outstanding enrollment key limit has been reached.",
      );
    }
    throw error;
  }
  return Response.json({
    enrollmentKey,
    grantId: grant.grantId,
    managerUrl: runtime.config.externalBaseUrl,
    managerId: await runtime.database.managerId(),
    expiresAt: grant.expiresAt,
  });
}

async function enroll(
  runtime: FleetRuntime,
  request: Request,
): Promise<Response> {
  const credential = bearerToken(request);
  const input = await parseJson(request, enrollmentSchema);
  if (!credential || !validateSecret(input.instanceSecret, "mch_instance"))
    throw new HttpError(401, "Enrollment credentials are invalid.");
  const displayName = input.displayName.trim();
  if (
    !displayName ||
    [...displayName].length > 80 ||
    /[\p{Cc}\p{Cf}]/u.test(displayName)
  ) {
    throw new HttpError(400, "Display name is invalid.");
  }
  const productVersion = input.productVersion.trim();
  if (
    !productVersion ||
    productVersion.length > 40 ||
    /[\p{Cc}\p{Cf}]/u.test(productVersion)
  ) {
    throw new HttpError(400, "Product version is invalid.");
  }
  if (input.protocolVersion !== gatewayProtocolVersion) {
    throw new HttpError(
      400,
      "Gateway protocol version is incompatible. Update Machdoch and machdoch.cloud to matching versions, then enroll again.",
    );
  }
  const enrollment = {
    instanceSecret: input.instanceSecret,
    displayName,
    productVersion,
    protocolVersion: input.protocolVersion,
  };
  const instance = validateSecret(credential, "mch_enroll")
    ? await enrollWithKey(runtime, credential, enrollment)
    : await runtime.fleetStore.enrollOwnedInstance(
        enrollment,
        await desktopOwner(request),
        nowSeconds(),
      );
  return Response.json({
    managerId: await runtime.database.managerId(),
    managerUrl: runtime.config.externalBaseUrl,
    instanceId: instance.instanceId,
  });
}

async function enrollWithKey(
  runtime: FleetRuntime,
  enrollmentKey: string,
  enrollment: Omit<EnrollmentInput, "enrollmentKey">,
): Promise<FleetInstance> {
  try {
    return await runtime.fleetStore.enrollInstance(
      { ...enrollment, enrollmentKey },
      nowSeconds(),
    );
  } catch (error) {
    if (
      error instanceof FleetStoreError &&
      error.code === "invalid-enrollment-grant"
    )
      throw new HttpError(
        401,
        "The enrollment key expired or was already used. Create a new key.",
      );
    throw error;
  }
}

async function desktopOwner(request: Request): Promise<string> {
  const cloud = await getCloudRuntime();
  const principal = await cloud.identity.oauth
    .authenticateApi(request)
    .catch((error: unknown) => {
      if (error instanceof AuthenticationError) return null;
      throw error;
    });
  if (
    principal?.kind !== "first_party" ||
    principal.clientId !== cloudDesktopClient.clientId ||
    !(await cloud.identity.installationMember(
      principal.userId,
      principal.tenantId,
    ))
  )
    throw new HttpError(401, "Sign in to machdoch.cloud again.");
  return principal.userId;
}

async function listInstances(
  runtime: FleetRuntime,
  request: Request,
): Promise<Response> {
  const session = await requireMember(runtime, request);
  const instances = (await runtime.fleetStore.listInstances()).filter(
    (instance) => canSeeClient(session, instance),
  );
  return Response.json({
    instances: instances.map(({ revokedAt, ...instance }) => ({
      ...instance,
      mine: instance.ownerUserId === session.userId,
      usable: revokedAt === null && canUseClient(session, instance),
      managerVersion: packageJson.version,
      versionStatus: productVersionStatus(
        instance.productVersion,
        packageJson.version,
        instance.protocolVersion,
        gatewayProtocolVersion,
      ),
      status:
        revokedAt !== null
          ? "revoked"
          : runtime.gateways.isOnline(instance.instanceId)
            ? "online"
            : "offline",
      remoteUpdate: runtime.gateways.supportsCapability(
        instance.instanceId,
        appUpdateCapability,
      ),
    })),
  });
}

async function revokeInstance(
  runtime: FleetRuntime,
  request: Request,
  instanceId: string,
): Promise<Response> {
  const session = await requireMemberMutation(runtime, request);
  const instance = await requireManagedInstance(runtime, instanceId);
  if (!session.manager && instance.ownerUserId !== session.userId)
    throw new HttpError(403, "You do not have access to these clients.");
  if (!(await runtime.fleetStore.revokeInstance(instanceId, nowSeconds()))) {
    throw new HttpError(404, "Instance was not found.");
  }
  runtime.gateways.disconnect(instanceId, "Instance was revoked.");
  return Response.json({ ok: true });
}

async function updateInstance(
  runtime: FleetRuntime,
  request: Request,
  instanceId: string,
): Promise<Response> {
  await requireMutation(runtime, request);
  await requireManagedInstance(runtime, instanceId);
  if (
    runtime.gateways.isOnline(instanceId) &&
    !runtime.gateways.supportsCapability(instanceId, appUpdateCapability)
  )
    throw new HttpError(409, "Update this device manually.");
  const response = await relay(
    runtime,
    instanceId,
    { type: "installUpdate" },
    request.signal,
  );
  if (response.type === "error") throwHostError(response);
  if (response.type !== "appUpdate")
    throw new HttpError(502, "Instance returned an invalid update response.");
  return Response.json(
    { status: response.status, version: response.version },
    { status: response.status === "installing" ? 202 : 200 },
  );
}

async function instanceProductSnapshot(
  runtime: FleetRuntime,
  request: Request,
  instanceId: string,
): Promise<Response> {
  await requireUsableInstance(
    runtime,
    await requireMember(runtime, request),
    instanceId,
  );
  const response = await relay(
    runtime,
    instanceId,
    {
      type: "getProductSnapshot",
    },
    request.signal,
  );
  await requireUsableInstance(
    runtime,
    await requireMember(runtime, request),
    instanceId,
  );
  if (response.type === "error") throwHostError(response);
  if (response.type !== "productSnapshot") {
    throw new HttpError(502, "Instance returned an invalid product response.");
  }
  const etag = `"${createHash("sha256")
    .update(JSON.stringify({ ...response.snapshot, serverTime: 0 }))
    .digest("base64url")}"`;
  if (request.headers.get("If-None-Match") === etag)
    return new Response(null, { status: 304, headers: { ETag: etag } });
  return Response.json(response.snapshot, { headers: { ETag: etag } });
}

async function executeInstanceProductCommand(
  runtime: FleetRuntime,
  request: Request,
  instanceId: string,
): Promise<Response> {
  await requireUsableInstance(
    runtime,
    await requireMemberMutation(runtime, request),
    instanceId,
  );
  const input = await parseJson(request, productCommandSchema);
  const command = {
    ...input,
    commandId: input.commandId ?? createId("command"),
  };
  await requireUsableInstance(
    runtime,
    await requireMemberMutation(runtime, request),
    instanceId,
  );
  const response = await relay(
    runtime,
    instanceId,
    {
      type: "executeProductCommand",
      command,
    },
    request.signal,
  );
  await requireUsableInstance(
    runtime,
    await requireMember(runtime, request),
    instanceId,
  );
  if (response.type === "error") throwHostError(response);
  if (
    response.type !== "commandAccepted" ||
    response.receipt.commandId !== command.commandId
  ) {
    throw new HttpError(502, "Instance returned an invalid product response.");
  }
  return Response.json(response.receipt, { status: 202 });
}

async function settingsApi(
  runtime: FleetRuntime,
  request: Request,
  path: string[],
): Promise<Response> {
  if (matches(path, "delivery") && request.method === "PUT") {
    await requireMutation(runtime, request);
    const { enabled } = await parseJson(
      request,
      z.strictObject({ enabled: z.boolean() }),
    );
    await requireMutation(runtime, request);
    await runtime.settingsStore.setDeliveryEnabled(enabled, nowSeconds());
    return Response.json({ enabled });
  }
  requireSettings(runtime);
  try {
    if (request.method === "GET" && matches(path, "enrollment")) {
      await requireManager(runtime, request);
      return Response.json({
        devices: await listEnrollmentSettings(runtime.database),
      });
    }
    if (
      request.method === "GET" &&
      path[0] === "instances" &&
      path[1] &&
      path[2] === "enrollment" &&
      path.length === 3
    ) {
      await requireManager(runtime, request);
      await requireManagedInstance(runtime, path[1]);
      const document = await readEnrollmentSettings(
        runtime.database,
        runtime.settingsCipher!,
        path[1],
        runtime.config.settingsManager.limits,
      );
      if (!document)
        throw new HttpError(
          404,
          "Device settings have not been captured. Connect the device and retry.",
        );
      return Response.json({ document });
    }
    if (
      request.method === "POST" &&
      path[0] === "instances" &&
      path[1] &&
      path[2] === "snapshot" &&
      path[3] === "refresh" &&
      path.length === 4
    ) {
      await requireMutation(runtime, request);
      await requireManagedInstance(runtime, path[1]);
      await requestSnapshotRefresh(runtime.database, path[1], nowSeconds());
      return Response.json({ ok: true });
    }
    if (request.method === "GET" && matches(path, "proposals")) {
      await requireManager(runtime, request);
      return Response.json({
        proposals: await listProposals(
          runtime.database,
          runtime.settingsCipher!,
        ),
      });
    }
    if (
      request.method === "POST" &&
      path[0] === "proposals" &&
      path[1] &&
      (path[2] === "accept" || path[2] === "reject") &&
      path.length === 3
    ) {
      await requireMutation(runtime, request);
      if (!validateId(path[1], "proposal"))
        throw new HttpError(404, "Settings proposal was not found.");
      return path[2] === "reject"
        ? await rejectSettingsProposal(runtime, path[1])
        : await acceptSettingsProposal(runtime, request, path[1]);
    }
    if (request.method === "GET" && matches(path, "catalog")) {
      await requireManager(runtime, request);
      const limits = runtime.config.settingsManager.limits;
      return Response.json({
        secrets: secretDescriptors,
        limits: {
          maximumProfiles: limits.maximumProfiles,
          maximumInstructionsPerProfile: limits.maximumInstructionsPerProfile,
          maximumPacksPerProfile: limits.maximumPacksPerProfile,
          maximumPromptsPerProfile: limits.maximumPromptsPerProfile,
          maximumDocumentBytes: limits.maximumDocumentBytes,
          maximumSecretBytes: limits.maximumSecretBytes,
        },
        policyFields: managedSettingsPolicyFields,
        maximumLayers: maximumManagedSettingsLayers,
        maximumMcpServers: maximumManagedMcpServers,
        mcpSecretPattern: managedMcpSecretIdPattern.source,
      });
    }
    if (request.method === "GET" && matches(path, "profiles")) {
      await requireManager(runtime, request);
      return Response.json({
        profiles: await runtime.settingsStore.listProfiles(),
      });
    }
    if (request.method === "POST" && matches(path, "profiles")) {
      await requireMutation(runtime, request);
      const input = await parseJson(request, createProfileSchema);
      await requireMutation(runtime, request);
      const name = normalizeProfileName(input.name);
      const description = normalizeProfileDescription(input.description);
      const document = input.sourceInstanceId
        ? await deviceProfileDocument(runtime, input.sourceInstanceId)
        : emptySettingsDocument();
      await requireMutation(runtime, request);
      const profileId = await runtime.settingsStore.createProfile(
        name,
        description,
        document,
        nowSeconds(),
        runtime.config.settingsManager.limits.maximumProfiles,
      );
      return Response.json({
        profile: await runtime.settingsStore.getProfile(profileId),
      });
    }
    const profileId = path[1];
    if (path[0] === "profiles" && profileId) {
      validateProfileId(profileId);
      if (request.method === "GET" && path.length === 2) {
        await requireManager(runtime, request);
        return Response.json({
          profile: await runtime.settingsStore.getProfile(profileId),
        });
      }
      if (request.method === "PUT" && path.length === 2) {
        await requireMutation(runtime, request);
        const input = await parseJson(request, updateProfileSchema);
        await requireMutation(runtime, request);
        const name = normalizeProfileName(input.name);
        const description = normalizeProfileDescription(input.description);
        const document = validateSettingsDocument(
          input.document,
          runtime.config.settingsManager.limits,
        );
        const changeSummary = normalizeChangeSummary(input.changeSummary);
        await requireCombinableChange(runtime, { profileId, document });
        await runtime.settingsStore.updateProfile(
          profileId,
          input.expectedRevision,
          name,
          description,
          document,
          changeSummary,
          nowSeconds(),
          runtime.config.settingsManager.limits.maximumRevisionsPerProfile,
        );
        return Response.json({
          profile: await runtime.settingsStore.getProfile(profileId),
        });
      }
      if (request.method === "DELETE" && path.length === 2) {
        await requireMutation(runtime, request);
        await runtime.settingsStore.deleteProfile(profileId, nowSeconds());
        return Response.json({ ok: true });
      }
      if (
        request.method === "GET" &&
        path[2] === "versions" &&
        path.length === 3
      ) {
        await requireManager(runtime, request);
        return Response.json({
          versions: await runtime.settingsStore.listVersions(profileId),
        });
      }
      if (
        request.method === "POST" &&
        path[2] === "versions" &&
        path[4] === "restore"
      ) {
        await requireMutation(runtime, request);
        const revision = Number(path[3]);
        if (!Number.isSafeInteger(revision) || revision < 1)
          throw new HttpError(404, "Revision was not found.");
        const input = await parseJson(request, expectedRevisionSchema);
        await requireMutation(runtime, request);
        await requireCombinableChange(runtime, {
          profileId,
          document: await runtime.settingsStore.getVersionDocument(
            profileId,
            revision,
          ),
        });
        await runtime.settingsStore.restoreVersion(
          profileId,
          revision,
          input.expectedRevision,
          nowSeconds(),
          runtime.config.settingsManager.limits.maximumRevisionsPerProfile,
        );
        return Response.json({
          profile: await runtime.settingsStore.getProfile(profileId),
        });
      }
      if (path[2] === "secrets" && path[3] && path.length === 4) {
        const secretId = path[3];
        if (!isSecretId(secretId))
          throw new HttpError(404, "Secret type was not found.");
        await requireMutation(runtime, request);
        if (request.method === "PUT") {
          const input = await parseJson(request, secretSchema);
          await requireMutation(runtime, request);
          const value = normalizeSecret(
            input.value,
            runtime.config.settingsManager.limits,
          );
          await requireCombinableChange(runtime, { profileId, secretId });
          await runtime.settingsStore.setSecret(
            runtime.settingsCipher!,
            profileId,
            secretId,
            value,
            input.expectedRevision,
            nowSeconds(),
            runtime.config.settingsManager.limits.maximumRevisionsPerProfile,
          );
          return Response.json({
            profile: await runtime.settingsStore.getProfile(profileId),
          });
        }
        if (request.method === "DELETE") {
          const input = await parseJson(request, expectedRevisionSchema);
          await requireMutation(runtime, request);
          await runtime.settingsStore.deleteSecret(
            profileId,
            secretId,
            input.expectedRevision,
            nowSeconds(),
            runtime.config.settingsManager.limits.maximumRevisionsPerProfile,
          );
          return Response.json({
            profile: await runtime.settingsStore.getProfile(profileId),
          });
        }
      }
    }
    if (request.method === "GET" && matches(path, "assignments")) {
      await requireManager(runtime, request);
      return Response.json({
        assignments: (await runtime.settingsStore.listAssignments()).map(
          (assignment) => ({
            ...assignment,
            instanceStatus:
              assignment.instanceStatus === "revoked"
                ? "revoked"
                : runtime.gateways.isOnline(assignment.instanceId)
                  ? "online"
                  : "offline",
          }),
        ),
      });
    }
    if (
      request.method === "PUT" &&
      path[0] === "instances" &&
      path[1] &&
      path[2] === "assignment" &&
      path.length === 3
    ) {
      await requireMutation(runtime, request);
      const input = await parseJson(request, assignmentSchema);
      await requireMutation(runtime, request);
      await requireManagedInstance(runtime, path[1]);
      const profileIds =
        "profileIds" in input
          ? input.profileIds
          : input.profileId
            ? [input.profileId]
            : [];
      await requireCombinableProfiles(runtime, profileIds);
      await runtime.settingsStore.setAssignments(
        path[1],
        profileIds,
        nowSeconds(),
      );
      return Response.json({ ok: true });
    }
    throw new HttpError(404, "Route was not found.");
  } catch (error) {
    if (error instanceof SettingsStoreError) throw settingsHttpError(error);
    if (error instanceof HttpError) throw error;
    if (error instanceof SettingsValidationError)
      throw new HttpError(400, error.message);
    throw error;
  }
}

const combinedLimitsMessage =
  "The assigned profiles exceed the combined settings limits.";
const combinedChangeMessage =
  "This change would exceed the combined settings limits on a device that also uses other profiles.";

type SettingsLimits = FleetRuntime["config"]["settingsManager"]["limits"];

/** Newer clients get the newest version this cloud speaks; older ones the first layer only. */
function requestedSettingsSchemaVersion(request: Request): 2 | 3 {
  return Number(new URL(request.url).searchParams.get("schemaVersion")) >=
    managedSettingsSchemaVersion
    ? managedSettingsSchemaVersion
    : legacyManagedSettingsSchemaVersion;
}

/** Whether composed layers fit the profile limits and the protocol's secret budget. */
function fitsSettingsLimits(
  composed: { document: unknown; secrets: Record<string, string> },
  limits: SettingsLimits,
): boolean {
  if (Object.keys(composed.secrets).length > maximumManagedSettingsSecrets)
    return false;
  try {
    validateSettingsDocument(composed.document, limits);
    return true;
  } catch (error) {
    if (error instanceof SettingsValidationError) return false;
    throw error;
  }
}

function deliveryResponse(
  managerId: string,
  delivery: SettingsDelivery | null,
  schemaVersion: 2 | 3,
): FleetManagedSettingsDelivery {
  if (!delivery) return { schemaVersion, managerId, profile: null };
  const { layers, ...profile } = delivery;
  if (schemaVersion === legacyManagedSettingsSchemaVersion) {
    const first = layers[0]!;
    return {
      schemaVersion,
      managerId,
      profile: {
        profileId: first.profileId,
        name: first.name,
        revision: first.revision,
        document: toLegacyManagedSettingsDocument(first.document),
        secrets: Object.fromEntries(
          Object.entries(first.secrets).filter(([id]) => isCatalogSecretId(id)),
        ),
      },
    };
  }
  return {
    schemaVersion,
    managerId,
    profile,
    layers: layers.map(({ profileId, name, revision }) => ({
      profileId,
      name,
      revision,
    })),
  };
}

async function deliverSettings(
  runtime: FleetRuntime,
  request: Request,
  instanceId: string,
): Promise<Response> {
  await authenticateSettingsInstance(runtime, request, instanceId);
  const schemaVersion = requestedSettingsSchemaVersion(request);
  const managerId = await runtime.database.managerId();
  const identity = runtime.settingsCipher
    ? await runtime.settingsStore.getDeliveryIdentity(instanceId)
    : null;
  // Version 2 tags only name the first layer, which is all those clients get.
  const candidateEtag = createFleetManagedSettingsEtag({
    schemaVersion,
    managerId,
    profile: identity,
    layers: identity?.layers,
  });
  if (etagMatches(request.headers.get("If-None-Match"), candidateEtag)) {
    await authenticateSettingsInstance(runtime, request, instanceId);
    return new Response(null, {
      status: 304,
      headers: { ETag: candidateEtag },
    });
  }
  const delivery = runtime.settingsCipher
    ? await runtime.settingsStore.getDelivery(
        runtime.settingsCipher,
        instanceId,
      )
    : null;
  const response = deliveryResponse(managerId, delivery, schemaVersion);
  await authenticateSettingsInstance(runtime, request, instanceId);
  const body = JSON.stringify(response);
  if (
    Buffer.byteLength(body) > maximumManagedSettingsDeliveryBytes ||
    (response.layers &&
      response.profile &&
      !fitsSettingsLimits(
        response.profile,
        runtime.config.settingsManager.limits,
      ))
  ) {
    // The device cannot report what it never received; record it instead.
    if (response.layers)
      await runtime.settingsStore.recordDeliveryFailure(
        instanceId,
        response.layers,
        combinedLimitsMessage,
        nowSeconds(),
      );
    throw new HttpError(409, combinedLimitsMessage);
  }
  const etag = createFleetManagedSettingsEtag(response);
  return new Response(body, {
    headers: { "Content-Type": "application/json", ETag: etag },
  });
}

async function reportSettingsSync(
  runtime: FleetRuntime,
  request: Request,
  instanceId: string,
): Promise<Response> {
  await authenticateSettingsInstance(runtime, request, instanceId);
  const input: FleetManagedSettingsSyncReport = await parseJson(
    request,
    settingsSyncReportSchema,
    400,
    "Request payload is invalid.",
    maximumSettingsSyncReportBodyBytes,
  );
  await authenticateSettingsInstance(runtime, request, instanceId);
  const changed = () =>
    new HttpError(409, "Settings assignment changed during synchronization.");
  if (input.managerId !== (await runtime.database.managerId())) throw changed();
  if (
    !runtime.settingsCipher ||
    !(await runtime.settingsStore.deliveryEnabled())
  ) {
    if (input.profileId !== null || input.revision !== null) throw changed();
    return new Response(null, { status: 204 });
  }
  const now = nowSeconds();
  const store = runtime.settingsStore;
  const recorded =
    input.status === "failed"
      ? input.layers
        ? await store.recordFailedLayers(
            instanceId,
            input.layers,
            input.error,
            now,
          )
        : await store.recordFailure(
            instanceId,
            input.profileId,
            input.revision,
            input.error,
            now,
          )
      : input.layers
        ? await store.recordAppliedLayers(
            instanceId,
            input.layers,
            input.warnings ?? [],
            now,
          )
        : await store.recordApplied(
            instanceId,
            input.profileId,
            input.revision,
            now,
            input.warnings ?? [],
          );
  if (!recorded) throw changed();
  return new Response(null, { status: 204 });
}

/**
 * Rejects stacks whose combined settings exceed the limits. With `change`,
 * only a change that breaks a stack which fit before is rejected, so a stack
 * that is already too large can still be shrunk.
 */
async function requireCombinableProfiles(
  runtime: FleetRuntime,
  profileIds: string[],
  change?: ProfileChange,
): Promise<void> {
  if (profileIds.length < 2) return;
  const profiles: SettingsProfile[] = [];
  for (const profileId of profileIds)
    profiles.push(await runtime.settingsStore.getProfile(profileId));
  const fits = (applied: ProfileChange | undefined) =>
    fitsSettingsLimits(
      composeManagedSettingsLayers(
        profiles.map((profile) => {
          const changed =
            profile.profileId === applied?.profileId ? applied : undefined;
          const secretIds = profile.secrets.map(({ secretId }) => secretId);
          if (changed?.secretId) secretIds.push(changed.secretId);
          return {
            document: changed?.document ?? profile.document,
            // Only which secrets exist matters for the limits.
            secrets: Object.fromEntries(
              secretIds.map((secretId) => [secretId, ""]),
            ),
          };
        }),
      ),
      runtime.config.settingsManager.limits,
    );
  if (fits(change) || (change && !fits(undefined))) return;
  throw new HttpError(
    409,
    change ? combinedChangeMessage : combinedLimitsMessage,
  );
}

/** A new document or an added secret for one profile. */
interface ProfileChange {
  profileId: string;
  document?: ManagedSettingsDocument;
  secretId?: string;
}

/** Rejects a profile change that would break a device stacking it with others. */
async function requireCombinableChange(
  runtime: FleetRuntime,
  change: ProfileChange,
): Promise<void> {
  for (const profileIds of await runtime.settingsStore.listProfileStacks(
    change.profileId,
  ))
    await requireCombinableProfiles(runtime, profileIds, change);
}

async function deviceProfileDocument(
  runtime: FleetRuntime,
  instanceId: string,
): Promise<ManagedSettingsDocument> {
  await requireManagedInstance(runtime, instanceId);
  const snapshot = await readEnrollmentSettings(
    runtime.database,
    runtime.settingsCipher!,
    instanceId,
    runtime.config.settingsManager.limits,
  );
  if (!snapshot)
    throw new HttpError(
      404,
      "Device settings have not been captured. Connect the device and retry.",
    );
  return {
    ...snapshot,
    policy: { enforced: [] },
    mcpServers: snapshot.mcpServers ?? [],
  };
}

async function acceptSettingsProposal(
  runtime: FleetRuntime,
  request: Request,
  proposalId: string,
): Promise<Response> {
  const input = await parseJson(request, acceptProposalSchema);
  await requireMutation(runtime, request);
  const limits = runtime.config.settingsManager.limits;
  await runtime.database.transaction(async () => {
    const proposal = await getPendingProposal(
      runtime.database,
      runtime.settingsCipher!,
      proposalId,
    );
    if (!proposal) throw new HttpError(404, "Settings proposal was not found.");
    const profile = await runtime.settingsStore.getProfile(input.profileId);
    if (profile.revision !== input.expectedRevision)
      throw new SettingsStoreError("revision-conflict");
    let document: ManagedSettingsDocument;
    try {
      document = validateSettingsDocument(
        applySettingsItem(
          profile.document,
          proposal.kind,
          validateSettingsItem(proposal.kind, proposal.item),
          input.resolution,
        ),
        limits,
      );
    } catch (error) {
      if (error instanceof SettingsItemConflictError)
        throw new HttpError(409, error.message);
      throw error;
    }
    await requireCombinableChange(runtime, {
      profileId: profile.profileId,
      document,
    });
    const label = settingsItemLabels[proposal.kind];
    const now = nowSeconds();
    await runtime.settingsStore.updateProfile(
      profile.profileId,
      profile.revision,
      profile.name,
      profile.description,
      document,
      normalizeChangeSummary(
        shortenText(
          `Accepted ${proposal.kind === "mcpServer" ? label : label.toLocaleLowerCase()} from ${proposal.displayName}`,
          120,
        ),
      ),
      now,
      limits.maximumRevisionsPerProfile,
    );
    if (
      !(await resolveProposal(
        runtime.database,
        proposalId,
        "accepted",
        profile.profileId,
        now,
      ))
    )
      throw new HttpError(409, "The proposal was already reviewed.");
  });
  return Response.json({
    profile: await runtime.settingsStore.getProfile(input.profileId),
  });
}

async function rejectSettingsProposal(
  runtime: FleetRuntime,
  proposalId: string,
): Promise<Response> {
  if (
    !(await resolveProposal(
      runtime.database,
      proposalId,
      "rejected",
      null,
      nowSeconds(),
    ))
  )
    throw new HttpError(404, "Settings proposal was not found.");
  return Response.json({ ok: true });
}

async function authenticateSettingsInstance(
  runtime: FleetRuntime,
  request: Request,
  instanceId: string,
): Promise<void> {
  const secret = bearerToken(request);
  if (
    !validateId(instanceId, "instance") ||
    !secret ||
    !validateSecret(secret, "mch_instance") ||
    !(await runtime.fleetStore.authenticateInstance(instanceId, secret))
  ) {
    throw new HttpError(401, "Instance credentials are invalid.");
  }
}

function etagMatches(value: string | null, etag: string): boolean {
  return value
    ? value.split(",").some((candidate) => {
        const normalized = candidate.trim().replace(/^W\//u, "");
        return normalized === "*" || normalized === etag;
      })
    : false;
}

function requireSettings(runtime: FleetRuntime): void {
  if (!runtime.settingsCipher) throw new HttpError(404, "Route was not found.");
}

function validateProfileId(profileId: string): void {
  if (!validateId(profileId, "profile"))
    throw new HttpError(404, "Settings profile was not found.");
}

function settingsHttpError(error: SettingsStoreError): HttpError {
  const mapped = {
    "not-found": [404, "Settings profile was not found."],
    "revision-conflict": [
      409,
      "Settings profile changed. Reload it and try again.",
    ],
    "profile-limit": [
      409,
      "The configured settings profile limit has been reached.",
    ],
    "name-conflict": [409, "A settings profile already uses that name."],
    "layer-limit": [
      409,
      `A device can use at most ${maximumManagedSettingsLayers} different profiles.`,
    ],
    "secret-limit": [
      409,
      `A settings profile can store at most ${maximumManagedSettingsSecrets} secrets.`,
    ],
  }[error.code] as [number, string];
  return new HttpError(mapped[0], mapped[1]);
}

async function parseJson<T extends z.ZodType>(
  request: Request,
  schema: T,
  status = 400,
  message = "Request payload is invalid.",
  maximumBodyBytes?: number,
): Promise<z.output<T>> {
  const mediaType = request.headers
    .get("content-type")
    ?.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (mediaType !== "application/json") {
    throw new HttpError(415, "Content-Type must be application/json.");
  }
  let input: unknown;
  if (maximumBodyBytes !== undefined) {
    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > maximumBodyBytes) {
      throw new HttpError(413, "Request body is too large.");
    }
    let body: string;
    try {
      body = await request.text();
    } catch {
      throw new HttpError(status, message);
    }
    if (Buffer.byteLength(body) > maximumBodyBytes) {
      throw new HttpError(413, "Request body is too large.");
    }
    try {
      input = JSON.parse(body) as unknown;
    } catch {
      throw new HttpError(status, message);
    }
  } else {
    try {
      input = await request.json();
    } catch {
      throw new HttpError(status, message);
    }
  }
  const result = schema.safeParse(input);
  if (!result.success) throw new HttpError(status, message);
  return result.data;
}

function apiPath(pathname: string): string[] {
  const encoded = pathname.split("/").filter(Boolean);
  let path: string[];
  try {
    path = encoded.map(decodeURIComponent);
  } catch {
    throw new HttpError(400, "Request path is invalid.");
  }
  if (path.shift() !== "api") throw new HttpError(404, "Route was not found.");
  return path;
}

function applyApiResponseHeaders(response: Response): void {
  response.headers.set("Cache-Control", "no-store");
  if (!response.headers.has("Content-Security-Policy"))
    response.headers.set("Content-Security-Policy", "default-src 'none'");
  if (!response.headers.has("Referrer-Policy"))
    response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Strict-Transport-Security", "max-age=31536000");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
}

function matches(path: string[], ...expected: string[]): boolean {
  return (
    path.length === expected.length &&
    path.every((value, index) => value === expected[index])
  );
}
