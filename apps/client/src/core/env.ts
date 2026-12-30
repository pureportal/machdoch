import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  loadFleetManagedProfile,
  type FleetManagedProfile,
} from "./fleet-settings.js";
import {
  isManagedSettingEnforced,
  managedSecretPolicyKey,
} from "@machdoch/fleet-protocol/managed-settings";
import { normalizeOptionalString } from "../helpers/normalize-optional-string.helper.js";
import { withCooperativeFileLock } from "./_helpers/with-cooperative-file-lock.helper.js";
import { writeJsonAtomically } from "./_helpers/write-file-atomically.helper.js";
import { withoutObjectPath } from "./_helpers/without-object-path.helper.js";
import {
  MAX_GLOBAL_MEMORY_ENTRIES,
  forgetConversationMemoryEntry,
  normalizeConversationMemoryEntries,
  rememberConversationMemoryEntry,
  type ConversationMemoryMetadata,
} from "./memory.js";
import {
  DEFAULT_MAX_AUTOPILOT_EXECUTOR_ITERATIONS,
  DEFAULT_MAX_EXECUTOR_TURNS,
} from "./_helpers/agent-runtime-types.js";
import {
  AGENT_CLI_PROVIDER_ENV_KEY_BY_PROVIDER,
  AGENT_LIMIT_BOUNDS,
  DEFAULT_USER_AGENT_LIMITS_SETTINGS,
  DEFAULT_USER_INTERNAL_TASK_MODEL_SETTINGS,
  DEFAULT_USER_REVIEW_MODEL_SETTINGS,
  DEFAULT_USER_WORKSPACE_RUN_SETTINGS,
  PROVIDER_ENV_KEY_BY_PROVIDER,
  RUNTIME_ENV_KEYS,
  USER_API_PROVIDERS as SCHEMA_USER_API_PROVIDERS,
  USER_WEB_SEARCH_PROVIDERS,
  VALID_SPEECH_TO_TEXT_PROVIDERS,
  WEB_SEARCH_ENV_KEY_BY_PROVIDER,
  isConfiguredModelProvider,
  isReasoningMode,
  isUserApiProvider as isSchemaUserApiProvider,
  isRuntimeContractValue,
  isUserWebSearchProvider as isSchemaUserWebSearchProvider,
  isVoiceAiProvider,
  isWebSearchProvider as isSchemaWebSearchProvider,
  USER_REVIEW_MODEL_MODES,
  WORKSPACE_RUN_SETTING_BOUNDS,
} from "./runtime-contract.generated.js";
import type {
  ConfiguredModelProvider,
  SpeechToTextProvider,
  AgentCliProvider,
  UserAgentLimitsSettings as SharedUserAgentLimitsSettings,
  UserAgentCliPaths as SharedUserAgentCliPaths,
  UserConfigFile as SharedUserConfigFile,
  UserDesktopSettings,
  UserInternalTaskModelSettings as SharedUserInternalTaskModelSettings,
  UserApiProvider,
  UserReviewModelSettings as SharedUserReviewModelSettings,
  UserWorkspaceRunSettings as SharedUserWorkspaceRunSettings,
  UserReviewModelMode,
  VoiceAiProvider,
} from "./runtime-contract.generated.js";
import type { ConversationMemoryEntry } from "./types.js";
import type {
  ProviderAvailability,
  RuntimeAgentLimitOverrides,
  WebSearchProvider,
  WebSearchProviderAvailability,
} from "./runtime-contract.generated.js";

const USER_CONFIG_FILE_NAME = "user-config.json";
export type UserWebSearchProvider = Exclude<WebSearchProvider, "none">;
export type UserAgentCliPaths = SharedUserAgentCliPaths;
const USER_API_PROVIDERS = SCHEMA_USER_API_PROVIDERS;
const USER_API_PROVIDER_DESCRIPTION = USER_API_PROVIDERS.join(", ");

export type UserAgentLimitsSettings = SharedUserAgentLimitsSettings;
export type UserInternalTaskModelSettings = SharedUserInternalTaskModelSettings;
export type UserReviewModelSettings = SharedUserReviewModelSettings;
export type UserWorkspaceRunSettings = SharedUserWorkspaceRunSettings;
type UserConfigFile = SharedUserConfigFile;

/**
 * Returns whether a provider id is supported by the user API config file.
 */
const isUserApiProvider = (value: string): value is UserApiProvider => {
  return isSchemaUserApiProvider(value);
};

const isAgentCliProvider = (value: string): value is AgentCliProvider => {
  return Object.prototype.hasOwnProperty.call(
    AGENT_CLI_PROVIDER_ENV_KEY_BY_PROVIDER,
    value,
  );
};

const isExistingFile = (path: string): boolean => {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
};

const isWebSearchProvider = (value: string): value is WebSearchProvider => {
  return isSchemaWebSearchProvider(value);
};

const isUserWebSearchProvider = (
  value: string,
): value is UserWebSearchProvider => {
  return isSchemaUserWebSearchProvider(value);
};

const normalizePositiveIntegerSetting = (
  value: unknown,
  fallback: number,
): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }

  return Math.max(1, Math.trunc(value));
};

const normalizeUserAgentLimitsSettings = (
  settings: RuntimeAgentLimitOverrides | undefined,
): UserAgentLimitsSettings => {
  return {
    automaticRetries:
      settings?.automaticRetries ??
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.automaticRetries,
    retryAttempts: normalizeBoundedIntegerSetting(
      settings?.retryAttempts,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.retryAttempts,
      AGENT_LIMIT_BOUNDS.retryAttempts,
    ),
    stopQueueOnFailure:
      settings?.stopQueueOnFailure ??
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.stopQueueOnFailure,
    infinite: settings?.infinite === true,
    executorTurns: normalizePositiveIntegerSetting(
      settings?.executorTurns,
      DEFAULT_MAX_EXECUTOR_TURNS,
    ),
    autopilotExecutorIterations: normalizePositiveIntegerSetting(
      settings?.autopilotExecutorIterations,
      DEFAULT_MAX_AUTOPILOT_EXECUTOR_ITERATIONS,
    ),
    goalPasses: normalizeBoundedIntegerSetting(
      settings?.goalPasses,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalPasses,
      AGENT_LIMIT_BOUNDS.goalPasses,
    ),
    goalStalledPasses: normalizeBoundedIntegerSetting(
      settings?.goalStalledPasses,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalStalledPasses,
      AGENT_LIMIT_BOUNDS.goalStalledPasses,
    ),
    goalVerificationMinutes: normalizeBoundedIntegerSetting(
      settings?.goalVerificationMinutes,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalVerificationMinutes,
      AGENT_LIMIT_BOUNDS.goalVerificationMinutes,
    ),
    backgroundWaitMinutes: normalizeBoundedIntegerSetting(
      settings?.backgroundWaitMinutes,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.backgroundWaitMinutes,
      AGENT_LIMIT_BOUNDS.backgroundWaitMinutes,
    ),
    usageLimitWaitMinutes: normalizeBoundedIntegerSetting(
      settings?.usageLimitWaitMinutes,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.usageLimitWaitMinutes,
      AGENT_LIMIT_BOUNDS.usageLimitWaitMinutes,
    ),
    questionTimeoutMinutes: normalizeBoundedIntegerSetting(
      settings?.questionTimeoutMinutes,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.questionTimeoutMinutes,
      AGENT_LIMIT_BOUNDS.questionTimeoutMinutes,
    ),
  };
};

const normalizeBoundedIntegerSetting = (
  value: unknown,
  fallback: number,
  bounds: { min: number; max: number },
): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(bounds.max, Math.max(bounds.min, Math.round(value)));
};

const normalizeUserWorkspaceRunSettings = (
  settings: Partial<UserWorkspaceRunSettings> | undefined,
): UserWorkspaceRunSettings => {
  const healthCheckIntervalMs = normalizeBoundedIntegerSetting(
    settings?.healthCheckIntervalMs,
    DEFAULT_USER_WORKSPACE_RUN_SETTINGS.healthCheckIntervalMs,
    WORKSPACE_RUN_SETTING_BOUNDS.healthCheckIntervalMs,
  );
  const healthCheckTimeoutMs = Math.min(
    healthCheckIntervalMs,
    normalizeBoundedIntegerSetting(
      settings?.healthCheckTimeoutMs,
      DEFAULT_USER_WORKSPACE_RUN_SETTINGS.healthCheckTimeoutMs,
      WORKSPACE_RUN_SETTING_BOUNDS.healthCheckTimeoutMs,
    ),
  );

  return {
    startupDelayMs: normalizeBoundedIntegerSetting(
      settings?.startupDelayMs,
      DEFAULT_USER_WORKSPACE_RUN_SETTINGS.startupDelayMs,
      WORKSPACE_RUN_SETTING_BOUNDS.startupDelayMs,
    ),
    healthCheckIntervalMs,
    healthCheckTimeoutMs,
    healthCheckFailureThreshold: normalizeBoundedIntegerSetting(
      settings?.healthCheckFailureThreshold,
      DEFAULT_USER_WORKSPACE_RUN_SETTINGS.healthCheckFailureThreshold,
      WORKSPACE_RUN_SETTING_BOUNDS.healthCheckFailureThreshold,
    ),
    sequentialReadinessTimeoutMs: normalizeBoundedIntegerSetting(
      settings?.sequentialReadinessTimeoutMs,
      DEFAULT_USER_WORKSPACE_RUN_SETTINGS.sequentialReadinessTimeoutMs,
      WORKSPACE_RUN_SETTING_BOUNDS.sequentialReadinessTimeoutMs,
    ),
  };
};

const isUserReviewModelMode = (
  value: string | undefined,
): value is UserReviewModelMode => {
  return isRuntimeContractValue(USER_REVIEW_MODEL_MODES, value);
};

const normalizeUserReviewModelSettings = (
  settings: Partial<UserReviewModelSettings> | undefined,
): UserReviewModelSettings => {
  const mode = isUserReviewModelMode(settings?.mode)
    ? settings.mode
    : DEFAULT_USER_REVIEW_MODEL_SETTINGS.mode;
  const provider = normalizeOptionalString(settings?.provider);
  const model = normalizeOptionalString(settings?.model);

  if (
    mode !== "dedicated" ||
    !provider ||
    !isConfiguredModelProvider(provider) ||
    !model
  ) {
    return { mode: "base" };
  }

  return {
    mode: "dedicated",
    provider: provider as ConfiguredModelProvider,
    model,
    ...(isReasoningMode(settings?.reasoning)
      ? { reasoning: settings.reasoning }
      : {}),
  };
};

const normalizeUserInternalTaskModelSettings = (
  settings: Partial<UserInternalTaskModelSettings> | undefined,
): UserInternalTaskModelSettings => {
  const provider = normalizeOptionalString(settings?.provider);
  const model = normalizeOptionalString(settings?.model);
  const reasoning = isReasoningMode(settings?.reasoning)
    ? settings.reasoning
    : DEFAULT_USER_INTERNAL_TASK_MODEL_SETTINGS.reasoning;

  if (!provider || !isConfiguredModelProvider(provider) || !model) {
    return { reasoning };
  }

  return {
    provider,
    model,
    reasoning,
  };
};

/**
 * Returns the cross-platform directory used for user-scoped Machdoch config.
 */
const getUserConfigDirectory = (): string => {
  const overrideDirectory = normalizeOptionalString(
    process.env.MACHDOCH_USER_CONFIG_DIR,
  );

  if (overrideDirectory) {
    return overrideDirectory;
  }

  if (process.platform === "win32") {
    return join(
      process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"),
      "machdoch",
    );
  }

  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "machdoch");
  }

  return join(
    process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
    "machdoch",
  );
};

/**
 * Returns the absolute path of the user-scoped Machdoch config file.
 */
export const getUserConfigPath = (): string => {
  return join(getUserConfigDirectory(), USER_CONFIG_FILE_NAME);
};

/**
 * Loads runtime-only environment overrides from the current process.
 */
export const loadProcessEnv = (): Record<string, string> => {
  const env: Record<string, string> = {};

  for (const key of RUNTIME_ENV_KEYS) {
    const value = normalizeOptionalString(process.env[key]);

    if (value) {
      env[key] = value;
    }
  }

  return env;
};

/**
 * Loads the effective runtime environment by combining user-scoped provider
 * settings with current-process overrides.
 */
export const loadRuntimeEnvironment = async (): Promise<
  Record<string, string>
> => {
  const env: Record<string, string> = {};
  const userApiKeys = await loadUserApiKeys();
  const userAgentCliPaths = await loadUserAgentCliPaths();
  const userWebSearchApiKeys = await loadUserWebSearchApiKeys();

  for (const [provider, key] of Object.entries(userApiKeys)) {
    if (
      isUserApiProvider(provider) &&
      typeof key === "string" &&
      key.trim().length > 0
    ) {
      env[PROVIDER_ENV_KEY_BY_PROVIDER[provider]] = key.trim();
    }
  }

  for (const [provider, binaryPath] of Object.entries(userAgentCliPaths)) {
    if (
      isAgentCliProvider(provider) &&
      typeof binaryPath === "string" &&
      binaryPath.trim().length > 0
    ) {
      env[AGENT_CLI_PROVIDER_ENV_KEY_BY_PROVIDER[provider]] = binaryPath.trim();
    }
  }

  for (const [provider, key] of Object.entries(userWebSearchApiKeys)) {
    if (
      isUserWebSearchProvider(provider) &&
      typeof key === "string" &&
      key.trim().length > 0
    ) {
      env[WEB_SEARCH_ENV_KEY_BY_PROVIDER[provider]] = key.trim();
    }
  }

  for (const key of [
    ...Object.keys(env),
    ...RUNTIME_ENV_KEYS,
    ...Object.values(PROVIDER_ENV_KEY_BY_PROVIDER),
    ...Object.values(WEB_SEARCH_ENV_KEY_BY_PROVIDER),
  ]) {
    const value = normalizeOptionalString(process.env[key]);

    if (value) {
      env[key] = value;
    }
  }

  return env;
};

/**
 * Reads the user-scoped Machdoch config file when present.
 */
export const loadUserConfigFile = async (): Promise<{
  config: UserConfigFile;
  path: string;
}> => {
  const configPath = getUserConfigPath();

  if (!existsSync(configPath)) {
    return {
      config: {},
      path: configPath,
    };
  }

  const raw = await readFile(configPath, "utf8");

  return {
    config: JSON.parse(raw) as UserConfigFile,
    path: configPath,
  };
};

const updateUserConfigFile = async (
  update: (config: UserConfigFile) => UserConfigFile,
): Promise<string> => {
  const path = getUserConfigPath();

  await withCooperativeFileLock(path, async () => {
    const { config } = await loadUserConfigFile();
    await writeJsonAtomically(path, update(config));
  });

  return path;
};

export const clearUserConfigValue = async (
  path: readonly string[],
): Promise<string> => {
  return updateUserConfigFile((config) => withoutObjectPath(config, path));
};

/**
 * Layers managed secrets around the user's own keys: managed defaults only
 * fill gaps, enforced managed keys always win. Nothing is written locally.
 */
const overlayManagedSecrets = (
  userKeys: Record<string, string | undefined> | undefined,
  managed: FleetManagedProfile | null,
): Record<string, string> => {
  const defaults: Record<string, string> = {};
  const enforced: Record<string, string> = {};
  for (const [id, value] of Object.entries(managed?.secrets ?? {})) {
    (isManagedSettingEnforced(managed!.document, managedSecretPolicyKey(id))
      ? enforced
      : defaults)[id] = value;
  }
  const own = Object.fromEntries(
    Object.entries(userKeys ?? {}).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === "string" && hasConfiguredValue(entry[1]),
    ),
  );
  return { ...defaults, ...own, ...enforced };
};

/**
 * Loads the configured provider API keys from the user-scoped config file.
 */
export const loadUserApiKeys = async (): Promise<
  Partial<Record<UserApiProvider, string>>
> => {
  const { config } = await loadUserConfigFile();
  const managed = await loadFleetManagedProfile();
  const apiKeys = overlayManagedSecrets(config.apiKeys, managed);

  return Object.fromEntries(
    Object.entries(apiKeys)
      .filter(
        (entry): entry is [UserApiProvider, string] =>
          isUserApiProvider(entry[0]) &&
          typeof entry[1] === "string" &&
          hasConfiguredValue(entry[1]),
      )
      .map(([provider, value]) => [provider, value.trim()]),
  );
};

export const loadUserAgentCliPaths = async (): Promise<UserAgentCliPaths> => {
  const { config } = await loadUserConfigFile();
  const paths = config.agentCliPaths ?? {};

  return Object.fromEntries(
    Object.entries(paths)
      .filter(
        (entry): entry is [AgentCliProvider, string] =>
          isAgentCliProvider(entry[0]) &&
          typeof entry[1] === "string" &&
          entry[1].trim().length > 0,
      )
      .map(([provider, value]) => [provider, value.trim()]),
  );
};

/**
 * Loads the configured web-search API keys from the user-scoped config file.
 */
export const loadUserWebSearchApiKeys = async (): Promise<
  Partial<Record<UserWebSearchProvider, string>>
> => {
  const { config } = await loadUserConfigFile();
  const managed = await loadFleetManagedProfile();
  const apiKeys = overlayManagedSecrets(config.webSearch?.apiKeys, managed);

  return Object.fromEntries(
    Object.entries(apiKeys)
      .filter(
        (entry): entry is [UserWebSearchProvider, string] =>
          isUserWebSearchProvider(entry[0]) &&
          typeof entry[1] === "string" &&
          hasConfiguredValue(entry[1]),
      )
      .map(([provider, value]) => [provider, value.trim()]),
  );
};

/**
 * Saves a provider API key into the user-scoped config file.
 */
export const saveUserApiKey = async (
  provider: UserApiProvider,
  apiKey: string,
): Promise<string> => {
  const normalizedProvider = normalizeOptionalString(provider);
  const normalizedApiKey = normalizeOptionalString(apiKey);

  if (!normalizedProvider || !isUserApiProvider(normalizedProvider)) {
    throw new Error(
      `Expected --provider to be one of ${USER_API_PROVIDER_DESCRIPTION}.`,
    );
  }

  if (!normalizedApiKey) {
    throw new Error("Expected a non-empty API key.");
  }

  return updateUserConfigFile((config) => ({
    ...config,
    apiKeys: {
      ...(config.apiKeys ?? {}),
      [normalizedProvider]: normalizedApiKey,
    },
  }));
};

export const saveUserAgentCliPath = async (
  provider: AgentCliProvider,
  binaryPath: string,
): Promise<string> => {
  const normalizedProvider = normalizeOptionalString(provider);
  const normalizedBinaryPath = normalizeOptionalString(binaryPath);

  if (!normalizedProvider || !isAgentCliProvider(normalizedProvider)) {
    throw new Error(
      "Expected provider to be one of codex-cli, claude-cli, or copilot-cli.",
    );
  }

  if (!normalizedBinaryPath) {
    throw new Error("Expected a non-empty CLI binary path.");
  }

  if (!isExistingFile(normalizedBinaryPath)) {
    throw new Error(
      `Expected ${normalizedBinaryPath} to point to an existing CLI binary file.`,
    );
  }

  return updateUserConfigFile((config) => ({
    ...config,
    agentCliPaths: {
      ...(config.agentCliPaths ?? {}),
      [normalizedProvider]: normalizedBinaryPath,
    },
  }));
};

/**
 * Saves a web-search provider API key into the user-scoped config file.
 */
export const saveUserWebSearchApiKey = async (
  provider: UserWebSearchProvider,
  apiKey: string,
): Promise<string> => {
  const normalizedProvider = normalizeOptionalString(provider);
  const normalizedApiKey = normalizeOptionalString(apiKey);

  if (!normalizedProvider || !isUserWebSearchProvider(normalizedProvider)) {
    throw new Error(
      "Expected provider to be one of perplexity, tavily, or serper.",
    );
  }

  if (!normalizedApiKey) {
    throw new Error("Expected a non-empty API key.");
  }

  return updateUserConfigFile((config) => ({
    ...config,
    webSearch: {
      ...(config.webSearch ?? {}),
      apiKeys: {
        ...(config.webSearch?.apiKeys ?? {}),
        [normalizedProvider]: normalizedApiKey,
      },
    },
  }));
};

/**
 * Persists the active web-search provider into the user-scoped config file.
 */
export const saveUserWebSearchActiveProvider = async (
  provider: WebSearchProvider,
): Promise<string> => {
  if (!isWebSearchProvider(provider)) {
    throw new Error(
      "Expected the active web search provider to be one of none, perplexity, tavily, or serper.",
    );
  }

  return updateUserConfigFile((config) => ({
    ...config,
    webSearch: {
      ...(config.webSearch ?? {}),
      activeProvider: provider,
    },
  }));
};

export const saveUserVoiceActiveProvider = async (
  provider: VoiceAiProvider,
): Promise<string> => {
  if (!isVoiceAiProvider(provider)) {
    throw new Error(
      "Expected voice.provider to be one of none, openai, or google.",
    );
  }

  return updateUserConfigFile((config) => ({
    ...config,
    voice: {
      ...(config.voice ?? {}),
      activeProvider: provider,
    },
  }));
};

export const saveUserSpeechToTextActiveProvider = async (
  provider: SpeechToTextProvider,
): Promise<string> => {
  if (!VALID_SPEECH_TO_TEXT_PROVIDERS.includes(provider)) {
    throw new Error(
      "Choose a speech input provider.",
    );
  }

  return updateUserConfigFile((config) => ({
    ...config,
    speechToText: {
      ...(config.speechToText ?? {}),
      activeProvider: provider,
    },
  }));
};

export const saveUserSpeechToTextInputDevice = async (
  inputDeviceId: string | null,
): Promise<string> => {
  const normalizedInputDeviceId =
    normalizeOptionalString(inputDeviceId) ?? null;

  return updateUserConfigFile((config) => {
    const speechToText = {
      ...(config.speechToText ?? {}),
    };

    if (normalizedInputDeviceId) {
      speechToText.inputDeviceId = normalizedInputDeviceId;
    } else {
      delete speechToText.inputDeviceId;
    }

    return {
      ...config,
      speechToText,
    };
  });
};

export const saveUserAnswerLanguage = async (
  language: string,
): Promise<string> => {
  return updateUserConfigFile((config) => ({
    ...config,
    answerLanguage: language.trim(),
  }));
};

export const saveUserDesktopSettingsPatch = async (
  settings: Partial<UserDesktopSettings>,
): Promise<string> => {
  return updateUserConfigFile((config) => ({
    ...config,
    desktop: {
      ...(config.desktop ?? {}),
      ...settings,
    },
  }));
};

/**
 * Returns provider availability derived from the user-scoped config file.
 */
export const getUserProviderAvailability = async (): Promise<
  ProviderAvailability[]
> => {
  const apiKeys = await loadUserApiKeys();
  const availability: ProviderAvailability[] = [];

  for (const provider of USER_API_PROVIDERS) {
    if (!isConfiguredModelProvider(provider)) {
      continue;
    }

    availability.push({
      provider,
      configured: hasConfiguredValue(apiKeys[provider]),
    });
  }

  return availability;
};

/**
 * Returns web-search provider availability derived from the user-scoped config file.
 */
export const getUserWebSearchProviderAvailability = async (): Promise<
  WebSearchProviderAvailability[]
> => {
  const apiKeys = await loadUserWebSearchApiKeys();

  return USER_WEB_SEARCH_PROVIDERS.map((provider) => ({
    provider,
    configured: hasConfiguredValue(apiKeys[provider]),
  }));
};

/**
 * Loads the saved user-scoped web-search settings.
 */
export const loadUserWebSearchSettings = async (): Promise<{
  activeProvider: WebSearchProvider;
  apiKeys: Partial<Record<UserWebSearchProvider, string>>;
  providerAvailability: WebSearchProviderAvailability[];
}> => {
  const { config } = await loadUserConfigFile();
  const managed = await loadFleetManagedProfile();
  const managedProvider = managed?.document.defaults.webSearchProvider;
  const selectedProvider =
    managed && isManagedSettingEnforced(managed.document, "webSearchProvider")
      ? (managedProvider ?? config.webSearch?.activeProvider ?? "none")
      : (config.webSearch?.activeProvider ?? managedProvider ?? "none");
  const activeProvider = isWebSearchProvider(selectedProvider)
    ? selectedProvider
    : "none";
  const apiKeys = await loadUserWebSearchApiKeys();

  return {
    activeProvider,
    apiKeys,
    providerAvailability: await getUserWebSearchProviderAvailability(),
  };
};

/**
 * Splits the agent limits machdoch.cloud sets into defaults, which only fill
 * gaps, and enforced values, which win over every local source.
 */
export const managedAgentLimits = (
  managed: FleetManagedProfile | null,
): {
  defaults: RuntimeAgentLimitOverrides;
  enforced: RuntimeAgentLimitOverrides;
} => {
  const defaults: RuntimeAgentLimitOverrides = {};
  const enforced: RuntimeAgentLimitOverrides = {};
  for (const [key, value] of Object.entries(
    managed?.document.agentLimits ?? {},
  )) {
    if (value === null) continue;
    Object.assign(
      isManagedSettingEnforced(managed!.document, key) ? enforced : defaults,
      { [key]: value },
    );
  }
  // An enforced cap would be meaningless if the user's infinite mode skipped it.
  if (
    enforced.infinite === undefined &&
    (enforced.executorTurns !== undefined ||
      enforced.autopilotExecutorIterations !== undefined)
  )
    enforced.infinite = false;
  return { defaults, enforced };
};

/**
 * Loads saved user-scoped agent loop limit settings.
 */
export const loadUserAgentLimitsSettings =
  async (): Promise<UserAgentLimitsSettings> => {
    const { config } = await loadUserConfigFile();
    const { defaults, enforced } = managedAgentLimits(
      await loadFleetManagedProfile(),
    );
    return normalizeUserAgentLimitsSettings({
      ...defaults,
      ...config.agentLimits,
      ...enforced,
    });
  };

/**
 * Persists user-scoped agent loop limit settings.
 */
export const saveUserAgentLimitsSettings = async (
  settings: UserAgentLimitsSettings,
): Promise<string> => {
  const normalizedSettings = normalizeUserAgentLimitsSettings(settings);

  return updateUserConfigFile((config) => ({
    ...config,
    agentLimits: normalizedSettings,
  }));
};

export const loadUserWorkspaceRunSettings =
  async (): Promise<UserWorkspaceRunSettings> => {
    const { config } = await loadUserConfigFile();

    return normalizeUserWorkspaceRunSettings(config.workspaceRun);
  };

export const saveUserWorkspaceRunSettings = async (
  settings: UserWorkspaceRunSettings,
): Promise<string> => {
  const normalizedSettings = normalizeUserWorkspaceRunSettings(settings);

  return updateUserConfigFile((config) => ({
    ...config,
    workspaceRun: normalizedSettings,
  }));
};

/**
 * Loads the saved model selection for validator passes.
 */
export const loadUserReviewModelSettings =
  async (): Promise<UserReviewModelSettings> => {
    const { config } = await loadUserConfigFile();

    return normalizeUserReviewModelSettings(config.reviewModel);
  };

/**
 * Persists the model selection for validator passes.
 */
export const saveUserReviewModelSettings = async (
  settings: UserReviewModelSettings,
): Promise<string> => {
  const normalizedSettings = normalizeUserReviewModelSettings(settings);

  return updateUserConfigFile((config) => ({
    ...config,
    reviewModel: normalizedSettings,
  }));
};

export const loadUserInternalTaskModelSettings =
  async (): Promise<UserInternalTaskModelSettings> => {
    const { config } = await loadUserConfigFile();

    return normalizeUserInternalTaskModelSettings(config.internalTaskModel);
  };

export const saveUserInternalTaskModelSettings = async (
  settings: UserInternalTaskModelSettings,
): Promise<string> => {
  const normalizedSettings = normalizeUserInternalTaskModelSettings(settings);

  return updateUserConfigFile((config) => ({
    ...config,
    internalTaskModel: normalizedSettings,
  }));
};

/**
 * Loads the saved cross-session global memory settings.
 */
export const loadUserMemorySettings = async (): Promise<{
  globalEnabled: boolean;
  workspaceDefaultEnabled: boolean;
  entries: ConversationMemoryEntry[];
}> => {
  const { config } = await loadUserConfigFile();

  return {
    globalEnabled: config.memory?.globalEnabled === true,
    workspaceDefaultEnabled: config.memory?.workspaceDefaultEnabled !== false,
    entries: normalizeConversationMemoryEntries(
      config.memory?.entries,
      "global",
    ),
  };
};

/**
 * Persists whether cross-session global memory is enabled.
 */
export const saveUserGlobalMemoryEnabled = async (
  enabled: boolean,
): Promise<string> => {
  return updateUserConfigFile((config) => ({
    ...config,
    memory: {
      ...(config.memory ?? {}),
      globalEnabled: enabled,
      entries: normalizeConversationMemoryEntries(
        config.memory?.entries,
        "global",
      ),
    },
  }));
};

export const saveUserWorkspaceMemoryDefaultEnabled = async (
  enabled: boolean,
): Promise<string> => {
  return updateUserConfigFile((config) => ({
    ...config,
    memory: {
      ...(config.memory ?? {}),
      workspaceDefaultEnabled: enabled,
      entries: normalizeConversationMemoryEntries(
        config.memory?.entries,
        "global",
      ),
    },
  }));
};

/**
 * Appends or refreshes a durable cross-session memory entry.
 */
export const rememberUserGlobalMemory = async (
  content: string,
  metadata: ConversationMemoryMetadata = {},
): Promise<ConversationMemoryEntry> => {
  let rememberedEntry: ConversationMemoryEntry | undefined;

  await updateUserConfigFile((config) => {
    const normalizedEntries = normalizeConversationMemoryEntries(
      config.memory?.entries,
      "global",
    );
    const remembered = rememberConversationMemoryEntry(
      normalizedEntries,
      "global",
      content,
      MAX_GLOBAL_MEMORY_ENTRIES,
      Date.now(),
      metadata,
    );
    rememberedEntry = remembered.entry;

    return {
      ...config,
      memory: {
        ...(config.memory ?? {}),
        globalEnabled: config.memory?.globalEnabled === true,
        entries: remembered.entries,
      },
    };
  });

  if (!rememberedEntry) {
    throw new Error("The memory entry could not be persisted.");
  }

  return rememberedEntry;
};

export const forgetUserGlobalMemory = async (id: string): Promise<boolean> => {
  let removed = false;

  await updateUserConfigFile((config) => {
    const normalizedEntries = normalizeConversationMemoryEntries(
      config.memory?.entries,
      "global",
    );
    const entries = forgetConversationMemoryEntry(normalizedEntries, id);
    removed = entries.length !== normalizedEntries.length;

    return {
      ...config,
      memory: {
        ...(config.memory ?? {}),
        globalEnabled: config.memory?.globalEnabled === true,
        entries,
      },
    };
  });

  return removed;
};

/**
 * Returns whether a configuration value was explicitly provided.
 */
export const hasConfiguredValue = (value: string | undefined): boolean => {
  if (!value) {
    return false;
  }

  return value.trim().length > 0;
};
