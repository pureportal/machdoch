import {
  AskIcon,
  ExecuteIcon,
  type ComposerIconProps,
} from "@machdoch/product-ui";
import type { ComponentType } from "react";
import {
  Archive,
  Ban,
  BellDot,
  Check,
  CircleDashed,
  CircleSlash,
  CircleStop,
  ClockAlert,
  Inbox,
  ListFilter,
  LoaderCircle,
  MessageSquare,
  ServerCrash,
  XCircle,
} from "lucide-react";
import type {
  TaskConversationContext,
  UiControlAvailability,
} from "../../../../core/types.js";
import type { RunMode } from "../../../../core/runtime-contract.generated.js";
import {
  isQuickVoiceSession,
  isTransientChatOperationMessage,
  type ChatSessionRecord,
  type SessionOverviewStatus,
} from "../../chat-session.model";
import { getProviderLabel } from "@machdoch/client-ui/provider-labels";
import { createWorkspaceRootKey } from "../../workspace-management/workspace-management-model";
import {
  USER_WEB_SEARCH_PROVIDER_ORDER,
  type RuntimeSnapshot,
  type UserMemorySettings,
  type UserWebSearchSettings,
  type WebSearchProvider,
} from "../../runtime";
import {
  clampAiContextMessageLimit,
  createConversationHistory,
  DEFAULT_AI_CONTEXT_MESSAGE_LIMIT,
} from "./ai-context-window";

export type SettingsSection =
  | "plan"
  | "answer-language"
  | "session-defaults"
  | "asset-storage"
  | "components"
  | "civitai"
  | "providers"
  | "web-search"
  | "agent"
  | "appearance"
  | "voice"
  | "memory"
  | "desktop"
  | "workspace-run"
  | "transfer"
  | "privacy";
export type SettingsSectionGroup =
  | "Setup"
  | "Agent"
  | "Capabilities"
  | "App"
  | "Data";
export type SessionScopeFilter = "all" | "open" | "archived";
export type SessionConcreteStatusFilter = "unread" | SessionOverviewStatus;
export type SessionStatusFilter = "any" | SessionConcreteStatusFilter;
export type SessionStatusFilterSelection = readonly SessionStatusFilter[];

export const isConcreteSessionStatusFilter = (
  filter: SessionStatusFilter,
): filter is SessionConcreteStatusFilter => {
  return filter !== "any";
};

export const normalizeSessionStatusFilterSelection = (
  filters: SessionStatusFilter | SessionStatusFilterSelection,
): SessionStatusFilterSelection => {
  const selectedFilters = (Array.isArray(filters) ? filters : [filters]).filter(
    isConcreteSessionStatusFilter,
  );

  return selectedFilters.length > 0 ? [...new Set(selectedFilters)] : ["any"];
};

export const SETTINGS_SECTIONS: ReadonlyArray<{
  id: SettingsSection;
  label: string;
  group: SettingsSectionGroup;
  description: string;
  keywords: readonly string[];
}> = [
  {
    id: "plan",
    label: "Plan",
    group: "App",
    description: "",
    keywords: [
      "upgrade",
      "pro",
      "subscription",
      "restore",
      "purchase",
      "billing",
      "cancel",
    ],
  },
  {
    id: "privacy",
    label: "Privacy",
    group: "Data",
    description: "",
    keywords: ["analytics", "swetrix", "usage", "diagnostics", "consent"],
  },
  {
    id: "answer-language",
    label: "Answer language",
    group: "Agent",
    description: "",
    keywords: ["language", "english", "reply", "response"],
  },
  {
    id: "session-defaults",
    label: "Session defaults",
    group: "Agent",
    description: "",
    keywords: [
      "adaptive",
      "context",
      "compute",
      "ai",
      "messages",
      "cap",
      "limit",
      "chat timeout",
      "default",
      "inactivity",
      "minutes",
      "branch",
      "variable",
    ],
  },
  {
    id: "providers",
    label: "Providers",
    group: "Setup",
    description: "Models and API credentials.",
    keywords: [
      "langdock",
      "quiver",
      "recraft",
      "credentials",
      "api",
      "keys",
      "openai",
      "anthropic",
      "google",
      "media",
      "internal",
      "background",
      "model",
    ],
  },
  {
    id: "asset-storage",
    label: "Asset storage",
    group: "Data",
    description: "",
    keywords: [
      "media",
      "models",
      "loras",
      "embeddings",
      "folder",
      "disk",
      "downloads",
      "move",
    ],
  },
  {
    id: "components",
    label: "Components",
    group: "Setup",
    description: "",
    keywords: [
      "install",
      "download",
      "models",
      "speech",
      "runtime",
      "whisper",
      "onnx",
      "directml",
      "cuda",
      "translation",
    ],
  },
  {
    id: "civitai",
    label: "Civitai",
    group: "Setup",
    description: "",
    keywords: ["media", "models", "api", "key", "downloads"],
  },
  {
    id: "agent",
    label: "Agent limits",
    group: "Agent",
    description: "Execution and review limits.",
    keywords: [
      "executor",
      "continuations",
      "finite",
      "validator",
      "dedicated",
      "turns",
      "iterations",
      "review",
      "model",
      "infinite",
    ],
  },
  {
    id: "memory",
    label: "Global memory",
    group: "Agent",
    description: "Saved facts across chats.",
    keywords: ["facts", "global", "remember"],
  },
  {
    id: "web-search",
    label: "Web search",
    group: "Capabilities",
    description: "Search provider and credentials.",
    keywords: ["perplexity", "tavily", "serper", "api", "internet"],
  },
  {
    id: "voice",
    label: "Voice",
    group: "Capabilities",
    description: "Speech, replies, and audio devices.",
    keywords: [
      "input",
      "device",
      "system voice",
      "rate",
      "speed",
      "spoken",
      "replies",
      "microphone",
      "speech",
      "audio",
      "read aloud",
    ],
  },
  {
    id: "appearance",
    label: "Appearance",
    group: "App",
    description: "Theme, density, and accent.",
    keywords: [
      "changed files",
      "file changes",
      "prompt",
      "accent",
      "compact",
      "comfortable",
      "sky",
      "sage",
      "violet",
      "amber",
      "theme",
      "dark",
      "light",
      "density",
      "color",
      "chat zoom",
      "text size",
    ],
  },
  {
    id: "desktop",
    label: "Desktop & chats",
    group: "App",
    description: "Startup, chats, and local data.",
    keywords: [
      "administrator",
      "sign in",
      "retention",
      "deletion",
      "sessions",
      "silence",
      "autostart",
      "tray",
      "shortcut",
      "cache",
      "archive",
      "quick chat",
    ],
  },
  {
    id: "workspace-run",
    label: "Run timeouts",
    group: "App",
    description: "Workspace process timing.",
    keywords: [
      "delay",
      "threshold",
      "failure",
      "sequential",
      "health check",
      "health",
      "startup",
      "readiness",
      "interval",
      "timeout",
    ],
  },
  {
    id: "transfer",
    label: "Settings transfer",
    group: "Data",
    description: "Send or receive global settings.",
    keywords: ["import", "export", "encrypted", "file", "send", "receive"],
  },
];

export const RUN_MODE_ORDER = [
  "ask",
  "machdoch",
] as const satisfies ReadonlyArray<RunMode>;

export const RUN_MODE_META = {
  ask: {
    label: "Ask mode",
    description: "Use only read-only function calls.",
    icon: AskIcon,
    selectedClassName: "border-sky-500/30 bg-sky-500/10 text-sky-100",
    iconClassName: "text-sky-200",
    badgeClassName: "border-amber-500/20 bg-amber-500/10 text-amber-200",
  },
  machdoch: {
    label: "Machdoch",
    description: "Let machdoch use all function calls and verify its work.",
    icon: ExecuteIcon,
    selectedClassName: "border-sky-500/30 bg-sky-500/10 text-sky-100",
    iconClassName: "text-sky-200",
    badgeClassName: "border-violet-500/20 bg-violet-500/10 text-violet-200",
  },
} satisfies Record<
  RunMode,
  {
    label: string;
    description: string;
    icon: ComponentType<ComposerIconProps>;
    selectedClassName: string;
    iconClassName: string;
    badgeClassName: string;
  }
>;

export const SESSION_SCOPE_FILTERS = [
  { id: "all", label: "All", icon: Inbox },
  { id: "open", label: "Open", icon: MessageSquare },
  { id: "archived", label: "Archived", icon: Archive },
] as const satisfies ReadonlyArray<{
  id: SessionScopeFilter;
  label: string;
  icon: typeof Inbox;
}>;

export const SESSION_STATUS_META = {
  empty: {
    label: "Empty",
    filterLabel: "Empty",
    icon: CircleDashed,
    containerClassName: "border-slate-800 bg-slate-950/80",
    iconClassName: "text-slate-500",
  },
  running: {
    label: "Running",
    filterLabel: "Running",
    icon: LoaderCircle,
    containerClassName:
      "border-sky-500/20 bg-sky-500/10 shadow-[0_0_18px_rgba(14,165,233,0.16)]",
    iconClassName: "animate-spin text-sky-300",
  },
  done: {
    label: "Done",
    filterLabel: "Done",
    icon: Check,
    containerClassName:
      "border-emerald-500/20 bg-emerald-500/10 shadow-[0_0_18px_rgba(63,137,117,0.16)]",
    iconClassName: "text-emerald-300",
  },
  failed: {
    label: "Failed",
    filterLabel: "Failed",
    icon: XCircle,
    containerClassName:
      "border-rose-500/20 bg-rose-500/10 shadow-[0_0_18px_rgba(244,63,94,0.18)]",
    iconClassName: "text-rose-400",
  },
  blocked: {
    label: "Blocked",
    filterLabel: "Blocked",
    icon: Ban,
    containerClassName: "border-amber-500/20 bg-amber-500/10",
    iconClassName: "text-amber-300",
  },
  cancelled: {
    label: "Cancelled",
    filterLabel: "Cancelled",
    icon: CircleStop,
    containerClassName: "border-slate-700 bg-slate-900/80",
    iconClassName: "text-slate-400",
  },
  "timed-out": {
    label: "Timed out",
    filterLabel: "Timed out",
    icon: ClockAlert,
    containerClassName: "border-orange-500/20 bg-orange-500/10",
    iconClassName: "text-orange-300",
  },
  unsupported: {
    label: "Unsupported",
    filterLabel: "Unsupported",
    icon: CircleSlash,
    containerClassName: "border-violet-500/20 bg-violet-500/10",
    iconClassName: "text-violet-300",
  },
  crashed: {
    label: "Crashed",
    filterLabel: "Crashed",
    icon: ServerCrash,
    containerClassName:
      "border-rose-700/30 bg-rose-900/40 shadow-[0_0_18px_rgba(225,29,72,0.18)]",
    iconClassName: "text-rose-300",
  },
} satisfies Record<
  SessionOverviewStatus,
  {
    label: string;
    filterLabel: string;
    icon: typeof CircleDashed;
    containerClassName: string;
    iconClassName: string;
  }
>;

export const SESSION_STATUS_FILTERS = [
  { id: "any", label: "Any status", icon: ListFilter },
  { id: "unread", label: "Unread", icon: BellDot },
  {
    id: "empty",
    label: SESSION_STATUS_META.empty.filterLabel,
    icon: SESSION_STATUS_META.empty.icon,
  },
  {
    id: "running",
    label: SESSION_STATUS_META.running.filterLabel,
    icon: SESSION_STATUS_META.running.icon,
  },
  {
    id: "done",
    label: SESSION_STATUS_META.done.filterLabel,
    icon: SESSION_STATUS_META.done.icon,
  },
  {
    id: "failed",
    label: SESSION_STATUS_META.failed.filterLabel,
    icon: SESSION_STATUS_META.failed.icon,
  },
  {
    id: "blocked",
    label: SESSION_STATUS_META.blocked.filterLabel,
    icon: SESSION_STATUS_META.blocked.icon,
  },
  {
    id: "cancelled",
    label: SESSION_STATUS_META.cancelled.filterLabel,
    icon: SESSION_STATUS_META.cancelled.icon,
  },
  {
    id: "timed-out",
    label: SESSION_STATUS_META["timed-out"].filterLabel,
    icon: SESSION_STATUS_META["timed-out"].icon,
  },
  {
    id: "unsupported",
    label: SESSION_STATUS_META.unsupported.filterLabel,
    icon: SESSION_STATUS_META.unsupported.icon,
  },
  {
    id: "crashed",
    label: SESSION_STATUS_META.crashed.filterLabel,
    icon: SESSION_STATUS_META.crashed.icon,
  },
] as const satisfies ReadonlyArray<{
  id: SessionStatusFilter;
  label: string;
  icon: typeof ListFilter;
}>;

export const formatSessionTimestamp = (timestamp: number): string => {
  return new Intl.DateTimeFormat("en", {
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  }).format(timestamp);
};

export const getWorkspaceLabel = (workspace: string | null): string => {
  if (!workspace) {
    return "Not Set";
  }

  const parts = workspace.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.at(-1) ?? workspace;
};

export const createSessionSubtitle = (session: ChatSessionRecord): string => {
  if (isQuickVoiceSession(session)) {
    return "Protected utility session";
  }

  const providerLabel = getProviderLabel(session.provider);
  const workspaceLabel = getWorkspaceLabel(session.workspace);

  return `${providerLabel} · ${workspaceLabel}`;
};

type RemovableSessionProperty = "archivedAt" | "mode";

const removeSessionProperty = (
  session: ChatSessionRecord,
  property: RemovableSessionProperty,
): ChatSessionRecord => {
  const sessionWithoutProperty = { ...session };

  delete sessionWithoutProperty[property];

  return sessionWithoutProperty;
};

export const removeSessionArchiveFlag = (
  session: ChatSessionRecord,
): ChatSessionRecord => {
  return removeSessionProperty(session, "archivedAt");
};

export const removeSessionModeOverride = (
  session: ChatSessionRecord,
): ChatSessionRecord => {
  return removeSessionProperty(session, "mode");
};

const isRunMode = (value: unknown): value is RunMode => {
  return value === "ask" || value === "machdoch";
};

export const getEffectiveSessionMode = (
  sessionMode: RunMode | undefined,
  runtimeSnapshot: RuntimeSnapshot | null,
): RunMode => {
  if (isRunMode(sessionMode)) {
    return sessionMode;
  }

  if (isRunMode(runtimeSnapshot?.mode)) {
    return runtimeSnapshot.mode;
  }

  return "machdoch";
};

export const WEB_SEARCH_PROVIDER_LABELS: Record<WebSearchProvider, string> = {
  none: "None",
  perplexity: "Perplexity",
  tavily: "Tavily",
  serper: "Serper",
};

export const getWebSearchProviderLabel = (
  provider: WebSearchProvider,
): string => {
  return WEB_SEARCH_PROVIDER_LABELS[provider];
};

export const createEmptyWebSearchSettings = (): UserWebSearchSettings => {
  return {
    activeProvider: "none",
    apiKeys: {},
    providerAvailability: USER_WEB_SEARCH_PROVIDER_ORDER.map((provider) => ({
      provider,
      configured: false,
    })),
  };
};

export const createEmptyUserMemorySettings = (): UserMemorySettings => {
  return {
    globalEnabled: false,
    workspaceDefaultEnabled: true,
    entries: [],
  };
};

export const createConversationContextFromSession = (
  session: ChatSessionRecord,
  globalMemoryEnabled: boolean,
  uiControl?: UiControlAvailability,
  maxHistoryMessages: unknown = DEFAULT_AI_CONTEXT_MESSAGE_LIMIT,
  workspaceMemoryEnabled = true,
): TaskConversationContext => {
  const history = createConversationHistory(session.messages);
  let earlierWorkspace: string | null | undefined;

  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const message = session.messages[index];
    const messageWorkspace = message?.settings?.workspace;

    if (
      message?.role !== "user" ||
      message.taskAction ||
      isTransientChatOperationMessage(message) ||
      messageWorkspace === undefined
    ) {
      continue;
    }

    if (
      messageWorkspace === null || session.workspace === null
        ? messageWorkspace !== session.workspace
        : createWorkspaceRootKey(messageWorkspace) !==
          createWorkspaceRootKey(session.workspace)
    ) {
      earlierWorkspace = messageWorkspace;
      break;
    }
  }

  return {
    sessionId: session.id,
    ...(session.contextWindow !== undefined
      ? { contextWindow: session.contextWindow }
      : {}),
    adaptiveControllerOverride: session.adaptiveControllerOverride ?? null,
    ...(session.specialSession === "pose" ? { chatType: "pose" as const } : {}),
    ...(session.specialSession === "quick-voice"
      ? { chatType: "quick" as const }
      : {}),
    ...(session.specialSession === "pose" && session.poseScene
      ? { poseScene: session.poseScene }
      : {}),
    workspace: session.workspace
      ? { selection: "selected", root: session.workspace }
      : { selection: "not-set" },
    ...(earlierWorkspace !== undefined ? { earlierWorkspace } : {}),
    history,
    promptHistoryMessageLimit: clampAiContextMessageLimit(maxHistoryMessages),
    sessionMemoryEnabled: session.sessionMemoryEnabled,
    sessionMemory: session.sessionMemory,
    workspaceMemoryEnabled:
      workspaceMemoryEnabled && session.useWorkspaceMemory !== false,
    globalMemoryEnabled: globalMemoryEnabled ? session.useGlobalMemory : false,
    uiControlEnabled: session.uiControlEnabled,
    ...(uiControl ? { uiControl } : {}),
  };
};

export const formatSavedFactCount = (count: number): string => {
  return `${count} saved fact${count === 1 ? "" : "s"}`;
};
