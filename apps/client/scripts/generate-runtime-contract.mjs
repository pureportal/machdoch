import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const schemaPath = resolve(repoRoot, "src/shared/runtime-config.schema.json");
const tsOutputPath = resolve(
  repoRoot,
  "src/core/runtime-contract.generated.ts",
);
const rustOutputPath = resolve(
  repoRoot,
  "src-tauri/src/runtime_contract_generated.rs",
);

const schema = JSON.parse(await readFile(schemaPath, "utf8"));
const defs = schema.$defs ?? {};
const metadata = schema["x-machdoch"] ?? {};

const getEnum = (name) => {
  const values = defs[name]?.enum;

  if (
    !Array.isArray(values) ||
    values.some((value) => typeof value !== "string")
  ) {
    throw new Error(`Expected $defs.${name}.enum to be a string enum.`);
  }

  return values;
};

const getObjectProperties = (name) => {
  const properties = defs[name]?.properties;

  if (
    !properties ||
    typeof properties !== "object" ||
    Array.isArray(properties)
  ) {
    throw new Error(`Expected $defs.${name}.properties to be an object.`);
  }

  return properties;
};

const getDefaultObject = (name) => {
  const defaults = {};

  for (const [key, property] of Object.entries(getObjectProperties(name))) {
    if (Object.prototype.hasOwnProperty.call(property, "default")) {
      defaults[key] = property.default;
    }
  }

  return defaults;
};

const getBoundsObject = (name) => {
  const bounds = {};

  for (const [key, property] of Object.entries(getObjectProperties(name))) {
    if (
      Object.prototype.hasOwnProperty.call(property, "minimum") ||
      Object.prototype.hasOwnProperty.call(property, "maximum")
    ) {
      bounds[key] = {
        ...(Object.prototype.hasOwnProperty.call(property, "minimum")
          ? { min: property.minimum }
          : {}),
        ...(Object.prototype.hasOwnProperty.call(property, "maximum")
          ? { max: property.maximum }
          : {}),
      };
    }
  }

  return bounds;
};

const pascalToScreamingSnake = (value) =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[-\s]+/g, "_")
    .toUpperCase();

const json = (value) => JSON.stringify(value, null, 2);

const tsReadonlyArray = (values) =>
  `[${values.map((value) => json(value)).join(", ")}]`;

const rustStringArray = (values) =>
  `[${values.map((value) => JSON.stringify(value)).join(", ")}]`;

const rustPairs = (record) =>
  `[${Object.entries(record)
    .map(([key, value]) => `(${JSON.stringify(key)}, ${JSON.stringify(value)})`)
    .join(", ")}]`;

const rustConstName = (prefix, propertyName) =>
  `${prefix}_${pascalToScreamingSnake(propertyName)}`;

const runtimeModes = getEnum("RunMode");
const reasoningModes = getEnum("ReasoningMode");
const reasoningExecutionModes = getEnum("ReasoningExecutionMode");
const contextWindowModes = getEnum("ContextWindow");
const releaseStages = getEnum("ReleaseStage");
const validTools = getEnum("ToolName");
const configuredModelProviders = getEnum("ConfiguredModelProvider");
const modelProviders = getEnum("ModelProvider");
const userApiProviders = getEnum("UserApiProvider");
const agentCliProviders = getEnum("AgentCliProvider");
const webSearchProviders = getEnum("WebSearchProvider");
const userWebSearchProviders = getEnum("UserWebSearchProvider");
const audioProviders = getEnum("AudioProvider");
const voiceProviders = getEnum("VoiceAiProvider");
const speechToTextProviders = getEnum("SpeechToTextProvider");
const runtimeMemoryScopes = getEnum("RuntimeMemoryScope");
const runtimeMemoryKinds = getEnum("RuntimeMemoryKind");
const userReviewModelModes = getEnum("UserReviewModelMode");
const defaultModelByProvider = metadata.defaultModelByProvider;
const defaultModelProvider = metadata.defaultModelProvider;
const runtimeEnvKeys = metadata.runtimeEnvKeys;
const providerEnvKeys = metadata.providerEnvKeys;
const agentCliProviderEnvKeys = metadata.agentCliProviderEnvKeys;
const webSearchEnvKeys = metadata.webSearchEnvKeys;
const defaultAgentLimits = getDefaultObject("UserAgentLimitsSettings");
const agentLimitBounds = getBoundsObject("UserAgentLimitsSettings");
const defaultWorkspaceRunSettings = getDefaultObject(
  "UserWorkspaceRunSettings",
);
const workspaceRunSettingBounds = getBoundsObject("UserWorkspaceRunSettings");
const defaultReviewModelSettings = getDefaultObject("UserReviewModelSettings");
const defaultInternalTaskModelSettings = getDefaultObject(
  "UserInternalTaskModelSettings",
);
const defaultDesktopSettings = getDefaultObject("UserDesktopSettings");
const defaultAnswerLanguage =
  defs.UserConfigFile.properties.answerLanguage.default;
const desktopSettingBounds = getBoundsObject("UserDesktopSettings");
const schemaVersion = metadata.schemaVersion;

for (const [name, value] of Object.entries({
  defaultModelByProvider,
  defaultModelProvider,
  runtimeEnvKeys,
  providerEnvKeys,
  agentCliProviderEnvKeys,
  webSearchEnvKeys,
  schemaVersion,
})) {
  if (value === undefined) {
    throw new Error(`Expected x-machdoch.${name} to be present.`);
  }
}

const tsOutput = `// This file is generated by scripts/generate-runtime-contract.mjs.
// Source of truth: src/shared/runtime-config.schema.json

export const RUNTIME_CONFIG_SCHEMA_ID = ${json(schema.$id)};
export const RUNTIME_CONFIG_SCHEMA_VERSION = ${schemaVersion} as const;

export const RUN_MODES = ${tsReadonlyArray(runtimeModes)} as const;
export type RunMode = (typeof RUN_MODES)[number];

export const REASONING_MODES = ${tsReadonlyArray(reasoningModes)} as const;
export type ReasoningMode = (typeof REASONING_MODES)[number];

export const REASONING_EXECUTION_MODES = ${tsReadonlyArray(reasoningExecutionModes)} as const;
export type ReasoningExecutionMode = (typeof REASONING_EXECUTION_MODES)[number];

export const CONTEXT_WINDOW_MODES = ${tsReadonlyArray(contextWindowModes)} as const;
export type ContextWindow = (typeof CONTEXT_WINDOW_MODES)[number];

export const RELEASE_STAGES = ${tsReadonlyArray(releaseStages)} as const;
export type ReleaseStage = (typeof RELEASE_STAGES)[number];

export const VALID_TOOLS = ${tsReadonlyArray(validTools)} as const;
export type ToolName = (typeof VALID_TOOLS)[number];

export const VALID_MODEL_PROVIDERS = ${tsReadonlyArray(configuredModelProviders)} as const;
export type ConfiguredModelProvider = (typeof VALID_MODEL_PROVIDERS)[number];

export const MODEL_PROVIDERS = ${tsReadonlyArray(modelProviders)} as const;
export type ModelProvider = (typeof MODEL_PROVIDERS)[number];

export const USER_API_PROVIDERS = ${tsReadonlyArray(userApiProviders)} as const;
export type UserApiProvider = (typeof USER_API_PROVIDERS)[number];

export const AGENT_CLI_PROVIDERS = ${tsReadonlyArray(agentCliProviders)} as const;
export type AgentCliProvider = (typeof AGENT_CLI_PROVIDERS)[number];

export const VALID_WEB_SEARCH_PROVIDERS = ${tsReadonlyArray(webSearchProviders)} as const;
export type WebSearchProvider = (typeof VALID_WEB_SEARCH_PROVIDERS)[number];

export const USER_WEB_SEARCH_PROVIDERS = ${tsReadonlyArray(userWebSearchProviders)} as const;
export type UserWebSearchProvider = (typeof USER_WEB_SEARCH_PROVIDERS)[number];

export const USER_AUDIO_AI_PROVIDERS = ${tsReadonlyArray(audioProviders)} as const;
export type AudioProvider = (typeof USER_AUDIO_AI_PROVIDERS)[number];

export const VALID_AUDIO_AI_PROVIDERS = ${tsReadonlyArray(voiceProviders)} as const;
export type VoiceAiProvider = (typeof VALID_AUDIO_AI_PROVIDERS)[number];
export const VALID_SPEECH_TO_TEXT_PROVIDERS = ${tsReadonlyArray(speechToTextProviders)} as const;
export type SpeechToTextProvider = (typeof VALID_SPEECH_TO_TEXT_PROVIDERS)[number];

export const RUNTIME_MEMORY_SCOPES = ${tsReadonlyArray(runtimeMemoryScopes)} as const;
export type RuntimeMemoryScope = (typeof RUNTIME_MEMORY_SCOPES)[number];

export const RUNTIME_MEMORY_KINDS = ${tsReadonlyArray(runtimeMemoryKinds)} as const;
export type RuntimeMemoryKind = (typeof RUNTIME_MEMORY_KINDS)[number];

export const USER_REVIEW_MODEL_MODES = ${tsReadonlyArray(userReviewModelModes)} as const;
export type UserReviewModelMode = (typeof USER_REVIEW_MODEL_MODES)[number];

export const DEFAULT_MODEL_PROVIDER = ${json(defaultModelProvider)} as const satisfies ConfiguredModelProvider;
export const DEFAULT_MODEL_BY_PROVIDER = ${json(defaultModelByProvider)} as const satisfies Record<ConfiguredModelProvider, string>;

export const RUNTIME_ENV_KEYS = ${tsReadonlyArray(runtimeEnvKeys)} as const;
export const PROVIDER_ENV_KEY_BY_PROVIDER = ${json(providerEnvKeys)} as const satisfies Record<UserApiProvider, string>;
export const AGENT_CLI_PROVIDER_ENV_KEY_BY_PROVIDER = ${json(agentCliProviderEnvKeys)} as const satisfies Record<AgentCliProvider, string>;
export const WEB_SEARCH_ENV_KEY_BY_PROVIDER = ${json(webSearchEnvKeys)} as const satisfies Record<UserWebSearchProvider, string>;

export const DEFAULT_USER_AGENT_LIMITS_SETTINGS = ${json(defaultAgentLimits)} as const satisfies UserAgentLimitsSettings;
export const AGENT_LIMIT_BOUNDS = ${json(agentLimitBounds)} as const;
export const DEFAULT_USER_WORKSPACE_RUN_SETTINGS = ${json(defaultWorkspaceRunSettings)} as const satisfies UserWorkspaceRunSettings;
export const WORKSPACE_RUN_SETTING_BOUNDS = ${json(workspaceRunSettingBounds)} as const;
export const DEFAULT_USER_REVIEW_MODEL_SETTINGS = ${json(defaultReviewModelSettings)} as const satisfies UserReviewModelSettings;
export const DEFAULT_USER_INTERNAL_TASK_MODEL_SETTINGS = ${json(defaultInternalTaskModelSettings)} as const satisfies UserInternalTaskModelSettings;
export const DEFAULT_USER_DESKTOP_SETTINGS = ${json(defaultDesktopSettings)} as const satisfies UserDesktopSettings;
export const DEFAULT_ANSWER_LANGUAGE = ${json(defaultAnswerLanguage)};
export const DESKTOP_SETTING_BOUNDS = ${json(desktopSettingBounds)} as const;

export const isRuntimeContractValue = <T extends readonly string[]>(
  values: T,
  value: string | undefined,
): value is T[number] =>
  value !== undefined && values.some((entry) => entry === value);

export const isRunMode = (value: string | undefined): value is RunMode =>
  isRuntimeContractValue(RUN_MODES, value);

export const isReasoningMode = (
  value: string | undefined,
): value is ReasoningMode =>
  isRuntimeContractValue(REASONING_MODES, value);

export const isReasoningExecutionMode = (
  value: string | undefined,
): value is ReasoningExecutionMode =>
  isRuntimeContractValue(REASONING_EXECUTION_MODES, value);

export const isContextWindow = (value: unknown): value is ContextWindow =>
  typeof value === "string" && isRuntimeContractValue(CONTEXT_WINDOW_MODES, value);

export const isReleaseStage = (value: unknown): value is ReleaseStage =>
  typeof value === "string" && isRuntimeContractValue(RELEASE_STAGES, value);

export const isConfiguredModelProvider = (
  value: string | undefined,
): value is ConfiguredModelProvider =>
  isRuntimeContractValue(VALID_MODEL_PROVIDERS, value);

export const isModelProvider = (value: string | undefined): value is ModelProvider =>
  isRuntimeContractValue(MODEL_PROVIDERS, value);

export const isUserApiProvider = (value: string | undefined): value is UserApiProvider =>
  isRuntimeContractValue(USER_API_PROVIDERS, value);

export const isAgentCliProvider = (value: string | undefined): value is AgentCliProvider =>
  isRuntimeContractValue(AGENT_CLI_PROVIDERS, value);

export const isWebSearchProvider = (
  value: string | undefined,
): value is WebSearchProvider =>
  isRuntimeContractValue(VALID_WEB_SEARCH_PROVIDERS, value);

export const isUserWebSearchProvider = (
  value: string | undefined,
): value is UserWebSearchProvider =>
  isRuntimeContractValue(USER_WEB_SEARCH_PROVIDERS, value);

export const isAudioProvider = (value: string | undefined): value is AudioProvider =>
  isRuntimeContractValue(USER_AUDIO_AI_PROVIDERS, value);

export const isVoiceAiProvider = (
  value: string | undefined,
): value is VoiceAiProvider =>
  isRuntimeContractValue(VALID_AUDIO_AI_PROVIDERS, value);

export interface WorkspaceCompatibilityConfig {
  discoverGithubCustomizations?: boolean;
}

export interface RuntimeAgentLimitOverrides {
  automaticRetries?: boolean;
  retryAttempts?: number;
  stopQueueOnFailure?: boolean;
  infinite?: boolean;
  executorTurns?: number;
  autopilotExecutorIterations?: number;
  goalPasses?: number;
  goalStalledPasses?: number;
  goalVerificationMinutes?: number;
  backgroundWaitMinutes?: number;
  usageLimitWaitMinutes?: number;
  questionTimeoutMinutes?: number;
}

export interface RuntimeAgentLimits {
  executorTurns: number | null;
  autopilotExecutorIterations: number | null;
  goalPasses?: number | null;
  goalStalledPasses?: number;
  goalVerificationMinutes?: number;
  backgroundWaitMinutes?: number;
  usageLimitWaitMinutes?: number;
  questionTimeoutMinutes?: number;
}

export interface WorkspaceConfigFile {
  defaultMode?: RunMode;
  provider?: ConfiguredModelProvider;
  model?: string;
  reasoning?: ReasoningMode;
  reasoningMode?: ReasoningExecutionMode;
  contextWindow?: ContextWindow;
  offline?: boolean;
  agentLimits?: RuntimeAgentLimitOverrides;
  compatibility?: WorkspaceCompatibilityConfig;
  workspaceMemoryEnabled?: boolean | null;
  reasoningBankEnabled?: boolean;
  autoGitignore?: boolean;
  gitFileSystemMonitor?: boolean;
  adaptiveControllerEnabled?: boolean | null;
  releaseStage?: ReleaseStage;
}

export interface ProviderAvailability {
  provider: ConfiguredModelProvider;
  configured: boolean;
}

export interface WebSearchProviderAvailability {
  provider: UserWebSearchProvider;
  configured: boolean;
}

export interface AudioProviderAvailability {
  provider: AudioProvider;
  configured: boolean;
}

export interface SpeechToTextProviderAvailability {
  provider: SpeechToTextProvider;
  configured: boolean;
}

export interface RuntimeWebSearchConfig {
  activeProvider: WebSearchProvider;
  providerAvailability: WebSearchProviderAvailability[];
}

export interface RuntimeReviewModelConfig {
  mode: UserReviewModelMode;
  provider?: ConfiguredModelProvider;
  model?: string;
  reasoning?: ReasoningMode;
}

export interface RuntimeInternalTaskModelConfig {
  provider: ModelProvider;
  model: string;
  reasoning: ReasoningMode;
}

export interface UserWebSearchSettings {
  activeProvider: WebSearchProvider;
  apiKeys: UserWebSearchApiKeys;
  providerAvailability: WebSearchProviderAvailability[];
}

export interface UserVoiceSettings {
  activeProvider: VoiceAiProvider;
  providerAvailability: AudioProviderAvailability[];
}

export interface UserSpeechToTextSettings {
  activeProvider: SpeechToTextProvider;
  inputDeviceId: string | null;
  keyTerms: string[];
  speechContext: string;
  autoTranslateToEnglish: boolean;
  autoFormat: boolean;
  providerAvailability: SpeechToTextProviderAvailability[];
}

export interface RuntimeConfig {
  answerLanguage?: string;
  workspaceRoot: string;
  workspaceConfigPath?: string;
  userConfigPath?: string;
  mode: RunMode;
  provider: ModelProvider;
  model: string;
  reasoning: ReasoningMode;
  reasoningMode?: ReasoningExecutionMode;
  contextWindow: ContextWindow;
  offline: boolean;
  agentLimits?: RuntimeAgentLimits;
  compatibility: WorkspaceCompatibilityConfig;
  providerAvailability: ProviderAvailability[];
  webSearch: RuntimeWebSearchConfig;
  reviewModel: RuntimeReviewModelConfig;
  internalTaskModel: RuntimeInternalTaskModelConfig;
}

export interface UiControlAvailability {
  available: boolean;
  platform: "windows" | "macos" | "linux" | "unknown";
  supportsScreenshots: boolean;
  supportsWindowEnumeration: boolean;
  supportsInput: boolean;
  supportsWindowHandles: boolean;
  reason?: string;
}

export interface RuntimeSnapshot extends Omit<RuntimeConfig, "agentLimits" | "contextWindow" | "internalTaskModel"> {
  defaultMode: RunMode;
  defaultReasoning: ReasoningMode;
  defaultReasoningMode?: ReasoningExecutionMode;
  defaultContextWindow?: ContextWindow;
  workspaceMemoryEnabled: boolean;
  reasoningBankEnabled?: boolean;
  autoGitignore?: boolean;
  gitFileSystemMonitor?: boolean;
  adaptiveControllerOverride?: boolean | null;
  releaseStage?: ReleaseStage;
  workspaceMemoryOverride: boolean | null;
  contextWindow?: ContextWindow;
  agentLimits: RuntimeAgentLimits;
  uiControl?: UiControlAvailability;
}

export type UserProviderApiKeys = Partial<Record<UserApiProvider, string>>;
export type UserAgentCliPaths = Partial<Record<AgentCliProvider, string>>;
export type UserWebSearchApiKeys = Partial<Record<UserWebSearchProvider, string>>;

export interface UserWebSearchConfigFile {
  activeProvider?: WebSearchProvider;
  apiKeys?: UserWebSearchApiKeys;
}

export interface UserVoiceConfigFile {
  activeProvider?: VoiceAiProvider;
}

export interface UserSpeechToTextConfigFile {
  activeProvider?: SpeechToTextProvider;
  inputDeviceId?: string;
  keyTerms?: string[];
  speechContext?: string;
  autoTranslateToEnglish?: boolean;
  autoFormat?: boolean;
}

export interface RuntimeMemoryEntry {
  id: string;
  scope: RuntimeMemoryScope;
  sourceSessionId?: string;
  key: string;
  kind: RuntimeMemoryKind;
  content: string;
  searchTerms: string[];
  importance: number;
  confidence: number;
  createdAt: number;
  updatedAt: number;
}

export interface UserMemoryConfigFile {
  globalEnabled?: boolean;
  workspaceDefaultEnabled?: boolean;
  entries?: RuntimeMemoryEntry[];
}

export interface UserReviewModelConfigFile {
  mode?: UserReviewModelMode;
  provider?: ConfiguredModelProvider;
  model?: string;
  reasoning?: ReasoningMode;
}

export interface ProviderEnrollmentMcpConfigFile {
  unmanagedNative?: "adopt" | "allow" | "fail";
  approvals?: "never";
}

export interface ProviderEnrollmentPersistentSyncConfigFile {
  enabled?: boolean;
  watch?: boolean;
  daemonAtLogin?: boolean;
  debounceMs?: number;
  fullRescanIntervalMs?: number;
}

export interface ProviderEnrollmentConfigFile {
  schemaVersion: 1;
  enabled?: boolean;
  mcp?: ProviderEnrollmentMcpConfigFile;
  persistentSync?: ProviderEnrollmentPersistentSyncConfigFile;
  providers?: Partial<Record<AgentCliProvider, { enabled?: boolean }>>;
}

export interface UserConfigFile {
  answerLanguage?: string;
  apiKeys?: UserProviderApiKeys;
  agentCliPaths?: UserAgentCliPaths;
  webSearch?: UserWebSearchConfigFile;
  voice?: UserVoiceConfigFile;
  speechToText?: UserSpeechToTextConfigFile;
  desktop?: Partial<UserDesktopSettings>;
  agentLimits?: RuntimeAgentLimitOverrides;
  workspaceRun?: Partial<UserWorkspaceRunSettings>;
  memory?: UserMemoryConfigFile;
  reviewModel?: UserReviewModelConfigFile;
  internalTaskModel?: UserInternalTaskModelConfigFile;
  providerEnrollment?: ProviderEnrollmentConfigFile;
}

export interface UserAgentLimitsSettings {
  automaticRetries: boolean;
  retryAttempts: number;
  stopQueueOnFailure: boolean;
  infinite: boolean;
  executorTurns: number;
  autopilotExecutorIterations: number;
  goalPasses: number;
  goalStalledPasses: number;
  goalVerificationMinutes: number;
  backgroundWaitMinutes: number;
  usageLimitWaitMinutes: number;
  questionTimeoutMinutes: number;
}

export interface UserWorkspaceRunSettings {
  startupDelayMs: number;
  healthCheckIntervalMs: number;
  healthCheckTimeoutMs: number;
  healthCheckFailureThreshold: number;
  sequentialReadinessTimeoutMs: number;
}

export interface UserReviewModelSettings {
  mode: UserReviewModelMode;
  provider?: ConfiguredModelProvider;
  model?: string;
  reasoning?: ReasoningMode;
}

export interface UserInternalTaskModelConfigFile {
  provider?: ConfiguredModelProvider;
  model?: string;
  reasoning?: ReasoningMode;
}

export interface UserInternalTaskModelSettings {
  provider?: ConfiguredModelProvider;
  model?: string;
  reasoning: ReasoningMode;
}

export interface UserDesktopSettings {
  autostartEnabled: boolean;
  autostartMinimized: boolean;
  autostartToTray: boolean;
  alwaysRunAsAdministrator: boolean;
  aiContextMaxMessages: number;
  adaptiveControllerEnabled: boolean;
  chatIdleTimeoutMinutes: number;
  inactiveSessionArchiveDays: number;
  archivedSessionRetentionDays: number;
  quickVoiceEnabled: boolean;
  quickVoiceShortcut: string;
  quickVoiceSilenceSeconds: number;
  quickVoiceMaxMessages: number;
  shareUserActivity: boolean;
  syncBranchVariable: boolean;
}
`;

const rustHeader = `// This file is generated by scripts/generate-runtime-contract.mjs.
// Source of truth: src/shared/runtime-config.schema.json
#![allow(dead_code)]

`;

const rustNumericConst = (name, value, forceFloat = false) => {
  if (!forceFloat && Number.isInteger(value)) {
    return `pub const ${name}: u32 = ${value};`;
  }

  const literal = Number.isInteger(value) ? `${value}.0` : `${value}`;

  return `pub const ${name}: f64 = ${literal};`;
};

const rustDefaultDesktopConstants = Object.entries(defaultDesktopSettings)
  .map(([key, value]) => {
    const constName = rustConstName("DEFAULT_DESKTOP_SETTING", key);
    const forceFloat =
      getObjectProperties("UserDesktopSettings")[key]?.type === "number";

    if (typeof value === "boolean") {
      return `pub const ${constName}: bool = ${value};`;
    }

    if (typeof value === "number") {
      return rustNumericConst(constName, value, forceFloat);
    }

    return `pub const ${constName}: &str = ${JSON.stringify(value)};`;
  })
  .join("\n");

const rustDesktopBoundsConstants = Object.entries(desktopSettingBounds)
  .flatMap(([key, value]) => {
    const prefix = rustConstName("DESKTOP_SETTING", key);
    const forceFloat =
      getObjectProperties("UserDesktopSettings")[key]?.type === "number";
    const constants = [];

    if (value.min !== undefined) {
      constants.push(rustNumericConst(`MIN_${prefix}`, value.min, forceFloat));
    }

    if (value.max !== undefined) {
      constants.push(rustNumericConst(`MAX_${prefix}`, value.max, forceFloat));
    }

    return constants;
  })
  .join("\n");

const rustOutput = `${rustHeader}pub const RUNTIME_CONFIG_SCHEMA_ID: &str = ${JSON.stringify(schema.$id)};
pub const RUNTIME_CONFIG_SCHEMA_VERSION: u32 = ${schemaVersion};

pub const RUN_MODES: [&str; ${runtimeModes.length}] = ${rustStringArray(runtimeModes)};
pub const REASONING_MODES: [&str; ${reasoningModes.length}] = ${rustStringArray(reasoningModes)};
pub const REASONING_EXECUTION_MODES: [&str; ${reasoningExecutionModes.length}] = ${rustStringArray(reasoningExecutionModes)};
pub const CONTEXT_WINDOW_MODES: [&str; ${contextWindowModes.length}] = ${rustStringArray(contextWindowModes)};
pub const RELEASE_STAGES: [&str; ${releaseStages.length}] = ${rustStringArray(releaseStages)};
pub const VALID_TOOLS: [&str; ${validTools.length}] = ${rustStringArray(validTools)};
pub const VALID_MODEL_PROVIDERS: [&str; ${configuredModelProviders.length}] = ${rustStringArray(configuredModelProviders)};
pub const MODEL_PROVIDERS: [&str; ${modelProviders.length}] = ${rustStringArray(modelProviders)};
pub const USER_API_PROVIDERS: [&str; ${userApiProviders.length}] = ${rustStringArray(userApiProviders)};
pub const AGENT_CLI_PROVIDERS: [&str; ${agentCliProviders.length}] = ${rustStringArray(agentCliProviders)};
pub const USER_WEB_SEARCH_PROVIDERS: [&str; ${userWebSearchProviders.length}] = ${rustStringArray(userWebSearchProviders)};
pub const USER_AUDIO_AI_PROVIDERS: [&str; ${audioProviders.length}] = ${rustStringArray(audioProviders)};
pub const VALID_WEB_SEARCH_PROVIDERS: [&str; ${webSearchProviders.length}] = ${rustStringArray(webSearchProviders)};
pub const VALID_AUDIO_AI_PROVIDERS: [&str; ${voiceProviders.length}] = ${rustStringArray(voiceProviders)};
pub const VALID_SPEECH_TO_TEXT_PROVIDERS: [&str; ${speechToTextProviders.length}] = ${rustStringArray(speechToTextProviders)};
pub const USER_REVIEW_MODEL_MODES: [&str; ${userReviewModelModes.length}] = ${rustStringArray(userReviewModelModes)};
pub const RUNTIME_ENV_KEYS: [&str; ${runtimeEnvKeys.length}] = ${rustStringArray(runtimeEnvKeys)};
pub const PROVIDER_ENV_KEYS: [(&str, &str); ${Object.keys(providerEnvKeys).length}] = ${rustPairs(providerEnvKeys)};
pub const AGENT_CLI_PROVIDER_ENV_KEYS: [(&str, &str); ${Object.keys(agentCliProviderEnvKeys).length}] = ${rustPairs(agentCliProviderEnvKeys)};
pub const WEB_SEARCH_ENV_KEYS: [(&str, &str); ${Object.keys(webSearchEnvKeys).length}] = ${rustPairs(webSearchEnvKeys)};
pub const DEFAULT_MODEL_PROVIDER: &str = ${JSON.stringify(defaultModelProvider)};
pub const DEFAULT_MODEL_BY_PROVIDER: [(&str, &str); ${Object.keys(defaultModelByProvider).length}] = ${rustPairs(defaultModelByProvider)};
pub const DEFAULT_USER_REVIEW_MODEL_MODE: &str = ${JSON.stringify(defaultReviewModelSettings.mode ?? "base")};
pub const DEFAULT_ANSWER_LANGUAGE: &str = ${JSON.stringify(defaultAnswerLanguage)};
pub const DEFAULT_USER_INTERNAL_TASK_MODEL_REASONING: &str = ${JSON.stringify(defaultInternalTaskModelSettings.reasoning ?? "default")};

pub const DEFAULT_USER_AGENT_LIMITS_INFINITE: bool = ${defaultAgentLimits.infinite};
pub const DEFAULT_AUTOMATIC_RETRIES: bool = ${defaultAgentLimits.automaticRetries};
pub const DEFAULT_RETRY_ATTEMPTS: u32 = ${defaultAgentLimits.retryAttempts};
pub const MAX_RETRY_ATTEMPTS: u32 = ${agentLimitBounds.retryAttempts.max};
pub const DEFAULT_STOP_QUEUE_ON_FAILURE: bool = ${defaultAgentLimits.stopQueueOnFailure};
pub const DEFAULT_MAX_EXECUTOR_TURNS: u32 = ${defaultAgentLimits.executorTurns};
pub const DEFAULT_MAX_AUTOPILOT_EXECUTOR_ITERATIONS: u32 = ${defaultAgentLimits.autopilotExecutorIterations};
pub const MAX_CONFIGURED_EXECUTOR_TURNS: u32 = ${agentLimitBounds.executorTurns.max};
pub const MAX_CONFIGURED_AUTOPILOT_ITERATIONS: u32 = ${agentLimitBounds.autopilotExecutorIterations.max};
pub const DEFAULT_GOAL_PASSES: u32 = ${defaultAgentLimits.goalPasses};
pub const MIN_GOAL_PASSES: u32 = ${agentLimitBounds.goalPasses.min};
pub const MAX_GOAL_PASSES: u32 = ${agentLimitBounds.goalPasses.max};
pub const DEFAULT_GOAL_STALLED_PASSES: u32 = ${defaultAgentLimits.goalStalledPasses};
pub const MIN_GOAL_STALLED_PASSES: u32 = ${agentLimitBounds.goalStalledPasses.min};
pub const MAX_GOAL_STALLED_PASSES: u32 = ${agentLimitBounds.goalStalledPasses.max};
pub const DEFAULT_GOAL_VERIFICATION_MINUTES: u32 = ${defaultAgentLimits.goalVerificationMinutes};
pub const MIN_GOAL_VERIFICATION_MINUTES: u32 = ${agentLimitBounds.goalVerificationMinutes.min};
pub const MAX_GOAL_VERIFICATION_MINUTES: u32 = ${agentLimitBounds.goalVerificationMinutes.max};
pub const DEFAULT_BACKGROUND_WAIT_MINUTES: u32 = ${defaultAgentLimits.backgroundWaitMinutes};
pub const MIN_BACKGROUND_WAIT_MINUTES: u32 = ${agentLimitBounds.backgroundWaitMinutes.min};
pub const MAX_BACKGROUND_WAIT_MINUTES: u32 = ${agentLimitBounds.backgroundWaitMinutes.max};
pub const DEFAULT_USAGE_LIMIT_WAIT_MINUTES: u32 = ${defaultAgentLimits.usageLimitWaitMinutes};
pub const MIN_USAGE_LIMIT_WAIT_MINUTES: u32 = ${agentLimitBounds.usageLimitWaitMinutes.min};
pub const MAX_USAGE_LIMIT_WAIT_MINUTES: u32 = ${agentLimitBounds.usageLimitWaitMinutes.max};
pub const DEFAULT_QUESTION_TIMEOUT_MINUTES: u32 = ${defaultAgentLimits.questionTimeoutMinutes};
pub const MIN_QUESTION_TIMEOUT_MINUTES: u32 = ${agentLimitBounds.questionTimeoutMinutes.min};
pub const MAX_QUESTION_TIMEOUT_MINUTES: u32 = ${agentLimitBounds.questionTimeoutMinutes.max};

pub const DEFAULT_WORKSPACE_RUN_STARTUP_DELAY_MS: u64 = ${defaultWorkspaceRunSettings.startupDelayMs};
pub const MIN_WORKSPACE_RUN_STARTUP_DELAY_MS: u64 = ${workspaceRunSettingBounds.startupDelayMs.min};
pub const MAX_WORKSPACE_RUN_STARTUP_DELAY_MS: u64 = ${workspaceRunSettingBounds.startupDelayMs.max};
pub const DEFAULT_WORKSPACE_RUN_HEALTH_CHECK_INTERVAL_MS: u64 = ${defaultWorkspaceRunSettings.healthCheckIntervalMs};
pub const MIN_WORKSPACE_RUN_HEALTH_CHECK_INTERVAL_MS: u64 = ${workspaceRunSettingBounds.healthCheckIntervalMs.min};
pub const MAX_WORKSPACE_RUN_HEALTH_CHECK_INTERVAL_MS: u64 = ${workspaceRunSettingBounds.healthCheckIntervalMs.max};
pub const DEFAULT_WORKSPACE_RUN_HEALTH_CHECK_TIMEOUT_MS: u64 = ${defaultWorkspaceRunSettings.healthCheckTimeoutMs};
pub const MIN_WORKSPACE_RUN_HEALTH_CHECK_TIMEOUT_MS: u64 = ${workspaceRunSettingBounds.healthCheckTimeoutMs.min};
pub const MAX_WORKSPACE_RUN_HEALTH_CHECK_TIMEOUT_MS: u64 = ${workspaceRunSettingBounds.healthCheckTimeoutMs.max};
pub const DEFAULT_WORKSPACE_RUN_HEALTH_CHECK_FAILURE_THRESHOLD: u32 = ${defaultWorkspaceRunSettings.healthCheckFailureThreshold};
pub const MIN_WORKSPACE_RUN_HEALTH_CHECK_FAILURE_THRESHOLD: u32 = ${workspaceRunSettingBounds.healthCheckFailureThreshold.min};
pub const MAX_WORKSPACE_RUN_HEALTH_CHECK_FAILURE_THRESHOLD: u32 = ${workspaceRunSettingBounds.healthCheckFailureThreshold.max};
pub const DEFAULT_WORKSPACE_RUN_SEQUENTIAL_READINESS_TIMEOUT_MS: u64 = ${defaultWorkspaceRunSettings.sequentialReadinessTimeoutMs};
pub const MIN_WORKSPACE_RUN_SEQUENTIAL_READINESS_TIMEOUT_MS: u64 = ${workspaceRunSettingBounds.sequentialReadinessTimeoutMs.min};
pub const MAX_WORKSPACE_RUN_SEQUENTIAL_READINESS_TIMEOUT_MS: u64 = ${workspaceRunSettingBounds.sequentialReadinessTimeoutMs.max};

${rustDefaultDesktopConstants}
${rustDesktopBoundsConstants}
`;

await writeFile(tsOutputPath, tsOutput, "utf8");
await writeFile(rustOutputPath, rustOutput, "utf8");
