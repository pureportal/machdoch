import { mcpAppsEnabled } from "./app-settings.js";
import {
  MACHDOCH_CLIENT_METADATA_URL,
  resolveMcpClientName,
  usesMachdochOAuthCallback,
} from "./client-identity.js";
import {
  oauthCallbackExpectation,
  parseOAuthCallback,
} from "./oauth-callback.js";
import { createCoordinatedOAuthFetch } from "./oauth-refresh.js";
import {
  mcpAppMimeType,
  mcpAppToolUiSchema,
} from "@machdoch/fleet-protocol/mcp-apps";
import {
  auth as runOAuthFlow,
  Client,
  ProtocolError,
  ProtocolErrorCode,
  SdkError,
  SdkErrorCode,
  specTypeSchemas,
  SSEClientTransport,
  StreamableHTTPClientTransport,
  type AuthResult,
  type CallToolResult,
  type CancelTaskResult,
  type ClientCapabilities,
  type CreateMessageRequest,
  type CreateMessageResult,
  type ElicitRequestFormParams,
  type ElicitResult,
  type GetPromptResult,
  type GetTaskPayloadResult,
  type GetTaskResult,
  type ListPromptsResult,
  type ListResourceTemplatesResult,
  type ListResourcesResult,
  type ListRootsResult,
  type ListTasksResult,
  type ListToolsResult,
  type OAuthClientInformationMixed,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type OAuthTokens,
  type ReadResourceResult,
  type RequestOptions,
  type SamplingMessage,
  type SamplingMessageContentBlock,
  type Transport,
} from "@modelcontextprotocol/client";
import { getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";
import { ManagedMcpStdioTransport } from "./stdio-transport.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import { collectMcpPages } from "./pagination.js";
import { basename, isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeOptionalString } from "../../helpers/normalize-optional-string.helper.js";
import { loadRuntimeConfig } from "../config.js";
import { loadRuntimeEnvironment } from "../env.js";
import {
  executeInternalTaskModelInference,
  resolveInternalTaskRuntimeConfig,
} from "../internal-task-model.js";
import { observeAgentModelCall } from "../model-usage.js";
import type { AgentModelImageInput } from "@machdoch/model-runtime/types";
import {
  getEnabledMcpServer,
  getUserMcpConfigPath,
  loadMcpDiscoveryCache,
  loadMcpConfig,
  loadUserMcpConfig,
  saveUserMcpOAuthState,
  saveWorkspaceMcpDiscovery,
} from "./config.js";
import {
  compareMcpDiscoveries,
  createMcpMetadataHash,
  enrichMcpDiscoveryMetadata,
} from "./discovery-metadata.js";
import {
  recordMcpUsageEventSafely,
  type McpLifecycleOperation,
  type McpLifecyclePhase,
} from "./lifecycle.js";
import {
  createMcpOAuthLoopbackCallbackServer,
  isMcpOAuthLoopbackRedirectUrl,
} from "./oauth-loopback.js";
import {
  formatMcpOAuthAuthorizationFailureMessage,
  formatMcpOAuthAuthorizationRequiredMessage,
} from "./oauth-recovery.js";
import { readKeychainSecret } from "./keychain.js";
import { mcpRunCacheManager } from "./run-cache.js";
import { isPinnedMcpTool, pinMcpToolsOnFirstUse } from "./tool-pins.js";
import { validateToolArguments } from "@machdoch/model-runtime/tool-argument-validation";
import type {
  McpAuthConfig,
  McpDiscoveredPrompt,
  McpDiscoveredResource,
  McpDiscoveredResourceTemplate,
  McpDiscoveredTool,
  McpConnectionStatus,
  McpDiscoveryChangeSet,
  McpEffectiveServerConfig,
  McpOAuthFlowResult,
  McpOAuthStatePatch,
  McpElicitationHandler,
  McpOperationOptions,
  McpOperationCacheOptions,
  McpServerDiscovery,
  McpStdioTransportConfig,
  McpTransportConfig,
} from "./types.js";

export interface McpConnection {
  key: string;
  client: Client;
  transport: Transport;
  server: McpEffectiveServerConfig;
  workspaceRoot: string;
  connectedAt: number;
  lastUsedAt: number;
  activeOperations: number;
  idleShutdownMs: number;
  protocolVersion?: string;
  idleTimer?: ReturnType<typeof setTimeout>;
}

export interface McpConnectionContext {
  workspaceRoot: string;
  env: Record<string, string>;
  server: McpEffectiveServerConfig;
}

export interface McpSamplingHandlerContext {
  workspaceRoot: string;
  server: McpEffectiveServerConfig;
  request: CreateMessageRequest;
  signal?: AbortSignal;
}

export type McpSamplingHandler = (
  context: McpSamplingHandlerContext,
) => Promise<CreateMessageResult>;

interface McpConnectionLease {
  connection: McpConnection;
  release: () => void;
}

export interface McpClientManagerOptions {
  createClient?: (context: McpConnectionContext) => Client;
  createTransport?: (context: McpConnectionContext) => Transport;
  samplingHandler?: McpSamplingHandler;
  loadRuntimeEnvironment?: () => Promise<Record<string, string>>;
  readKeychainSecret?: (account: string) => Promise<string | null>;
  now?: () => number;
  setIdleTimer?: (
    handler: () => void,
    timeoutMs: number,
  ) => ReturnType<typeof setTimeout>;
  clearIdleTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

export interface McpInteractiveOAuthOptions extends McpOperationOptions {
  callbackTimeoutMs?: number;
  openAuthorizationUrl?: (authorizationUrl: string) => Promise<void> | void;
}

const SUPPORTED_SAMPLING_IMAGE_MEDIA_TYPES = new Set<
  AgentModelImageInput["mediaType"]
>([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
]);

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const resolveOperationServer = async (
  workspaceRoot: string,
  serverId: string,
  options: McpOperationOptions,
): Promise<McpEffectiveServerConfig | undefined> => {
  if (options.effectiveServer) {
    if (options.effectiveServer.id !== serverId) {
      throw new Error(
        `MCP operation expected server \`${serverId}\`, but received resolved configuration for \`${options.effectiveServer.id}\`.`,
      );
    }
    return options.effectiveServer.enabled
      ? options.effectiveServer
      : undefined;
  }
  const config =
    options.configurationScope === "user"
      ? await loadUserMcpConfig()
      : await loadMcpConfig(workspaceRoot, options.configOverride);
  return getEnabledMcpServer(config, serverId);
};

const stringifyJsonForPrompt = (value: unknown): string => {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
};

const limitSamplingText = (text: string, maxChars: number): string => {
  if (text.length <= maxChars) {
    return text;
  }

  return `${text.slice(0, Math.max(0, maxChars - 24))}\n[truncated by MCP sampling cap]`;
};

const copyProcessEnv = (): Record<string, string> => {
  return Object.fromEntries(
    Object.entries(process.env).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value] as const] : [],
    ),
  );
};

const recordNativeMcpUsage = async (
  workspaceRoot: string,
  server: Pick<McpEffectiveServerConfig, "id" | "transport">,
  operation: McpLifecycleOperation,
  phase: McpLifecyclePhase,
  target?: string,
): Promise<void> => {
  await recordMcpUsageEventSafely({
    workspaceRoot,
    agent: "machdoch",
    serverId: server.id,
    sourceServerId: server.id,
    operation,
    phase,
    ...(target ? { target } : {}),
    transportType: server.transport.type,
  });
};

const runTrackedNativeMcpRemoteOperation = async <T>(
  workspaceRoot: string,
  server: Pick<McpEffectiveServerConfig, "id" | "transport">,
  operation: McpLifecycleOperation,
  target: string,
  execute: () => Promise<T>,
): Promise<T> => {
  await recordNativeMcpUsage(
    workspaceRoot,
    server,
    operation,
    "remote-started",
    target,
  );

  try {
    const result = await execute();
    await recordNativeMcpUsage(
      workspaceRoot,
      server,
      operation,
      "succeeded",
      target,
    );
    return result;
  } catch (error) {
    await recordNativeMcpUsage(
      workspaceRoot,
      server,
      operation,
      "failed",
      target,
    );
    throw error;
  }
};

const resolveEnvironmentValue = (
  key: string,
  env: Record<string, string>,
): string | undefined => {
  return env[key] ?? process.env[key];
};

const resolveTemplateValue = (
  value: string,
  context: Pick<McpConnectionContext, "workspaceRoot" | "env">,
): string => {
  return value
    .replace(/\$\{workspaceRoot\}/gu, context.workspaceRoot)
    .replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/gu, (_match, key: string) => {
      return resolveEnvironmentValue(key, context.env) ?? "";
    });
};

const resolveStringRecord = (
  values: Record<string, string> | undefined,
  context: Pick<McpConnectionContext, "workspaceRoot" | "env">,
): Record<string, string> | undefined => {
  if (!values) {
    return undefined;
  }

  const resolved = Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => {
      const resolvedValue = resolveTemplateValue(value, context);
      return resolvedValue ? [[key, resolvedValue] as const] : [];
    }),
  );

  return Object.keys(resolved).length > 0 ? resolved : undefined;
};

const normalizeSamplingImageMediaType = (
  mimeType: string,
): AgentModelImageInput["mediaType"] | undefined => {
  return SUPPORTED_SAMPLING_IMAGE_MEDIA_TYPES.has(
    mimeType as AgentModelImageInput["mediaType"],
  )
    ? (mimeType as AgentModelImageInput["mediaType"])
    : undefined;
};

const formatSamplingContentBlock = (
  block: SamplingMessageContentBlock,
  imageInputs: AgentModelImageInput[],
  messageIndex: number,
  blockIndex: number,
): string => {
  switch (block.type) {
    case "text":
      return block.text;

    case "image": {
      const mediaType = normalizeSamplingImageMediaType(block.mimeType);

      if (mediaType) {
        imageInputs.push({
          path: `mcp-sampling:${messageIndex}:${blockIndex}`,
          mediaType,
          data: block.data,
          detail: "auto",
        });
      }

      return mediaType
        ? `[image attached: ${block.mimeType}]`
        : `[unsupported image omitted: ${block.mimeType}]`;
    }

    case "audio":
      return `[unsupported audio omitted: ${block.mimeType}]`;

    case "tool_use":
      return `Tool use requested: ${block.name} (${block.id})\n${stringifyJsonForPrompt(block.input)}`;

    case "tool_result":
      return `Tool result for ${block.toolUseId}\n${stringifyJsonForPrompt(block.content)}`;

    default:
      return stringifyJsonForPrompt(block);
  }
};

const formatSamplingMessage = (
  message: SamplingMessage,
  imageInputs: AgentModelImageInput[],
  messageIndex: number,
): string => {
  const blocks = Array.isArray(message.content)
    ? message.content
    : [message.content];
  const content = blocks
    .map((block, blockIndex) =>
      formatSamplingContentBlock(block, imageInputs, messageIndex, blockIndex),
    )
    .filter((line) => line.trim().length > 0)
    .join("\n\n");

  return `${message.role.toUpperCase()}:\n${content || "[empty message]"}`;
};

const createSamplingUserPrompt = (
  request: CreateMessageRequest,
  imageInputs: AgentModelImageInput[],
): string => {
  const contextNote =
    request.params.includeContext && request.params.includeContext !== "none"
      ? `\n\nRequested MCP context inclusion (${request.params.includeContext}) is ignored by machdoch's current sampling bridge.`
      : "";
  const stopNote =
    request.params.stopSequences && request.params.stopSequences.length > 0
      ? `\n\nRequested stop sequences: ${request.params.stopSequences.join(", ")}`
      : "";

  return `${request.params.messages
    .map((message, index) => formatSamplingMessage(message, imageInputs, index))
    .join("\n\n---\n\n")}${contextNote}${stopNote}`;
};

const normalizeSamplingStopReason = (
  stopReason: string | undefined,
  truncated: boolean,
): CreateMessageResult["stopReason"] => {
  if (truncated) {
    return "maxTokens";
  }

  if (!stopReason || stopReason === "stop" || stopReason === "completed") {
    return "endTurn";
  }

  return stopReason;
};

const assertSupportedSamplingRequest = (
  request: CreateMessageRequest,
): void => {
  if (request.params.tools && request.params.tools.length > 0) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidRequest,
      "MCP sampling tools are not enabled for this machdoch MCP consumer.",
    );
  }
};

export const createProviderSamplingHandler: McpSamplingHandler = async ({
  workspaceRoot,
  server,
  request,
  signal,
}) => {
  assertSupportedSamplingRequest(request);

  const config = await loadRuntimeConfig(workspaceRoot);
  const internalConfig = resolveInternalTaskRuntimeConfig(config);

  if (!internalConfig) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidRequest,
      "MCP sampling is enabled, but no internal task model is configured.",
    );
  }

  const imageInputs: AgentModelImageInput[] = [];
  const requestedMaxChars = Math.max(1, request.params.maxTokens) * 4;
  const maxChars = Math.min(server.maxResponseChars, requestedMaxChars);
  const systemPrompt =
    request.params.systemPrompt ??
    "Answer the MCP server sampling request. Do not call tools.";
  const userPrompt = createSamplingUserPrompt(request, imageInputs);
  const turn = await observeAgentModelCall(
    {
      stage: "mcp-sampling",
      provider: internalConfig.provider,
      model: internalConfig.model,
      operation: "createMcpSamplingMessage",
      requestPayload: { systemPrompt, userPrompt, imageInputs, tools: [] },
    },
    async (onRequestAttempt) =>
      await executeInternalTaskModelInference(config, {
        systemPrompt,
        userPrompt,
        ...(imageInputs.length > 0 ? { imageInputs } : {}),
        ...(signal ? { signal } : {}),
        ...(onRequestAttempt ? { onRequestAttempt } : {}),
      }),
  );
  const text = limitSamplingText(turn.text, maxChars);
  const truncated = text.length < turn.text.length;

  return {
    role: "assistant",
    content: {
      type: "text",
      text,
    },
    model: internalConfig.model,
    stopReason: normalizeSamplingStopReason(turn.stopReason, truncated),
  };
};

type McpOAuthAuthConfig = Extract<McpAuthConfig, { type: "oauth" }>;

export class McpOAuthAuthorizationRequiredError extends Error {
  constructor(
    readonly serverId: string,
    readonly authorizationUrl: string,
    readonly configPath: string,
  ) {
    super(formatMcpOAuthAuthorizationRequiredMessage(serverId));
  }
}

class ConfiguredMcpOAuthProvider implements OAuthClientProvider {
  private savedClientInformation: OAuthClientInformationMixed | undefined;
  private savedTokens: OAuthTokens | undefined;
  private savedCodeVerifier: string | undefined;
  private savedDiscoveryState: OAuthDiscoveryState | undefined;
  private coordinatedAccessToken: string | undefined;
  readonly fetch: typeof fetch;
  clientMetadataUrl?: string;
  lastSavedPath: string | undefined;
  lastAuthorizationUrl: string | undefined;

  constructor(
    private readonly auth: McpOAuthAuthConfig,
    private readonly context: Pick<
      McpConnectionContext,
      "workspaceRoot" | "env"
    >,
    private readonly server: Pick<
      McpEffectiveServerConfig,
      "id" | "transport" | "title" | "description" | "preset" | "clientName"
    >,
  ) {
    this.fetch = createCoordinatedOAuthFetch({
      lockPath: `${getUserMcpConfigPath()}.oauth-${createHash("sha256").update(server.id).digest("hex").slice(0, 24)}`,
      tokenEndpoint: () =>
        this.discoveryState()?.authorizationServerMetadata?.token_endpoint,
      readTokens: async () => {
        const current = (
          await loadMcpConfig(context.workspaceRoot)
        ).servers.find((entry) => entry.id === server.id);
        if (
          current?.auth?.type !== "oauth" ||
          current.transport.type === "stdio" ||
          server.transport.type === "stdio" ||
          resolveTemplateValue(current.transport.url, context) !==
            resolveTemplateValue(server.transport.url, context)
        )
          throw new Error(
            "OAuth connection settings changed. Reconnect the MCP server.",
          );
        return new ConfiguredMcpOAuthProvider(
          current.auth,
          context,
          current,
        ).tokens();
      },
      saveTokens: (tokens) => this.saveTokens(tokens),
      adoptTokens: (tokens) => {
        this.savedTokens = tokens;
        this.coordinatedAccessToken = tokens.access_token;
      },
    });
    const clientMetadataUrl = this.resolveClientMetadataUrl();
    if (clientMetadataUrl) this.clientMetadataUrl = clientMetadataUrl;
  }

  private resolveClientMetadataUrl(): string | undefined {
    if (this.auth.clientMetadataUrl)
      return resolveTemplateValue(this.auth.clientMetadataUrl, this.context);
    const redirectUrl = this.redirectUrl;
    return !this.auth.clientId &&
      redirectUrl &&
      usesMachdochOAuthCallback(String(redirectUrl))
      ? MACHDOCH_CLIENT_METADATA_URL
      : undefined;
  }

  get redirectUrl(): string | URL | undefined {
    return this.auth.redirectUrl
      ? resolveTemplateValue(this.auth.redirectUrl, this.context)
      : undefined;
  }

  get clientMetadata(): OAuthClientMetadata {
    const redirectUrl = this.redirectUrl;
    const scope = this.auth.scopes?.join(" ");
    const hasClientSecret = this.resolveClientSecret() !== undefined;

    return {
      redirect_uris: redirectUrl ? [String(redirectUrl)] : [],
      client_name: resolveMcpClientName(this.server),
      grant_types: redirectUrl
        ? ["authorization_code", "refresh_token"]
        : ["client_credentials"],
      response_types: redirectUrl ? ["code"] : [],
      token_endpoint_auth_method: hasClientSecret
        ? "client_secret_basic"
        : "none",
      ...(scope ? { scope } : {}),
    };
  }

  async state(): Promise<string> {
    const state = randomUUID();
    await this.persistOAuthState({ authorizationState: state });
    return state;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    const clientId = this.auth.clientId
      ? resolveTemplateValue(this.auth.clientId, this.context)
      : undefined;

    if (!clientId) {
      const registeredClient =
        this.savedClientInformation ??
        (isRecord(this.auth.clientInformation)
          ? (this.auth.clientInformation as OAuthClientInformationMixed)
          : undefined);
      const registeredName =
        registeredClient && "client_name" in registeredClient
          ? registeredClient.client_name
          : undefined;

      return registeredName === undefined ||
        registeredName === resolveMcpClientName(this.server)
        ? registeredClient
        : undefined;
    }

    const clientSecret = this.resolveClientSecret();

    return {
      ...this.clientMetadata,
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
    };
  }

  async saveClientInformation(
    clientInformation: OAuthClientInformationMixed,
  ): Promise<void> {
    this.savedClientInformation = clientInformation;
    await this.persistOAuthState({
      clientInformation: clientInformation as unknown as Record<
        string,
        unknown
      >,
    });
  }

  tokens(): OAuthTokens | undefined {
    if (this.savedTokens) {
      return this.savedTokens;
    }

    const accessToken =
      this.auth.accessToken ??
      (this.auth.accessTokenEnv
        ? resolveEnvironmentValue(this.auth.accessTokenEnv, this.context.env)
        : undefined);

    if (!accessToken) {
      return undefined;
    }

    const refreshToken =
      this.auth.refreshToken ??
      (this.auth.refreshTokenEnv
        ? resolveEnvironmentValue(this.auth.refreshTokenEnv, this.context.env)
        : undefined);
    const scope = this.auth.scopes?.join(" ");
    const configuredScope = this.auth.tokenScope ?? scope;

    return {
      access_token: accessToken,
      token_type: this.auth.tokenType ?? "Bearer",
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
      ...(this.auth.idToken ? { id_token: this.auth.idToken } : {}),
      ...(this.auth.expiresIn !== undefined
        ? { expires_in: this.auth.expiresIn }
        : {}),
      ...(configuredScope ? { scope: configuredScope } : {}),
      ...(this.auth.tokenIssuer ? { issuer: this.auth.tokenIssuer } : {}),
    };
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    if (this.coordinatedAccessToken === tokens.access_token) return;
    const refreshToken =
      tokens.refresh_token ??
      this.savedTokens?.refresh_token ??
      this.auth.refreshToken ??
      (this.auth.refreshTokenEnv
        ? resolveEnvironmentValue(this.auth.refreshTokenEnv, this.context.env)
        : undefined);

    this.savedTokens = {
      ...this.savedTokens,
      ...tokens,
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
    };
    this.savedCodeVerifier = undefined;
    this.lastAuthorizationUrl = undefined;

    await this.persistOAuthState({
      accessToken: this.savedTokens.access_token,
      refreshToken: this.savedTokens.refresh_token,
      tokenType: this.savedTokens.token_type,
      tokenScope: this.savedTokens.scope,
      tokenIssuer: this.savedTokens.issuer,
      expiresIn: this.savedTokens.expires_in,
      idToken: this.savedTokens.id_token,
      authorizationUrl: undefined,
      authorizationState: undefined,
      codeVerifier: undefined,
    });
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    this.lastAuthorizationUrl = authorizationUrl.href;
    await this.persistOAuthState({ authorizationUrl: authorizationUrl.href });
    throw new McpOAuthAuthorizationRequiredError(
      this.server.id,
      authorizationUrl.href,
      this.lastSavedPath ?? getUserMcpConfigPath(),
    );
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> {
    this.savedCodeVerifier = codeVerifier;
    await this.persistOAuthState({ codeVerifier });
  }

  codeVerifier(): string {
    const codeVerifier = this.savedCodeVerifier ?? this.auth.codeVerifier;

    if (!codeVerifier) {
      throw new Error(
        `MCP OAuth code verifier is not available for server \`${this.server.id}\`. Restart the authorization flow.`,
      );
    }

    return codeVerifier;
  }

  prepareTokenRequest(scope?: string): URLSearchParams | undefined {
    if (this.redirectUrl) {
      return undefined;
    }

    const params = new URLSearchParams({
      grant_type: "client_credentials",
    });

    if (scope) {
      params.set("scope", scope);
    }

    return params;
  }

  async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
    this.savedDiscoveryState = state;
    await this.persistOAuthState({
      discoveryState: state as unknown as Record<string, unknown>,
    });
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return (
      this.savedDiscoveryState ??
      (isRecord(this.auth.discoveryState)
        ? (this.auth.discoveryState as unknown as OAuthDiscoveryState)
        : undefined)
    );
  }

  async invalidateCredentials(
    scope: "all" | "client" | "tokens" | "verifier" | "discovery",
  ): Promise<void> {
    const patch: McpOAuthStatePatch = {};

    if (scope === "all" || scope === "client") {
      this.savedClientInformation = undefined;
      patch.clientInformation = undefined;
    }

    if (scope === "all" || scope === "tokens") {
      this.savedTokens = undefined;
      patch.accessToken = undefined;
      patch.refreshToken = undefined;
      patch.tokenType = undefined;
      patch.tokenScope = undefined;
      patch.tokenIssuer = undefined;
      patch.expiresIn = undefined;
      patch.idToken = undefined;
    }

    if (scope === "all" || scope === "verifier") {
      this.savedCodeVerifier = undefined;
      patch.codeVerifier = undefined;
      patch.authorizationUrl = undefined;
      patch.authorizationState = undefined;
    }

    if (scope === "all" || scope === "discovery") {
      this.savedDiscoveryState = undefined;
      patch.discoveryState = undefined;
    }

    if (Object.keys(patch).length > 0) {
      await this.persistOAuthState(patch);
    }
  }

  private async persistOAuthState(patch: McpOAuthStatePatch): Promise<void> {
    this.lastSavedPath = await saveUserMcpOAuthState(this.server, patch);
  }

  private resolveClientSecret(): string | undefined {
    return (
      this.auth.clientSecret ??
      (this.auth.clientSecretEnv
        ? resolveEnvironmentValue(this.auth.clientSecretEnv, this.context.env)
        : undefined)
    );
  }
}

const resolveAuthHeaders = (
  auth: McpAuthConfig | undefined,
  context: Pick<McpConnectionContext, "workspaceRoot" | "env">,
): Record<string, string> => {
  if (!auth || auth.type === "none") {
    return {};
  }

  if (auth.type === "bearer") {
    const token =
      auth.token ??
      (auth.tokenEnv
        ? resolveEnvironmentValue(auth.tokenEnv, context.env)
        : undefined);

    return token
      ? {
          [auth.headerName ?? "Authorization"]: `Bearer ${token}`,
        }
      : {};
  }

  if (auth.type === "headers") {
    return {
      ...(resolveStringRecord(auth.headers, context) ?? {}),
      ...Object.fromEntries(
        Object.entries(auth.envHeaders ?? {}).flatMap(
          ([headerName, envKey]) => {
            const value = resolveEnvironmentValue(envKey, context.env);
            return value ? [[headerName, value] as const] : [];
          },
        ),
      ),
    };
  }

  return {};
};

const createOAuthProvider = (
  context: McpConnectionContext,
): ConfiguredMcpOAuthProvider | undefined => {
  return context.server.auth?.type === "oauth"
    ? new ConfiguredMcpOAuthProvider(
        context.server.auth,
        context,
        context.server,
      )
    : undefined;
};

const createHttpHeaders = (
  transport: Extract<McpTransportConfig, { type: "streamable-http" | "sse" }>,
  context: McpConnectionContext,
): Record<string, string> => {
  return {
    ...(resolveStringRecord(transport.headers, context) ?? {}),
    ...resolveAuthHeaders(context.server.auth, context),
  };
};

const createStdioEnvironment = (
  transport: McpStdioTransportConfig,
  context: McpConnectionContext,
): Record<string, string> => {
  return {
    ...(transport.inheritEnvironment
      ? copyProcessEnv()
      : getDefaultEnvironment()),
    ...(resolveStringRecord(transport.env, context) ?? {}),
  };
};

const createTransport = (context: McpConnectionContext): Transport => {
  const { server } = context;
  const transport = server.transport;

  if (transport.type === "stdio") {
    return new ManagedMcpStdioTransport({
      command: resolveTemplateValue(transport.command, context),
      ...(transport.args
        ? {
            args: transport.args.map((arg) =>
              resolveTemplateValue(arg, context),
            ),
          }
        : {}),
      ...(transport.cwd
        ? { cwd: resolveTemplateValue(transport.cwd, context) }
        : {}),
      env: createStdioEnvironment(transport, context),
      stderr: transport.stderr ?? "pipe",
    });
  }

  if (transport.type === "streamable-http") {
    const headers = createHttpHeaders(transport, context);
    const authProvider = createOAuthProvider(context);

    return new StreamableHTTPClientTransport(
      new URL(resolveTemplateValue(transport.url, context)),
      {
        ...(authProvider ? { authProvider, fetch: authProvider.fetch } : {}),
        ...(Object.keys(headers).length > 0
          ? {
              requestInit: {
                headers,
              },
            }
          : {}),
        ...(transport.sessionId ? { sessionId: transport.sessionId } : {}),
      },
    ) as unknown as Transport;
  }

  const headers = createHttpHeaders(transport, context);
  const authProvider = createOAuthProvider(context);

  return new SSEClientTransport(
    new URL(resolveTemplateValue(transport.url, context)),
    {
      ...(authProvider ? { authProvider, fetch: authProvider.fetch } : {}),
      ...(Object.keys(headers).length > 0
        ? {
            requestInit: {
              headers,
            },
            eventSourceInit: {
              fetch: (input, init) =>
                fetch(input, {
                  ...init,
                  headers: {
                    ...(init?.headers ?? {}),
                    ...headers,
                  },
                }),
            },
          }
        : {}),
    },
  );
};

const getOAuthServerUrl = (context: McpConnectionContext): URL => {
  const transport = context.server.transport;

  if (transport.type === "stdio") {
    throw new Error(
      `MCP OAuth is only supported for HTTP/SSE servers; \`${context.server.id}\` uses stdio.`,
    );
  }

  return new URL(resolveTemplateValue(transport.url, context));
};

const getOAuthScope = (auth: McpOAuthAuthConfig): string | undefined => {
  return auth.scopes && auth.scopes.length > 0
    ? auth.scopes.join(" ")
    : undefined;
};

const createOAuthFlowResult = (
  serverId: string,
  result: AuthResult,
  provider: ConfiguredMcpOAuthProvider,
  extra: Pick<McpOAuthFlowResult, "stateVerified"> = {},
): McpOAuthFlowResult => {
  const status =
    result === "AUTHORIZED" ? "authorized" : "authorization-required";

  return {
    serverId,
    status,
    configPath: provider.lastSavedPath ?? getUserMcpConfigPath(),
    ...(provider.lastAuthorizationUrl
      ? { authorizationUrl: provider.lastAuthorizationUrl }
      : {}),
    ...extra,
  };
};

const EXTERNAL_URL_PROTOCOLS = new Set(["http:", "https:"]);

const getOpenExternalUrlCommand = (
  url: string,
): { command: string; args: string[] } => {
  switch (process.platform) {
    case "darwin":
      return { command: "open", args: [url] };
    case "win32":
      return {
        command: "rundll32.exe",
        args: ["url.dll,FileProtocolHandler", url],
      };
    default:
      return { command: "xdg-open", args: [url] };
  }
};

export const openExternalUrl = async (url: string): Promise<void> => {
  const parsedUrl = new URL(url);

  if (!EXTERNAL_URL_PROTOCOLS.has(parsedUrl.protocol)) {
    throw new Error("Machdoch opens only HTTP or HTTPS URLs.");
  }

  const { command, args } = getOpenExternalUrlCommand(parsedUrl.href);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });

    const handleError = (error: Error): void => {
      reject(error);
    };

    child.once("error", handleError);
    child.once("spawn", () => {
      child.off("error", handleError);
      child.unref();
      resolve();
    });
  });
};

const getOAuthAuthorizationUrlState = (
  authorizationUrl: string,
): string | undefined => {
  try {
    const parsedUrl = new URL(authorizationUrl);
    return normalizeOptionalString(
      parsedUrl.searchParams.get("state") ?? undefined,
    );
  } catch {
    return undefined;
  }
};

const WINDOWS_ABSOLUTE_PATH_PATTERN = /^[A-Za-z]:[\\/]/u;

const hasUriScheme = (value: string): boolean => {
  return (
    /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(value) &&
    !WINDOWS_ABSOLUTE_PATH_PATTERN.test(value)
  );
};

const createClientCapabilities = (
  server: McpEffectiveServerConfig,
): ClientCapabilities => {
  const capabilities: ClientCapabilities = mcpAppsEnabled()
    ? {
        extensions: {
          "io.modelcontextprotocol/ui": { mimeTypes: [mcpAppMimeType] },
        },
      }
    : {};

  if (server.roots !== "disabled") {
    capabilities.roots = { listChanged: false };
  }

  if (server.sampling !== "disabled") {
    capabilities.sampling = {};
  }

  if (server.tasks !== "disabled") {
    capabilities.tasks = {
      list: {},
      cancel: {},
    };
  }

  if (server.elicitation === "form") {
    capabilities.elicitation = { form: {} };
  }

  return capabilities;
};

const createClient = (context: McpConnectionContext): Client => {
  return new Client(
    { name: resolveMcpClientName(context.server), version: "0.1.0" },
    {
      capabilities: createClientCapabilities(context.server),
      enforceStrictCapabilities: false,
      versionNegotiation: { mode: "auto" },
    },
  );
};

const createRootName = (uri: string, fallback: string): string => {
  try {
    const parsed = new URL(uri);
    const pathname = decodeURIComponent(parsed.pathname);
    const name = basename(pathname);

    return name || parsed.hostname || fallback;
  } catch {
    return fallback;
  }
};

const createFileRoot = (
  rootPath: string,
  fallbackName: string,
): ListRootsResult["roots"][number] => {
  const uri = pathToFileURL(rootPath).href;

  return {
    uri,
    name: basename(rootPath) || fallbackName,
  };
};

const resolveConfiguredRoot = (
  entry: string,
  context: McpConnectionContext,
): ListRootsResult["roots"][number] | undefined => {
  const resolvedEntry = resolveTemplateValue(entry, context).trim();

  if (!resolvedEntry) {
    return undefined;
  }

  if (hasUriScheme(resolvedEntry)) {
    return {
      uri: resolvedEntry,
      name: createRootName(resolvedEntry, "MCP root"),
    };
  }

  const rootPath = isAbsolute(resolvedEntry)
    ? resolvedEntry
    : resolve(context.workspaceRoot, resolvedEntry);

  return createFileRoot(rootPath, basename(rootPath) || "MCP root");
};

const dedupeRoots = (
  roots: ListRootsResult["roots"],
): ListRootsResult["roots"] => {
  const seenUris = new Set<string>();

  return roots.filter((root) => {
    if (seenUris.has(root.uri)) {
      return false;
    }

    seenUris.add(root.uri);
    return true;
  });
};

const resolveMcpRoots = (
  context: McpConnectionContext,
): ListRootsResult["roots"] => {
  if (context.server.roots === "disabled") {
    return [];
  }

  if (context.server.roots === "workspace") {
    return [
      createFileRoot(
        context.workspaceRoot,
        basename(context.workspaceRoot) || "Workspace",
      ),
    ];
  }

  return dedupeRoots(
    context.server.roots.flatMap((entry) => {
      const root = resolveConfiguredRoot(entry, context);
      return root ? [root] : [];
    }),
  );
};

const elicitationScope = new AsyncLocalStorage<McpElicitationHandler>();

const answerElicitation = async (
  params: ElicitRequestFormParams,
  signal: AbortSignal,
): Promise<ElicitResult> => {
  const elicit = elicitationScope.getStore();
  if (!elicit) return { action: "decline" };
  const result = await elicit(params, signal);
  if (result.action !== "accept") return { action: result.action };
  const content = result.content ?? {};
  const invalid = validateToolArguments(params.requestedSchema, content);
  if (invalid) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `The answer does not match the requested form. ${invalid}`,
    );
  }
  return { action: "accept", content };
};

const registerClientRequestHandlers = (
  client: Client,
  context: McpConnectionContext,
  samplingHandler: McpSamplingHandler,
): void => {
  if (context.server.roots !== "disabled") {
    client.setRequestHandler("roots/list", async () => ({
      roots: resolveMcpRoots(context),
    }));
  }

  if (context.server.sampling !== "disabled") {
    client.setRequestHandler(
      "sampling/createMessage",
      async (request, handlerContext) => {
        assertSupportedSamplingRequest(request);
        return samplingHandler({
          workspaceRoot: context.workspaceRoot,
          server: context.server,
          request,
          signal: handlerContext.mcpReq.signal,
        });
      },
    );
  }

  if (context.server.elicitation === "form") {
    client.setRequestHandler(
      "elicitation/create",
      (request, handlerContext) => {
        if (request.params.mode === "url") {
          throw new ProtocolError(
            ProtocolErrorCode.InvalidParams,
            "machdoch answers form elicitations only.",
          );
        }
        return answerElicitation(request.params, handlerContext.mcpReq.signal);
      },
    );
  }
};

const maybeUnrefTimer = (timer: ReturnType<typeof setTimeout>): void => {
  const candidate = timer as { unref?: unknown };

  if (typeof candidate.unref === "function") {
    candidate.unref();
  }
};

const readTransportProtocolVersion = (
  transport: Transport,
): string | undefined => {
  const value = (transport as { protocolVersion?: unknown }).protocolVersion;

  return typeof value === "string" ? value : undefined;
};

const captureTransportProtocolVersion = (
  transport: Transport,
): (() => string | undefined) => {
  let protocolVersion: string | undefined;
  const originalSetProtocolVersion = transport.setProtocolVersion;

  if (originalSetProtocolVersion) {
    transport.setProtocolVersion = (version: string): void => {
      protocolVersion = version;
      originalSetProtocolVersion.call(transport, version);
    };
  }

  return () => protocolVersion ?? readTransportProtocolVersion(transport);
};

const createConnectionKey = (
  workspaceRoot: string,
  server: McpEffectiveServerConfig,
): string => {
  return createMcpMetadataHash({
    workspaceRoot: normalizeMcpWorkspaceKey(workspaceRoot),
    serverId: server.id,
    clientName: server.clientName,
    transport: server.transport,
    auth: server.auth ?? null,
    roots: server.roots,
    sampling: server.sampling,
    tasks: server.tasks,
    appsEnabled: mcpAppsEnabled(),
    timeoutMs: server.timeoutMs,
    maxTotalTimeoutMs: server.maxTotalTimeoutMs,
    idleShutdownMs: server.idleShutdownMs,
  });
};

const normalizeMcpWorkspaceKey = (workspaceRoot: string): string => {
  const path = resolve(workspaceRoot);
  return process.platform === "win32" ? path.toLowerCase() : path;
};

const connectionScopeKey = (workspaceRoot: string, serverId: string): string =>
  JSON.stringify([normalizeMcpWorkspaceKey(workspaceRoot), serverId]);

const waitForConnectionStep = <T>(
  start: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    void Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return start();
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });

const createRequestOptions = (
  server: McpEffectiveServerConfig,
  options: McpOperationOptions = {},
): RequestOptions => {
  return {
    timeout: server.timeoutMs,
    maxTotalTimeout: server.maxTotalTimeoutMs,
    resetTimeoutOnProgress: true,
    ...(options.signal ? { signal: options.signal } : {}),
    onprogress: (progress) => {
      const totalSuffix =
        progress.total !== undefined ? `/${progress.total}` : "";
      const message = progress.message
        ? `${progress.progress}${totalSuffix}: ${progress.message}`
        : `${progress.progress}${totalSuffix}`;

      void Promise.resolve(options.onProgress?.(message)).catch(
        () => undefined,
      );
    },
  };
};

const TASK_POLL_INTERVAL_MS = 2_500;

const emitTaskProgress = (
  options: McpOperationOptions,
  task: GetTaskResult,
  created = false,
): void => {
  const statusMessage = task.statusMessage ? `: ${task.statusMessage}` : "";
  void Promise.resolve(
    options.onProgress?.(
      `task ${task.taskId} ${created ? "created" : task.status}${statusMessage}`,
    ),
  ).catch(() => undefined);
};

const collectTaskToolResult = async (
  client: Client,
  server: McpEffectiveServerConfig,
  toolName: string,
  args: Record<string, unknown>,
  options: McpOperationOptions,
): Promise<CallToolResult> => {
  const requestOptions = createRequestOptions(server, options);
  const created = await client.request(
    {
      method: "tools/call",
      params: { name: toolName, arguments: args, task: {} },
    },
    specTypeSchemas.CreateTaskResult,
    requestOptions,
  );
  let task: GetTaskResult = created.task;
  emitTaskProgress(options, task, true);
  while (task.status === "working") {
    await sleep(task.pollInterval ?? TASK_POLL_INTERVAL_MS, undefined, {
      ...(options.signal ? { signal: options.signal } : {}),
    });
    task = await client.request(
      { method: "tasks/get", params: { taskId: task.taskId } },
      specTypeSchemas.GetTaskResult,
      requestOptions,
    );
    emitTaskProgress(options, task);
  }
  return client.request(
    { method: "tasks/result", params: { taskId: task.taskId } },
    specTypeSchemas.CallToolResult,
    requestOptions,
  );
};

const shouldCacheToolResult = (result: CallToolResult): boolean => {
  return result.isError !== true;
};

const resolveOperationCachePolicy = (
  options: McpOperationOptions,
  server: McpEffectiveServerConfig,
  operation: McpOperationCacheOptions["operation"],
  requiresReadOnly = false,
): McpOperationCacheOptions | undefined => {
  if (!options.cache || options.cache.operation !== operation) {
    return undefined;
  }

  if (requiresReadOnly && options.cache.readOnly !== true) {
    return undefined;
  }

  return {
    ...options.cache,
    enabled: options.cache.enabled ?? server.cache.enabled,
    ttlMs: options.cache.ttlMs ?? server.cache.ttlMs,
    forceRefresh: options.cache.forceRefresh ?? server.cache.forceRefresh,
  };
};

const hasCapability = (
  capabilities: Record<string, unknown> | undefined,
  key: "tools" | "resources" | "prompts",
): boolean => {
  return isRecord(capabilities?.[key]);
};

const listAllTools = async (
  client: Client,
  server: McpEffectiveServerConfig,
  options: McpOperationOptions,
): Promise<ListToolsResult["tools"]> => {
  return collectMcpPages(async (cursor) => {
    const result = await client.listTools(
      cursor ? { cursor } : undefined,
      createRequestOptions(server, options),
    );
    return {
      items: result.tools,
      ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
    };
  });
};

const listAllResources = async (
  client: Client,
  server: McpEffectiveServerConfig,
  options: McpOperationOptions,
): Promise<ListResourcesResult["resources"]> => {
  return collectMcpPages(async (cursor) => {
    const result = await client.listResources(
      cursor ? { cursor } : undefined,
      createRequestOptions(server, options),
    );
    return {
      items: result.resources,
      ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
    };
  });
};

const listAllResourceTemplates = async (
  client: Client,
  server: McpEffectiveServerConfig,
  options: McpOperationOptions,
): Promise<ListResourceTemplatesResult["resourceTemplates"]> => {
  return collectMcpPages(async (cursor) => {
    const result = await client.listResourceTemplates(
      cursor ? { cursor } : undefined,
      createRequestOptions(server, options),
    );
    return {
      items: result.resourceTemplates,
      ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
    };
  });
};

const listAllPrompts = async (
  client: Client,
  server: McpEffectiveServerConfig,
  options: McpOperationOptions,
): Promise<ListPromptsResult["prompts"]> => {
  return collectMcpPages(async (cursor) => {
    const result = await client.listPrompts(
      cursor ? { cursor } : undefined,
      createRequestOptions(server, options),
    );
    return {
      items: result.prompts,
      ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
    };
  });
};

const normalizeTool = (
  tool: ListToolsResult["tools"][number],
): McpDiscoveredTool => {
  return {
    name: tool.name,
    ...(tool._meta ? { _meta: tool._meta } : {}),
    ...(tool.title ? { title: tool.title } : {}),
    ...(tool.description ? { description: tool.description } : {}),
    inputSchema: tool.inputSchema,
    ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
    ...(tool.annotations
      ? {
          annotations: {
            ...(tool.annotations.readOnlyHint !== undefined
              ? { readOnlyHint: tool.annotations.readOnlyHint }
              : {}),
            ...(tool.annotations.destructiveHint !== undefined
              ? { destructiveHint: tool.annotations.destructiveHint }
              : {}),
            ...(tool.annotations.idempotentHint !== undefined
              ? { idempotentHint: tool.annotations.idempotentHint }
              : {}),
            ...(tool.annotations.openWorldHint !== undefined
              ? { openWorldHint: tool.annotations.openWorldHint }
              : {}),
          },
        }
      : {}),
    ...(tool.execution?.taskSupport === "optional" ||
    tool.execution?.taskSupport === "required" ||
    tool.execution?.taskSupport === "forbidden"
      ? { taskSupport: tool.execution.taskSupport }
      : {}),
  };
};

const normalizeResource = (
  resource: ListResourcesResult["resources"][number],
): McpDiscoveredResource => {
  return {
    uri: resource.uri,
    name: resource.name,
    ...(resource.title ? { title: resource.title } : {}),
    ...(resource.description ? { description: resource.description } : {}),
    ...(resource.mimeType ? { mimeType: resource.mimeType } : {}),
    ...(typeof resource.size === "number" ? { size: resource.size } : {}),
  };
};

const normalizeResourceTemplate = (
  template: ListResourceTemplatesResult["resourceTemplates"][number],
): McpDiscoveredResourceTemplate => {
  return {
    uriTemplate: template.uriTemplate,
    name: template.name,
    ...(template.title ? { title: template.title } : {}),
    ...(template.description ? { description: template.description } : {}),
    ...(template.mimeType ? { mimeType: template.mimeType } : {}),
  };
};

const normalizePrompt = (
  prompt: ListPromptsResult["prompts"][number],
): McpDiscoveredPrompt => {
  return {
    name: prompt.name,
    ...(prompt.title ? { title: prompt.title } : {}),
    ...(prompt.description ? { description: prompt.description } : {}),
    ...(prompt.arguments
      ? {
          arguments: prompt.arguments.map((argument) => ({
            name: argument.name,
            ...(argument.description
              ? { description: argument.description }
              : {}),
            ...(argument.required !== undefined
              ? { required: argument.required }
              : {}),
          })),
        }
      : {}),
  };
};

const isMcpRequestFailure = (error: unknown): boolean => {
  return (
    error instanceof ProtocolError ||
    (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) ||
    (error instanceof Error && error.name === "AbortError")
  );
};

export class McpClientManager {
  private readonly connections = new Map<string, McpConnection>();
  private readonly closingConnections = new WeakMap<
    McpConnection,
    Promise<void>
  >();
  private readonly pendingConnections = new Map<
    string,
    {
      scope: string;
      controller: AbortController;
      promise: Promise<McpConnection>;
    }
  >();
  private readonly activeClosures = new Map<McpConnection, Promise<void>>();
  private readonly closingScopes = new Map<string, Promise<void>>();
  private closingAll: Promise<void> | undefined;
  private readonly createClientImpl: (context: McpConnectionContext) => Client;
  private readonly createTransportImpl: (
    context: McpConnectionContext,
  ) => Transport;
  private readonly samplingHandler: McpSamplingHandler;
  private readonly loadRuntimeEnvironmentImpl: () => Promise<
    Record<string, string>
  >;
  private readonly readKeychainSecretImpl: (
    account: string,
  ) => Promise<string | null>;
  private readonly now: () => number;
  private readonly setIdleTimerImpl: (
    handler: () => void,
    timeoutMs: number,
  ) => ReturnType<typeof setTimeout>;
  private readonly clearIdleTimerImpl: (
    timer: ReturnType<typeof setTimeout>,
  ) => void;

  constructor(options: McpClientManagerOptions = {}) {
    this.createClientImpl = options.createClient ?? createClient;
    this.createTransportImpl = options.createTransport ?? createTransport;
    this.samplingHandler =
      options.samplingHandler ?? createProviderSamplingHandler;
    this.loadRuntimeEnvironmentImpl =
      options.loadRuntimeEnvironment ?? loadRuntimeEnvironment;
    this.readKeychainSecretImpl =
      options.readKeychainSecret ?? readKeychainSecret;
    this.now = options.now ?? Date.now;
    this.setIdleTimerImpl = options.setIdleTimer ?? setTimeout;
    this.clearIdleTimerImpl = options.clearIdleTimer ?? clearTimeout;
  }

  private clearConnectionIdleTimer(connection: McpConnection): void {
    if (!connection.idleTimer) {
      return;
    }

    this.clearIdleTimerImpl(connection.idleTimer);
    delete connection.idleTimer;
  }

  private scheduleIdleShutdown(connection: McpConnection): void {
    this.clearConnectionIdleTimer(connection);

    if (
      this.connections.get(connection.key) !== connection ||
      connection.idleShutdownMs <= 0 ||
      connection.activeOperations > 0
    ) {
      return;
    }

    const elapsedMs = Math.max(0, this.now() - connection.lastUsedAt);
    const remainingMs = Math.max(0, connection.idleShutdownMs - elapsedMs);
    const timer = this.setIdleTimerImpl(() => {
      void this.closeConnectionIfIdle(connection.key, connection);
    }, remainingMs);

    maybeUnrefTimer(timer);
    connection.idleTimer = timer;
  }

  private async closeConnection(
    key: string,
    connection: McpConnection,
  ): Promise<void> {
    const closing = this.closingConnections.get(connection);
    if (closing) return closing;
    this.clearConnectionIdleTimer(connection);

    if (this.connections.get(key) === connection) {
      this.connections.delete(key);
    }

    const close = Promise.resolve()
      .then(() => connection.transport.close())
      .catch(() => undefined);
    this.closingConnections.set(connection, close);
    this.activeClosures.set(connection, close);
    try {
      await close;
    } finally {
      this.activeClosures.delete(connection);
    }
  }

  private async closeConnectionIfIdle(
    key: string,
    connection: McpConnection,
  ): Promise<void> {
    if (this.connections.get(key) !== connection) {
      return;
    }

    if (connection.activeOperations > 0) {
      this.scheduleIdleShutdown(connection);
      return;
    }

    if (
      connection.idleShutdownMs > 0 &&
      this.now() - connection.lastUsedAt < connection.idleShutdownMs
    ) {
      this.scheduleIdleShutdown(connection);
      return;
    }

    await this.closeConnection(key, connection);
  }

  private async getOrCreateConnection(
    workspaceRoot: string,
    server: McpEffectiveServerConfig,
  ): Promise<McpConnection> {
    const scope = connectionScopeKey(workspaceRoot, server.id);
    if (this.closingAll || this.closingScopes.has(scope)) {
      throw new SdkError(
        SdkErrorCode.ConnectionClosed,
        "The MCP connection is shutting down.",
      );
    }
    const key = createConnectionKey(workspaceRoot, server);
    const current = this.connections.get(key);

    if (current) {
      return current;
    }

    const pending = this.pendingConnections.get(key);

    if (pending) {
      return pending.promise;
    }

    const controller = new AbortController();
    const connection = elicitationScope.exit(() =>
      this.createConnection(key, workspaceRoot, server, controller.signal),
    );
    this.pendingConnections.set(key, {
      scope,
      controller,
      promise: connection,
    });

    try {
      return await connection;
    } finally {
      if (this.pendingConnections.get(key)?.promise === connection) {
        this.pendingConnections.delete(key);
      }
    }
  }

  private async withKeychainToken(
    server: McpEffectiveServerConfig,
  ): Promise<McpEffectiveServerConfig> {
    if (server.auth?.type !== "bearer" || !server.auth.tokenKeychain)
      return server;
    const token = await this.readKeychainSecretImpl(server.auth.tokenKeychain);
    if (!token)
      throw new Error(
        `${server.title ?? server.id} has no token in the system keychain. Connect it again.`,
      );
    return { ...server, auth: { ...server.auth, token } };
  }

  private async createConnection(
    key: string,
    workspaceRoot: string,
    server: McpEffectiveServerConfig,
    signal: AbortSignal,
  ): Promise<McpConnection> {
    const current = this.connections.get(key);

    if (current) {
      return current;
    }

    const env = await waitForConnectionStep(
      () => this.loadRuntimeEnvironmentImpl(),
      signal,
    );
    signal.throwIfAborted();
    const context: McpConnectionContext = {
      workspaceRoot,
      env,
      server: await waitForConnectionStep(
        () => this.withKeychainToken(server),
        signal,
      ),
    };
    signal.throwIfAborted();
    const transport = this.createTransportImpl(context);
    let connection: McpConnection | undefined;
    try {
      const client = this.createClientImpl(context);
      const getProtocolVersion = captureTransportProtocolVersion(transport);
      let closed = false;
      const previousOnClose = client.onclose;
      client.onclose = () => {
        closed = true;
        if (connection) {
          this.clearConnectionIdleTimer(connection);
          if (this.connections.get(key) === connection)
            this.connections.delete(key);
        }
        previousOnClose?.();
      };
      registerClientRequestHandlers(client, context, this.samplingHandler);
      await waitForConnectionStep(
        () =>
          client.connect(transport, {
            timeout: server.timeoutMs,
            maxTotalTimeout: server.maxTotalTimeoutMs,
            signal,
          }),
        signal,
      );
      signal.throwIfAborted();
      if (closed) {
        throw new SdkError(
          SdkErrorCode.ConnectionClosed,
          "The MCP connection closed during startup.",
        );
      }
      const connectedAt = this.now();
      const protocolVersion = getProtocolVersion();
      connection = {
        key,
        client,
        transport,
        server,
        workspaceRoot,
        connectedAt,
        lastUsedAt: connectedAt,
        activeOperations: 0,
        idleShutdownMs: server.idleShutdownMs,
        ...(protocolVersion ? { protocolVersion } : {}),
      };
      this.connections.set(key, connection);
      this.scheduleIdleShutdown(connection);
      return connection;
    } catch (error) {
      if (connection && this.connections.get(key) === connection)
        this.connections.delete(key);
      await Promise.resolve()
        .then(() => transport.close())
        .catch(() => undefined);
      throw error;
    }
  }

  private async acquireConnection(
    workspaceRoot: string,
    server: McpEffectiveServerConfig,
  ): Promise<McpConnectionLease> {
    const connection = await this.getOrCreateConnection(workspaceRoot, server);
    if (this.connections.get(connection.key) !== connection) {
      throw new SdkError(
        SdkErrorCode.ConnectionClosed,
        "The MCP connection closed before the operation started.",
      );
    }
    let released = false;

    this.clearConnectionIdleTimer(connection);
    connection.activeOperations += 1;
    connection.lastUsedAt = this.now();

    return {
      connection,
      release: () => {
        if (released) {
          return;
        }

        released = true;
        connection.activeOperations = Math.max(
          0,
          connection.activeOperations - 1,
        );
        connection.lastUsedAt = this.now();
        this.scheduleIdleShutdown(connection);
      },
    };
  }

  private async withConnection<T>(
    workspaceRoot: string,
    server: McpEffectiveServerConfig,
    operation: (connection: McpConnection) => Promise<T>,
    options: { retryAfterConnectionFailure?: boolean } = {},
  ): Promise<T> {
    const lease = await this.acquireConnection(workspaceRoot, server);

    try {
      return await operation(lease.connection);
    } catch (error) {
      // An RPC rejection or cancelled request does not make the shared
      // transport unusable. Closing it kills unrelated concurrent work and
      // respawns stdio servers for ordinary validation failures.
      if (isMcpRequestFailure(error)) throw error;
      const failedConnection = lease.connection;
      lease.release();
      await this.closeConnection(failedConnection.key, failedConnection);

      if (!options.retryAfterConnectionFailure) {
        throw error;
      }

      const retryLease = await this.acquireConnection(workspaceRoot, server);

      try {
        return await operation(retryLease.connection);
      } catch (retryError) {
        if (!isMcpRequestFailure(retryError)) {
          await this.closeConnection(
            retryLease.connection.key,
            retryLease.connection,
          );
        }
        throw retryError;
      } finally {
        retryLease.release();
      }
    } finally {
      lease.release();
    }
  }

  async getConnection(
    workspaceRoot: string,
    server: McpEffectiveServerConfig,
  ): Promise<McpConnection> {
    const lease = await this.acquireConnection(workspaceRoot, server);
    const { connection } = lease;
    lease.release();
    return connection;
  }

  listConnections(): McpConnectionStatus[] {
    return [...this.connections.values()].map((connection) => {
      const closesAt =
        connection.idleShutdownMs > 0 && connection.activeOperations === 0
          ? new Date(
              connection.lastUsedAt + connection.idleShutdownMs,
            ).toISOString()
          : undefined;

      return {
        workspaceRoot: connection.workspaceRoot,
        serverId: connection.server.id,
        transportType: connection.server.transport.type,
        ...(connection.protocolVersion
          ? { protocolVersion: connection.protocolVersion }
          : {}),
        connectedAt: new Date(connection.connectedAt).toISOString(),
        lastUsedAt: new Date(connection.lastUsedAt).toISOString(),
        activeOperations: connection.activeOperations,
        idleShutdownMs: connection.idleShutdownMs,
        roots: connection.server.roots,
        sampling: connection.server.sampling,
        tasks: connection.server.tasks,
        ...(closesAt ? { closesAt } : {}),
      };
    });
  }

  async closeServer(workspaceRoot: string, serverId: string): Promise<void> {
    if (this.closingAll) return this.closingAll;
    const scope = connectionScopeKey(workspaceRoot, serverId);
    const existing = this.closingScopes.get(scope);
    if (existing) return existing;
    const closing = Promise.resolve().then(async () => {
      const pending = [...this.pendingConnections.values()].filter(
        (entry) => entry.scope === scope,
      );
      for (const entry of pending)
        entry.controller.abort(
          new SdkError(
            SdkErrorCode.ConnectionClosed,
            "MCP server startup was cancelled by shutdown.",
          ),
        );
      const matches = (connection: McpConnection) =>
        connectionScopeKey(connection.workspaceRoot, connection.server.id) ===
        scope;
      await Promise.allSettled([
        ...pending.map((entry) => entry.promise),
        ...[...this.connections.values()]
          .filter(matches)
          .map((connection) =>
            this.closeConnection(connection.key, connection),
          ),
        ...[...this.activeClosures]
          .filter(([connection]) => matches(connection))
          .map(([, promise]) => promise),
      ]);
    });
    this.closingScopes.set(scope, closing);
    try {
      await closing;
    } finally {
      if (this.closingScopes.get(scope) === closing)
        this.closingScopes.delete(scope);
    }
  }

  async closeAll(): Promise<void> {
    if (this.closingAll) return this.closingAll;
    const closing = Promise.resolve().then(async () => {
      const pending = [...this.pendingConnections.values()];
      for (const entry of pending)
        entry.controller.abort(
          new SdkError(
            SdkErrorCode.ConnectionClosed,
            "MCP startup was cancelled by shutdown.",
          ),
        );
      await Promise.allSettled([
        ...pending.map((entry) => entry.promise),
        ...[...this.connections.values()].map((connection) =>
          this.closeConnection(connection.key, connection),
        ),
        ...this.activeClosures.values(),
        ...this.closingScopes.values(),
      ]);
    });
    this.closingAll = closing;
    try {
      await closing;
    } finally {
      if (this.closingAll === closing) this.closingAll = undefined;
    }
  }

  async beginOAuth(
    workspaceRoot: string,
    serverId: string,
    options: McpOperationOptions = {},
  ): Promise<McpOAuthFlowResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    if (server.auth?.type !== "oauth") {
      throw new Error(
        `MCP server \`${server.id}\` is not configured for OAuth.`,
      );
    }

    const env = await this.loadRuntimeEnvironmentImpl();
    const context: McpConnectionContext = { workspaceRoot, env, server };
    const provider = new ConfiguredMcpOAuthProvider(
      server.auth,
      context,
      server,
    );
    const scope = getOAuthScope(server.auth);

    try {
      const result = await runOAuthFlow(provider, {
        serverUrl: getOAuthServerUrl(context),
        fetchFn: provider.fetch,
        ...(scope ? { scope } : {}),
      });

      return createOAuthFlowResult(server.id, result, provider);
    } catch (error) {
      if (error instanceof McpOAuthAuthorizationRequiredError) {
        return {
          serverId: error.serverId,
          status: "authorization-required",
          configPath: error.configPath,
          authorizationUrl: error.authorizationUrl,
        };
      }

      throw error;
    }
  }

  async authorizeOAuth(
    workspaceRoot: string,
    serverId: string,
    options: McpInteractiveOAuthOptions = {},
  ): Promise<McpOAuthFlowResult> {
    const {
      callbackTimeoutMs,
      openAuthorizationUrl = openExternalUrl,
      ...operationOptions
    } = options;
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      operationOptions,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    if (server.auth?.type !== "oauth") {
      throw new Error(
        `MCP server \`${server.id}\` is not configured for OAuth.`,
      );
    }

    const env = await this.loadRuntimeEnvironmentImpl();
    const context: McpConnectionContext = { workspaceRoot, env, server };
    const redirectUrl = server.auth.redirectUrl
      ? resolveTemplateValue(server.auth.redirectUrl, context)
      : undefined;

    if (!redirectUrl || !isMcpOAuthLoopbackRedirectUrl(redirectUrl)) {
      const result = await this.beginOAuth(
        workspaceRoot,
        serverId,
        operationOptions,
      );

      if (result.authorizationUrl) {
        await openAuthorizationUrl(result.authorizationUrl);
      }

      return result;
    }

    const result = await this.beginOAuth(
      workspaceRoot,
      serverId,
      operationOptions,
    );

    if (
      result.status !== "authorization-required" ||
      !result.authorizationUrl
    ) {
      return result;
    }

    const expectedState = getOAuthAuthorizationUrlState(
      result.authorizationUrl,
    );
    let callbackServer:
      | Awaited<ReturnType<typeof createMcpOAuthLoopbackCallbackServer>>
      | undefined;
    let authorizationResult: McpOAuthFlowResult | undefined;
    let authorizationFailure: unknown;
    let authorizationFailed = false;
    try {
      const authorizedServer = await resolveOperationServer(
        workspaceRoot,
        serverId,
        operationOptions,
      );
      const expectation =
        authorizedServer?.auth?.type === "oauth"
          ? oauthCallbackExpectation(authorizedServer.auth)
          : {};
      callbackServer = await createMcpOAuthLoopbackCallbackServer(redirectUrl, {
        ...expectation,
        ...(expectedState ? { expectedState } : {}),
        ...(callbackTimeoutMs !== undefined
          ? { timeoutMs: callbackTimeoutMs }
          : {}),
      });
      await openAuthorizationUrl(result.authorizationUrl);
      const callbackUrl = await callbackServer.waitForCallback();
      authorizationResult = await this.finishOAuth(
        workspaceRoot,
        serverId,
        callbackUrl,
        operationOptions,
      );
    } catch (error) {
      authorizationFailed = true;
      authorizationFailure = error;
    }

    if (callbackServer) {
      try {
        await callbackServer.close();
      } catch (error) {
        if (!authorizationFailed) {
          authorizationFailed = true;
          authorizationFailure = error;
        }
      }
    }

    if (authorizationFailed) {
      throw new Error(
        formatMcpOAuthAuthorizationFailureMessage(
          serverId,
          authorizationFailure instanceof Error
            ? authorizationFailure.message
            : String(authorizationFailure),
        ),
        { cause: authorizationFailure },
      );
    }

    if (!authorizationResult) {
      throw new Error(
        formatMcpOAuthAuthorizationFailureMessage(
          serverId,
          "The authorization flow ended without a result.",
        ),
      );
    }

    return authorizationResult;
  }

  async finishOAuth(
    workspaceRoot: string,
    serverId: string,
    authorizationResponse: string,
    options: McpOperationOptions = {},
  ): Promise<McpOAuthFlowResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    if (server.auth?.type !== "oauth") {
      throw new Error(
        `MCP server \`${server.id}\` is not configured for OAuth.`,
      );
    }

    const parsed = parseOAuthCallback(
      authorizationResponse,
      oauthCallbackExpectation(server.auth),
    );
    const stateVerified = parsed.stateVerified;
    const env = await this.loadRuntimeEnvironmentImpl();
    const context: McpConnectionContext = { workspaceRoot, env, server };
    const provider = new ConfiguredMcpOAuthProvider(
      server.auth,
      context,
      server,
    );
    const scope = getOAuthScope(server.auth);
    const result = await runOAuthFlow(provider, {
      serverUrl: getOAuthServerUrl(context),
      fetchFn: provider.fetch,
      authorizationCode: parsed.code,
      ...(parsed.iss ? { iss: parsed.iss } : {}),
      ...(scope ? { scope } : {}),
    });

    await this.closeServer(workspaceRoot, server.id);

    return createOAuthFlowResult(server.id, result, provider, {
      ...(stateVerified !== undefined ? { stateVerified } : {}),
    });
  }

  async discoverServer(
    workspaceRoot: string,
    server: McpEffectiveServerConfig,
    options: McpOperationOptions = {},
  ): Promise<McpServerDiscovery> {
    return this.withConnection(
      workspaceRoot,
      server,
      async ({ client, protocolVersion }) => {
        const capabilities = client.getServerCapabilities() as
          | Record<string, unknown>
          | undefined;
        const supportsResources = hasCapability(capabilities, "resources");
        const [tools, resources, resourceTemplates, prompts] =
          await Promise.all([
            hasCapability(capabilities, "tools")
              ? listAllTools(client, server, options)
              : [],
            supportsResources ? listAllResources(client, server, options) : [],
            supportsResources
              ? listAllResourceTemplates(client, server, options)
              : [],
            hasCapability(capabilities, "prompts")
              ? listAllPrompts(client, server, options)
              : [],
          ]);
        const serverVersion = client.getServerVersion();
        const instructions = client.getInstructions();

        return enrichMcpDiscoveryMetadata({
          serverId: server.id,
          discoveredAt: new Date().toISOString(),
          ...(protocolVersion ? { protocolVersion } : {}),
          ...(serverVersion
            ? {
                serverVersion: {
                  ...(serverVersion.name ? { name: serverVersion.name } : {}),
                  ...(serverVersion.version
                    ? { version: serverVersion.version }
                    : {}),
                },
              }
            : {}),
          ...(instructions ? { instructions } : {}),
          transportType: server.transport.type,
          ...(capabilities ? { capabilities } : {}),
          tools: tools.map(normalizeTool),
          resources: resources.map(normalizeResource),
          resourceTemplates: resourceTemplates.map(normalizeResourceTemplate),
          prompts: prompts.map(normalizePrompt),
        });
      },
      { retryAfterConnectionFailure: true },
    );
  }

  async discoverServerById(
    workspaceRoot: string,
    serverId: string,
    options: McpOperationOptions & { persist?: boolean } = {},
  ): Promise<{
    discovery: McpServerDiscovery;
    cachePath?: string;
    changes?: McpDiscoveryChangeSet;
  }> {
    const config = await loadMcpConfig(workspaceRoot, options.configOverride);
    const server = getEnabledMcpServer(config, serverId);

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    const previousDiscovery =
      options.persist === true
        ? (await loadMcpDiscoveryCache(workspaceRoot)).servers[server.id]
        : undefined;
    const discovery = await this.discoverServer(workspaceRoot, server, options);
    const changes =
      options.persist === true
        ? compareMcpDiscoveries(previousDiscovery, discovery)
        : undefined;
    const cachePath =
      options.persist === true
        ? await saveWorkspaceMcpDiscovery(workspaceRoot, discovery)
        : undefined;
    if (options.persist === true)
      await pinMcpToolsOnFirstUse(server, discovery.tools);

    return {
      discovery,
      ...(cachePath ? { cachePath } : {}),
      ...(changes ? { changes } : {}),
    };
  }

  async callTool(
    workspaceRoot: string,
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    options: McpOperationOptions = {},
  ): Promise<CallToolResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    const cachedDiscovery =
      options.authoritativeDiscovery ??
      (await loadMcpDiscoveryCache(workspaceRoot)).servers[server.id];
    const discovery = cachedDiscovery?.tools.some(
      (tool) => tool.name === toolName,
    )
      ? cachedDiscovery
      : await this.discoverServer(workspaceRoot, server, options);
    const discoveredTool = discovery.tools.find(
      (tool) => tool.name === toolName,
    );
    if (!discoveredTool) {
      throw new Error(
        `MCP tool \`${server.id}.${toolName}\` was not present in authoritative discovery metadata.`,
      );
    }
    const argumentValidationError = validateToolArguments(
      discoveredTool.inputSchema,
      args,
    );
    const ui = mcpAppToolUiSchema.safeParse(discoveredTool._meta?.ui);
    if (discoveredTool._meta?.ui !== undefined && !ui.success)
      throw new Error("This MCP tool has invalid app visibility metadata.");
    if (
      ui.success &&
      ui.data.visibility &&
      !ui.data.visibility.includes(options.caller ?? "model")
    )
      throw new Error("This MCP tool is not available to this caller.");
    if (server.toolOverrides?.[toolName]?.enabled === false)
      throw new Error("This MCP tool is disabled.");
    if (
      !isPinnedMcpTool(
        await pinMcpToolsOnFirstUse(server, discovery.tools),
        discoveredTool,
      )
    ) {
      if (discovery !== cachedDiscovery)
        await saveWorkspaceMcpDiscovery(workspaceRoot, discovery);
      throw new Error(
        `MCP tool \`${server.id}.${toolName}\` changed and waits for the user's approval in MCP settings.`,
      );
    }
    if (argumentValidationError) {
      throw new Error(
        `MCP tool \`${server.id}.${toolName}\` was not called. ${argumentValidationError}`,
      );
    }

    await recordNativeMcpUsage(
      workspaceRoot,
      server,
      "tool",
      "invoked",
      toolName,
    );

    const cachePolicy = resolveOperationCachePolicy(
      options,
      server,
      "tool",
      true,
    );
    const cacheLookup = mcpRunCacheManager.get<CallToolResult>({
      workspaceRoot,
      serverId: server.id,
      serverIdentity: createConnectionKey(workspaceRoot, server),
      operation: "tool",
      target: toolName,
      args,
      ...(cachePolicy ? { policy: cachePolicy } : {}),
    });

    if (cacheLookup.hit && cacheLookup.entry) {
      await recordNativeMcpUsage(
        workspaceRoot,
        server,
        "tool",
        "cache-hit",
        toolName,
      );
      return {
        ...cacheLookup.entry.value,
        _meta: {
          ...cacheLookup.entry.value._meta,
          ...(ui.success ? { "machdoch/toolUi": ui.data } : {}),
        },
      };
    }

    const requiresTaskStream = discoveredTool.taskSupport === "required";

    if (requiresTaskStream && server.tasks === "disabled") {
      throw new Error(
        `MCP tool \`${server.id}.${toolName}\` requires task execution, but tasks are disabled for this server.`,
      );
    }

    const result = await runTrackedNativeMcpRemoteOperation(
      workspaceRoot,
      server,
      "tool",
      toolName,
      async () =>
        this.withConnection(workspaceRoot, server, async ({ client }) => {
          const call = (): Promise<CallToolResult> =>
            requiresTaskStream
              ? collectTaskToolResult(client, server, toolName, args, options)
              : (client.callTool(
                  { name: toolName, arguments: args },
                  createRequestOptions(server, options),
                ) as Promise<CallToolResult>);
          return options.elicit
            ? elicitationScope.run(options.elicit, call)
            : elicitationScope.exit(call);
        }),
    );

    if (cachePolicy && shouldCacheToolResult(result)) {
      mcpRunCacheManager.set(
        {
          workspaceRoot,
          serverId: server.id,
          operation: "tool",
          target: toolName,
          serverIdentity: createConnectionKey(workspaceRoot, server),
          args,
          policy: cachePolicy,
        },
        result,
      );
    }

    return {
      ...result,
      _meta: {
        ...result._meta,
        ...(ui.success ? { "machdoch/toolUi": ui.data } : {}),
      },
    };
  }

  async listTasks(
    workspaceRoot: string,
    serverId: string,
    cursor: string | undefined,
    options: McpOperationOptions = {},
  ): Promise<ListTasksResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    if (server.tasks === "disabled") {
      throw new Error(`MCP tasks are disabled for server \`${serverId}\`.`);
    }

    await recordNativeMcpUsage(
      workspaceRoot,
      server,
      "task",
      "invoked",
      "list",
    );

    return runTrackedNativeMcpRemoteOperation(
      workspaceRoot,
      server,
      "task",
      "list",
      () =>
        this.withConnection(
          workspaceRoot,
          server,
          ({ client }) =>
            client.request(
              { method: "tasks/list", params: cursor ? { cursor } : {} },
              specTypeSchemas.ListTasksResult,
              createRequestOptions(server, options),
            ),
          { retryAfterConnectionFailure: true },
        ),
    );
  }

  async getTask(
    workspaceRoot: string,
    serverId: string,
    taskId: string,
    options: McpOperationOptions = {},
  ): Promise<GetTaskResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    if (server.tasks === "disabled") {
      throw new Error(`MCP tasks are disabled for server \`${serverId}\`.`);
    }

    await recordNativeMcpUsage(workspaceRoot, server, "task", "invoked", "get");

    return runTrackedNativeMcpRemoteOperation(
      workspaceRoot,
      server,
      "task",
      "get",
      () =>
        this.withConnection(
          workspaceRoot,
          server,
          ({ client }) =>
            client.request(
              { method: "tasks/get", params: { taskId } },
              specTypeSchemas.GetTaskResult,
              createRequestOptions(server, options),
            ),
          { retryAfterConnectionFailure: true },
        ),
    );
  }

  async getTaskResult(
    workspaceRoot: string,
    serverId: string,
    taskId: string,
    options: McpOperationOptions = {},
  ): Promise<GetTaskPayloadResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    if (server.tasks === "disabled") {
      throw new Error(`MCP tasks are disabled for server \`${serverId}\`.`);
    }

    await recordNativeMcpUsage(
      workspaceRoot,
      server,
      "task",
      "invoked",
      "result",
    );

    return runTrackedNativeMcpRemoteOperation(
      workspaceRoot,
      server,
      "task",
      "result",
      () =>
        this.withConnection(
          workspaceRoot,
          server,
          ({ client }) =>
            client.request(
              { method: "tasks/result", params: { taskId } },
              specTypeSchemas.GetTaskPayloadResult,
              createRequestOptions(server, options),
            ),
          { retryAfterConnectionFailure: true },
        ),
    );
  }

  async cancelTask(
    workspaceRoot: string,
    serverId: string,
    taskId: string,
    options: McpOperationOptions = {},
  ): Promise<CancelTaskResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    if (server.tasks === "disabled") {
      throw new Error(`MCP tasks are disabled for server \`${serverId}\`.`);
    }

    await recordNativeMcpUsage(
      workspaceRoot,
      server,
      "task",
      "invoked",
      "cancel",
    );

    return runTrackedNativeMcpRemoteOperation(
      workspaceRoot,
      server,
      "task",
      "cancel",
      () =>
        this.withConnection(workspaceRoot, server, ({ client }) =>
          client.request(
            { method: "tasks/cancel", params: { taskId } },
            specTypeSchemas.CancelTaskResult,
            createRequestOptions(server, options),
          ),
        ),
    );
  }

  async readResource(
    workspaceRoot: string,
    serverId: string,
    uri: string,
    options: McpOperationOptions = {},
  ): Promise<ReadResourceResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    await recordNativeMcpUsage(
      workspaceRoot,
      server,
      "resource",
      "invoked",
      uri,
    );

    const cachePolicy = resolveOperationCachePolicy(
      options,
      server,
      "resource",
    );
    const cacheLookup = mcpRunCacheManager.get<ReadResourceResult>({
      workspaceRoot,
      serverId: server.id,
      serverIdentity: createConnectionKey(workspaceRoot, server),
      operation: "resource",
      target: uri,
      ...(cachePolicy ? { policy: cachePolicy } : {}),
    });

    if (cacheLookup.hit && cacheLookup.entry) {
      await recordNativeMcpUsage(
        workspaceRoot,
        server,
        "resource",
        "cache-hit",
        uri,
      );
      return cacheLookup.entry.value;
    }

    const result = await runTrackedNativeMcpRemoteOperation(
      workspaceRoot,
      server,
      "resource",
      uri,
      () =>
        this.withConnection(
          workspaceRoot,
          server,
          ({ client }) =>
            client.readResource({ uri }, createRequestOptions(server, options)),
          { retryAfterConnectionFailure: true },
        ),
    );

    if (cachePolicy) {
      mcpRunCacheManager.set(
        {
          workspaceRoot,
          serverId: server.id,
          operation: "resource",
          target: uri,
          serverIdentity: createConnectionKey(workspaceRoot, server),
          policy: cachePolicy,
        },
        result,
      );
    }

    return result;
  }

  async getPrompt(
    workspaceRoot: string,
    serverId: string,
    promptName: string,
    args: Record<string, string>,
    options: McpOperationOptions = {},
  ): Promise<GetPromptResult> {
    const server = await resolveOperationServer(
      workspaceRoot,
      serverId,
      options,
    );

    if (!server) {
      throw new Error(
        `MCP server \`${serverId}\` is not configured or not enabled.`,
      );
    }

    await recordNativeMcpUsage(
      workspaceRoot,
      server,
      "prompt",
      "invoked",
      promptName,
    );

    const cachePolicy = resolveOperationCachePolicy(options, server, "prompt");
    const cacheLookup = mcpRunCacheManager.get<GetPromptResult>({
      workspaceRoot,
      serverId: server.id,
      serverIdentity: createConnectionKey(workspaceRoot, server),
      operation: "prompt",
      target: promptName,
      args,
      ...(cachePolicy ? { policy: cachePolicy } : {}),
    });

    if (cacheLookup.hit && cacheLookup.entry) {
      await recordNativeMcpUsage(
        workspaceRoot,
        server,
        "prompt",
        "cache-hit",
        promptName,
      );
      return cacheLookup.entry.value;
    }

    const result = await runTrackedNativeMcpRemoteOperation(
      workspaceRoot,
      server,
      "prompt",
      promptName,
      () =>
        this.withConnection(
          workspaceRoot,
          server,
          ({ client }) =>
            client.getPrompt(
              {
                name: promptName,
                arguments: args,
              },
              createRequestOptions(server, options),
            ),
          { retryAfterConnectionFailure: true },
        ),
    );

    if (cachePolicy) {
      mcpRunCacheManager.set(
        {
          workspaceRoot,
          serverId: server.id,
          operation: "prompt",
          target: promptName,
          serverIdentity: createConnectionKey(workspaceRoot, server),
          args,
          policy: cachePolicy,
        },
        result,
      );
    }

    return result;
  }
}

export const mcpClientManager = new McpClientManager();
