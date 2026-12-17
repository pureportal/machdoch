import type {
  McpConfigDocument,
  McpPresetSummary,
  SpeechToTextProvider,
  SpeechToTextProviderAvailability,
  RuntimeProviderAvailability,
  UserAgentLimitsSettings,
  UserApiKeyProvider,
  UserDesktopSettings,
  UserMemorySettings,
  UserReviewModelSettings,
  UserWorkspaceRunSettings,
  ReasoningMode,
  ReasoningExecutionMode,
  ContextWindow,
  ReleaseStage,
  UserWebSearchApiKeyProvider,
  WebSearchProviderAvailability,
  VoiceAiProvider,
  VoiceProviderAvailability,
  WebSearchProvider,
} from "../../../runtime";
import type { RunMode } from "../../../../../core/runtime-contract.generated.js";
import type { AppearanceSettings } from "../../../lib/shell-store";
import type { MemorySourceSession } from "../../../components/memory-management-entries";
import type { RuntimeProvider } from "../../../model-catalog";
import type { SpeechInputDeviceOption } from "../../_helpers/speech-audio";
import type { ChatSessionVoiceOption } from "../../_helpers/use-chat-session-voice";

export interface SettingsStatusMessage {
  tone: "success" | "error";
  text: string;
}

export interface ProviderSetupControls {
  provider: UserApiKeyProvider;
  providerAvailability: RuntimeProviderAvailability[];
  keyValue: string;
  loading: boolean;
  saving: boolean;
  message: SettingsStatusMessage | null;
  onProviderChange: (provider: UserApiKeyProvider) => void;
  onOpenProviderPortal: (provider: UserApiKeyProvider) => Promise<void> | void;
  onKeyChange: (value: string) => void;
  onSave: (keyValue?: string) => Promise<boolean> | boolean;
}

export interface WebSearchSetupControls {
  activeProvider: WebSearchProvider;
  providerAvailability: WebSearchProviderAvailability[];
  provider: UserWebSearchApiKeyProvider;
  keyValue: string;
  loading: boolean;
  saving: boolean;
  message: SettingsStatusMessage | null;
  onActiveProviderChange: (provider: WebSearchProvider) => Promise<void> | void;
  onProviderChange: (provider: UserWebSearchApiKeyProvider) => void;
  onKeyChange: (value: string) => void;
  onSave: (keyValue?: string) => Promise<boolean> | boolean;
}

export interface MemorySettingsControls {
  settings: UserMemorySettings;
  sourceSessions: MemorySourceSession[];
  saving: boolean;
  message: SettingsStatusMessage | null;
  onGlobalEnabledChange: (enabled: boolean) => Promise<void> | void;
  onWorkspaceDefaultEnabledChange?: (enabled: boolean) => Promise<void> | void;
  onForgetGlobal: (id: string) => Promise<void> | void;
}

export interface WorkspaceSettingsControls {
  workspaceRoot: string | null;
  workspaceLabel: string;
  defaultMode: RunMode;
  effectiveMode: RunMode;
  defaultReasoning: ReasoningMode;
  effectiveReasoning: ReasoningMode;
  defaultReasoningExecutionMode: ReasoningExecutionMode;
  effectiveReasoningExecutionMode: ReasoningExecutionMode;
  defaultContextWindow: ContextWindow;
  effectiveContextWindow: ContextWindow;
  workspaceMemoryDefaultEnabled?: boolean;
  workspaceMemoryOverride?: boolean | null;
  adaptiveControllerOverride?: boolean | null;
  workspaceMemoryEnabled?: boolean;
  reasoningBankEnabled?: boolean;
  autoGitignore?: boolean;
  gitFileSystemMonitor?: boolean;
  releaseStage?: ReleaseStage | null;
  reasoningProvider?: RuntimeProvider;
  reasoningModel?: string;
  saving: boolean;
  message: SettingsStatusMessage | null;
  onDefaultModeChange: (mode: RunMode) => Promise<void> | void;
  onWorkspaceMemoryOverrideChange?: (
    enabled: boolean | null,
  ) => Promise<void> | void;
  onAdaptiveControllerOverrideChange?: (
    enabled: boolean | null,
  ) => Promise<void> | void;
  onReasoningBankEnabledChange?: (enabled: boolean) => Promise<void> | void;
  onAutoGitignoreChange?: (enabled: boolean) => Promise<void> | void;
  onGitFileSystemMonitorChange?: (enabled: boolean) => Promise<void> | void;
  onReleaseStageChange?: (
    releaseStage: ReleaseStage | null,
  ) => Promise<void> | void;
  onReasoningModeChange: (reasoning: ReasoningMode) => Promise<void> | void;
  onReasoningExecutionModeChange: (
    reasoningMode: ReasoningExecutionMode,
  ) => Promise<void> | void;
  onContextWindowChange: (contextWindow: ContextWindow) => Promise<void> | void;
}

export interface McpSettingsControls {
  workspaceRoot: string | null;
  document: McpConfigDocument;
  draft: string;
  presets: readonly McpPresetSummary[];
  commandsAvailable: boolean;
  loading: boolean;
  saving: boolean;
  discoveryServerId: string;
  discoveryBusy: boolean;
  discoveryOutput: string | null;
  oauthServerId: string;
  oauthCallback: string;
  oauthBusy: boolean;
  message: SettingsStatusMessage | null;
  onDraftChange: (value: string) => void;
  onSave: () => Promise<void> | void;
  onReload: () => Promise<void> | void;
  onPresetInsert: (presetId: string) => void;
  onDiscoveryServerIdChange: (serverId: string) => void;
  onDiscoverServer: (serverId?: string) => Promise<void> | void;
  onRefreshDiscoveryCache: (serverId?: string) => Promise<void> | void;
  onListDiscoveryCache: () => Promise<void> | void;
  onOAuthServerIdChange: (serverId: string) => void;
  onOAuthCallbackChange: (value: string) => void;
  onStartOAuth: (serverId?: string) => Promise<void> | void;
  onFinishOAuth: (
    serverId?: string,
    authorizationResponse?: string,
  ) => Promise<void> | void;
}

export interface DesktopSettingsControls {
  settings: UserDesktopSettings;
  saving: boolean;
  message: SettingsStatusMessage | null;
  onSave: (settings: UserDesktopSettings) => Promise<void> | void;
}

export interface WorkspaceRunSettingsControls {
  settings: UserWorkspaceRunSettings;
  saving: boolean;
  message: SettingsStatusMessage | null;
  onSave: (
    settings: UserWorkspaceRunSettings,
  ) => Promise<boolean | void> | boolean | void;
}

export interface AgentLimitsSettingsControls {
  settings: UserAgentLimitsSettings;
  reviewModelSettings: UserReviewModelSettings;
  providerAvailability: RuntimeProviderAvailability[];
  saving: boolean;
  message: SettingsStatusMessage | null;
  onSave: (
    settings: UserAgentLimitsSettings,
  ) => Promise<boolean | void> | boolean | void;
  onReviewModelSave: (
    settings: UserReviewModelSettings,
  ) => Promise<boolean | void> | boolean | void;
}

export interface AppearanceSettingsControls {
  settings: AppearanceSettings;
  saving: boolean;
  onSave: (settings: AppearanceSettings) => Promise<void> | void;
}

export interface VoiceSettingsControls {
  answerMode?: "completed" | "streaming";
  streamingSupported?: boolean;
  onAnswerModeChange?: (mode: "completed" | "streaming") => void;
  conversationAutoSpeak?: "default" | "manual" | "auto";
  onConversationAutoSpeakChange?: (
    value: "default" | "manual" | "auto",
  ) => void;
  conversationProfileId?: string;
  conversationProfiles?: Array<{ id: string; name: string }>;
  onConversationProfileChange?: (value: string | undefined) => void;
  supported: boolean;
  systemVoicesSupported: boolean;
  autoSpeakResponses: boolean;
  availabilityDescription: string;
  speechToTextAvailabilityDescription: string;
  speechToTextProvider: SpeechToTextProvider;
  speechToTextProviderAvailability: SpeechToTextProviderAvailability[];
  onSpeechComponentInstalled?: () => void;
  speechKeyTerms: string[];
  speechContext: string;
  speechAutoTranslateToEnglish: boolean;
  speechAutoFormat: boolean;
  speechToTextProviderSaving: boolean;
  speechInputDeviceId: string | null;
  speechInputDevicesSupported: boolean;
  speechInputDevicesRefreshing: boolean;
  speechInputDeviceSaving: boolean;
  speechInputDevices: SpeechInputDeviceOption[];
  speechInputDeviceMessage: SettingsStatusMessage | null;
  speechToTextProviderMessage: SettingsStatusMessage | null;
  aiProvider: VoiceAiProvider;
  aiProviderAvailability: VoiceProviderAvailability[];
  aiProviderSaving: boolean;
  aiProviderMessage: SettingsStatusMessage | null;
  preferredVoiceURI: string | null;
  rate: number;
  voiceOptions: ChatSessionVoiceOption[];
  onSpeechToTextProviderChange: (
    provider: SpeechToTextProvider,
  ) => Promise<void> | void;
  onSpeechInputDeviceChange: (
    inputDeviceId: string | null,
  ) => Promise<void> | void;
  onSpeechKeyTermsSave: (keyTerms: string[]) => Promise<void> | void;
  onSpeechContextSave: (speechContext: string) => Promise<void> | void;
  onRefreshSpeechInputDevices: () => Promise<void> | void;
  onAiProviderChange: (provider: VoiceAiProvider) => Promise<void> | void;
  onAutoSpeakResponsesChange: (enabled: boolean) => void;
  onPreferredVoiceChange: (voiceURI: string | null) => void;
  onRateChange: (rate: number) => void;
}
