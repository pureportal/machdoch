import { ApplicationShell, LoadingState } from "@machdoch/product-ui";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from "react";
import { canArchiveSession, getSessionTitle } from "./chat-session.model";
import { AppRail } from "./app-shell/app-rail";
import { useIsMobile } from "./lib/use-mobile";
import { Sheet, SheetContent, SheetTitle } from "./components/ui/sheet";
import {
  getCompletedOperationIds,
  toAppActivityState,
} from "./app-shell/operation-activity";
import { useAppearanceSettings } from "./chat-session/_helpers/use-appearance-settings";
import { useChatZoom } from "./chat-session/_helpers/use-chat-zoom";
import { stepChatZoomPercent } from "./chat-session/_helpers/chat-zoom";
import { useChatSessionController } from "./chat-session/_helpers/use-chat-session-controller";
import { useUnsavedChangesGuard } from "./chat-session/_helpers/use-unsaved-changes-guard";
import { ConversationFeed } from "./chat-session/components/conversation-feed";
import { useWorkspaceChatBridges } from "./workspace-management/use-workspace-chat-bridges";
import { onOpenWorkspaceSection } from "./workspace-management/workspace-navigation";
import { WorkspaceChatDock } from "./workspace-management/workspace-chat-dock";
import { ZoomableChatContent } from "./chat-session/components/zoomable-chat-content";
import { AttachmentImagePreviewDialog } from "./chat-session/components/attachment-image-preview-dialog";
import { ShareMessageDialog } from "./chat-session/components/share-message-dialog";
import { ChatInterviewDialog } from "./chat-session/components/chat-interview-dialog";
import { ChatInputNeededDialog } from "@machdoch/client-ui/composer/chat-input-needed-dialog";
import { FileDropOverlay } from "./chat-session/components/file-drop-overlay";
import { FilePreviewDialogFallback } from "./chat-session/components/file-preview-dialog-fallback";
import { CloudPanel } from "./cloud/cloud-panel";
import { useEntitlement } from "./plan/plan-runtime";
import { UpgradeGate } from "./plan/upgrade-gate";
import { ProviderEmptyState } from "./chat-session/components/provider-empty-state";
import { PoseScenePreview } from "./chat-session/components/pose-scene-preview";
import { SchedulerPanel } from "./chat-session/components/scheduler-panel";
import { ScrollToNewestButton } from "./chat-session/components/scroll-to-newest-button";
import { ScrollToTopButton } from "./chat-session/components/scroll-to-top-button";
import { SessionComposer } from "./chat-session/components/session-composer";
import { SessionHeader } from "./chat-session/components/session-header";
import { SessionsSidebar } from "./chat-session/components/sessions-sidebar";
import { ShellTitlebar } from "./chat-session/components/shell-titlebar";
import { MediaDownloadCenter } from "@machdoch/media-studio/tauri/ui/media/components/media-download-center.js";
import { Dialog } from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { ScrollArea } from "./components/ui/scroll-area";
import { VoiceInputOverlay } from "./components/voice-input-overlay";
import {
  DEFAULT_APP_SHELL_STATE,
  DEFAULT_CHAT_ZOOM_PERCENT,
  MAX_CHAT_ZOOM_PERCENT,
  MIN_CHAT_ZOOM_PERCENT,
  loadAppShellState,
  loadOnboardingState,
  saveAppShellState,
  saveOnboardingState,
  getCurrentShellWindowLabel,
  type AppShellState,
  type MainAppId,
} from "./lib/shell-store";
import { onRalphRunRequest } from "./ralph/ralph-navigation";
import { useRalphActivity } from "./ralph/use-ralph-activity";
import { useMediaActivity } from "./media/use-media-activity";
import { useMediaShutdownGuard } from "./media/use-media-shutdown-guard";
import { useSchedulerActivity } from "./scheduler/use-scheduler-activity";
import {
  ensurePersistentSchedulerService,
  listSchedulerJobs,
  pollAllSchedulerWorkspaces,
  resolveFileManagerInvocation,
  subscribeToFileManagerInvocations,
  syncScheduledPrompts,
  takeFileManagerInvocations,
  OPEN_PLAN_EVENT,
  OPEN_QUICK_CHAT_EVENT,
  type FileManagerInvocation,
} from "./runtime";
import { CommandProvider } from "@machdoch/media-studio/tauri/ui/commands/command-context.js";
import { getDefaultCommandShortcut } from "@machdoch/media-studio/tauri/ui/commands/command-defaults.js";
import { FindInView } from "@machdoch/media-studio/tauri/ui/find/find-in-view.js";
import { useCommandOverlay } from "@machdoch/media-studio/tauri/ui/commands/use-command-overlay.js";
import type {
  CommandDefinition,
  ShortcutSpec,
} from "@machdoch/media-studio/tauri/ui/commands/command-types.js";
import {
  CHECK_FOR_UPDATES_EVENT,
  useDesktopUpdate,
} from "./update/use-desktop-update";
import { UpdateDialog } from "./update/update-dialog";
import { useRemoteUpdateRequests } from "./update/use-remote-update-requests";
import { UpdateStatus } from "./update/update-status";
import { speechRuntime, speechAssetUrl } from "./speech-runtime";
import { useAppControlBridge } from "./app-control/use-app-control-bridge";
import { useAppShellControl } from "./app-shell/use-app-shell-control";
import { useChatViewControl } from "./app-shell/use-chat-view-control";
import { AppControlViewMarker } from "./app-shell/app-control-view-marker";
import { QuickChatButton } from "./quick-chat/quick-chat-button";
import { QuickChatPanel } from "./quick-chat/quick-chat-panel";
import { InstallStep } from "./install/install-step";
import type { IntegrationRequest } from "./mcp-management/integration-deep-link";
import { useIntegrationDeepLinks } from "./mcp-management/use-integration-deep-links";

const SettingsDialog = lazy(async () => {
  const module = await import("./chat-session/components/settings-dialog");

  return {
    default: module.SettingsDialog,
  };
});

const OnboardingWizard = lazy(async () => {
  const module = await import("./chat-session/components/onboarding-wizard");

  return {
    default: module.OnboardingWizard,
  };
});

const FilePreviewDialog = lazy(async () => {
  const module = await import("@machdoch/client-ui/file-preview/dialog");

  return { default: module.FilePreviewDialog };
});

const RalphApp = lazy(async () => {
  const module = await import("./ralph/ralph-app");

  return { default: module.RalphApp };
});

const MediaStudio = lazy(async () => {
  const module =
    await import("@machdoch/media-studio/tauri/ui/media/media-studio.js");

  return { default: module.MediaStudio };
});

const TextToSpeechStudio = lazy(async () => {
  const module = await import("@machdoch/text-to-speech");
  return { default: module.TextToSpeechStudio };
});

const InstructionManager = lazy(async () => {
  const module = await import("./instruction-management/instruction-manager");
  return { default: module.InstructionManager };
});

const McpManager = lazy(async () => {
  const module = await import("./mcp-management/mcp-manager");
  return { default: module.McpManager };
});

const WorkspaceManager = lazy(async () => {
  const module = await import("./workspace-management/workspace-manager");
  return { default: module.WorkspaceManager };
});

const appLoadingFallback = (
  <LoadingState label="Loading…" className="h-full bg-slate-950" />
);

const retryAppShellStorageOperation = async <T,>(
  operation: () => Promise<T>,
): Promise<T> => {
  const delays = [0, 100, 400] as const;
  let lastError: unknown;

  for (const delay of delays) {
    if (delay > 0) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
    }

    try {
      return await operation();
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
};

const isTestEnvironment = (): boolean => {
  return typeof process !== "undefined" && process.env.NODE_ENV === "test";
};

export const ChatSession = (): JSX.Element => {
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const controller = useChatSessionController({
    fileDropTarget: "active-session",
    settingsSurfaceOpen: onboardingOpen,
  });
  const appearance = useAppearanceSettings();
  const chatZoom = useChatZoom();
  const [appShellState, setAppShellState] = useState<AppShellState>(
    DEFAULT_APP_SHELL_STATE,
  );
  const [appShellLoaded, setAppShellLoaded] = useState(false);
  const [appShellLoadError, setAppShellLoadError] = useState<string | null>(
    null,
  );
  const [appShellLoadAttempt, setAppShellLoadAttempt] = useState(0);
  const [chatCompletedSinceView, setChatCompletedSinceView] = useState(false);
  const [schedulerOpen, setSchedulerOpen] = useState(false);
  const [cloudServerOpen, setCloudServerOpen] = useState(false);
  const schedulerGranted = useEntitlement("scheduler") === true;
  const openPlan = (): void => {
    setSchedulerOpen(false);
    setCloudServerOpen(false);
    controller.openPlanSettings();
  };
  const [quickChatOpen, setQuickChatOpen] = useState(false);
  const [pendingMediaRunId, setPendingMediaRunId] = useState<string | null>(
    null,
  );
  const [pendingMediaSection, setPendingMediaSection] = useState<
    "generate" | "library" | null
  >(null);
  const [pendingMediaAssetId, setPendingMediaAssetId] = useState<string | null>(
    null,
  );
  const [pendingMediaImportPath, setPendingMediaImportPath] = useState<
    string | null
  >(null);
  const [pendingMediaDraftPrompt, setPendingMediaDraftPrompt] = useState<
    string | null
  >(null);
  const [instructionDraftDirty, setInstructionDraftDirty] = useState(false);
  const [mcpDraftDirty, setMcpDraftDirty] = useState(false);
  const [integrationRequest, setIntegrationRequest] =
    useState<IntegrationRequest | null>(null);
  const [workspaceDraftDirty, setWorkspaceDraftDirty] = useState(false);
  const sessionSearchInputRef = useRef<HTMLInputElement | null>(null);
  const isMobile = useIsMobile(1101);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const previousChatOperationIdsRef = useRef<Set<string>>(new Set());
  const appShellInteractionRevisionRef = useRef(0);
  const appShellSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const fileManagerDrainRef = useRef<Promise<void>>(Promise.resolve());
  const appShellStateRef = useRef(appShellState);
  appShellStateRef.current = appShellState;
  const activeApp = appShellState.activeApp;
  const unsavedChangesMessage =
    activeApp === "instructions" && instructionDraftDirty
      ? "Discard unsaved instruction changes?"
      : activeApp === "mcp" && mcpDraftDirty
        ? "Discard unsaved MCP changes?"
        : activeApp === "workspaces" && workspaceDraftDirty
          ? "Discard unsaved workspace changes?"
          : null;
  useUnsavedChangesGuard(unsavedChangesMessage);
  const schedulerWorkspaceSignature = controller.sidebar.sessionProjectFacets
    .flatMap((project) => (project.path ? [project.path] : []))
    .sort((left, right) => left.localeCompare(right))
    .join("\u0000");
  const schedulerWorkspaceRoots = useMemo(
    () => schedulerWorkspaceSignature.split("\u0000").filter(Boolean),
    [schedulerWorkspaceSignature],
  );
  const ralphActivity = useRalphActivity(activeApp);
  const mediaActivity = useMediaActivity(activeApp);
  const schedulerActivity = useSchedulerActivity(
    schedulerWorkspaceRoots,
    schedulerOpen,
  );
  useMediaShutdownGuard();
  useCommandOverlay({
    open: onboardingOpen && !controller.catalogOpen,
    id: "onboarding",
    kind: "modal",
    allowGlobalCommands: ["app.palette.toggle"],
  });
  useCommandOverlay({
    open: controller.voiceInputOverlay.visible,
    id: "voice-input",
    kind: "modal",
  });

  const chatRunning = controller.chatViewOperationIds.length > 0;
  const chatActivity = toAppActivityState(chatRunning, chatCompletedSinceView);
  const updater = useDesktopUpdate({
    flush: controller.flushPersistence,
  });
  useRemoteUpdateRequests();

  useEffect(() => {
    const closeSettings = () => controller.setCatalogOpen(false);
    window.addEventListener(CHECK_FOR_UPDATES_EVENT, closeSettings);
    return () =>
      window.removeEventListener(CHECK_FOR_UPDATES_EVENT, closeSettings);
  }, [controller.setCatalogOpen]);

  useEffect(() => {
    let cancelled = false;
    const interactionRevision = appShellInteractionRevisionRef.current;
    setAppShellLoadError(null);

    void retryAppShellStorageOperation(loadAppShellState)
      .then((state) => {
        if (
          !cancelled &&
          appShellInteractionRevisionRef.current === interactionRevision
        ) {
          appShellStateRef.current = state;
          setAppShellState(state);
          setAppShellLoaded(true);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error("Failed to load app shell state", error);
          setAppShellLoadError(
            "The saved app layout could not be loaded. Retry before continuing so it is not overwritten.",
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [appShellLoadAttempt]);

  useEffect(() => {
    if (!appShellLoaded) {
      return;
    }

    const save = appShellSaveQueueRef.current
      .catch(() => undefined)
      .then(() =>
        retryAppShellStorageOperation(() => saveAppShellState(appShellState)),
      )
      .catch((error: unknown) => {
        console.error("Failed to persist app shell state", error);
      });
    appShellSaveQueueRef.current = save;
  }, [appShellLoaded, appShellState]);

  useEffect(() => {
    return () => {
      if (appShellLoaded) {
        void retryAppShellStorageOperation(() =>
          saveAppShellState(appShellStateRef.current),
        ).catch((error: unknown) => {
          console.error("Failed to flush app shell state", error);
        });
      }
    };
  }, [appShellLoaded]);

  const selectApp = useCallback(
    (nextApp: MainAppId): boolean => {
      if (
        nextApp !== activeApp &&
        unsavedChangesMessage &&
        !window.confirm(unsavedChangesMessage)
      ) {
        return false;
      }
      if (activeApp === "instructions") setInstructionDraftDirty(false);
      if (activeApp === "mcp") setMcpDraftDirty(false);
      if (activeApp === "workspaces") setWorkspaceDraftDirty(false);
      appShellInteractionRevisionRef.current += 1;
      setAppShellState((current) => ({
        version: 1,
        activeApp: nextApp,
        lastViewedAt: {
          ...current.lastViewedAt,
          [nextApp]: Date.now(),
        },
      }));
      return true;
    },
    [activeApp, unsavedChangesMessage],
  );

  useIntegrationDeepLinks((request) => {
    if (selectApp("mcp")) setIntegrationRequest(request);
  });
  useAppControlBridge();
  useAppShellControl({
    activeApp,
    unsavedChangesMessage,
    settingsSection: controller.catalogOpen
      ? controller.settingsDialog.settingsSection
      : null,
    schedulerOpen,
    onSelectApp: selectApp,
    onOpenSettings: (section) => {
      controller.settingsDialog.onSettingsSectionChange(section);
      controller.setCatalogOpen(true);
    },
    onOpenScheduler: () => setSchedulerOpen(true),
  });
  useChatViewControl({
    enabled: activeApp === "chat",
    activeSession: controller.header.activeSession,
    sessions: controller.sidebar.filteredSessions,
    onActivateSession: controller.sidebar.onActivateSession,
    onCreateSession: controller.sidebar.onCreateSession,
    onDraftChange: controller.composer.onDraftChange,
  });
  const quickChatRunning = controller.quickTask.status === "running";
  const latestQuickChatReplyId =
    controller.quickTask.visibleMessages
      .filter(
        (message) =>
          message.role === "agent" && message.source?.kind === "execution",
      )
      .at(-1)?.id ?? null;
  const [seenQuickChatReplyId, setSeenQuickChatReplyId] = useState(
    latestQuickChatReplyId,
  );
  const quickChatVisible =
    quickChatOpen ||
    (activeApp === "chat" &&
      controller.quickTask.session?.id === controller.header.activeSession.id);
  useEffect(() => {
    if (quickChatVisible) setSeenQuickChatReplyId(latestQuickChatReplyId);
  }, [latestQuickChatReplyId, quickChatVisible]);
  const quickChatUnread =
    !quickChatVisible &&
    latestQuickChatReplyId !== null &&
    latestQuickChatReplyId !== seenQuickChatReplyId;
  const [quickChatFocusRequest, setQuickChatFocusRequest] = useState(0);
  const quickChatOpenRef = useRef(quickChatOpen);
  quickChatOpenRef.current = quickChatOpen;
  const toggleQuickChatFromShortcut = useCallback((): void => {
    if (!quickChatOpenRef.current) {
      setQuickChatOpen(true);
      return;
    }
    const panel = document.querySelector(".app-quick-chat-panel");
    if (panel?.contains(document.activeElement)) setQuickChatOpen(false);
    else setQuickChatFocusRequest((request) => request + 1);
  }, []);
  const openQuickChatInChat = (): void => {
    const quickSessionId = controller.quickTask.session?.id;
    if (!quickSessionId || !selectApp("chat")) return;
    controller.sidebar.onActivateSession(quickSessionId);
    setQuickChatOpen(false);
  };
  useEffect(() => {
    if (!isTauri() || getCurrentShellWindowLabel() !== "main") return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen(OPEN_QUICK_CHAT_EVENT, () => {
      setQuickChatOpen(true);
      setQuickChatFocusRequest((request) => request + 1);
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      })
      .catch((error: unknown) =>
        console.error("Failed to listen for Quick Chat requests", error),
      );
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);
  const openPlanRef = useRef(openPlan);
  openPlanRef.current = openPlan;
  useEffect(() => {
    if (!isTauri() || getCurrentShellWindowLabel() !== "main") return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen(OPEN_PLAN_EVENT, () => openPlanRef.current())
      .then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      })
      .catch((error: unknown) =>
        console.error("Failed to listen for plan requests", error),
      );
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  const [pendingSpeechProjectId, setPendingSpeechProjectId] = useState<
    string | null
  >(null);
  const speechProjectOpened = useCallback(
    () => setPendingSpeechProjectId(null),
    [],
  );
  useEffect(() => {
    const open = (event: Event): void => {
      const id = (event as CustomEvent<{ id?: unknown }>).detail?.id;
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(id)) return;
      if (selectApp("tts")) setPendingSpeechProjectId(id);
    };
    window.addEventListener("machdoch:open-speech-project", open);
    return () =>
      window.removeEventListener("machdoch:open-speech-project", open);
  }, [selectApp]);
  const fileManagerStateRef = useRef({
    controller: controller.fileManager,
    selectApp,
  });
  fileManagerStateRef.current = {
    controller: controller.fileManager,
    selectApp,
  };

  useEffect(() => {
    if (!appShellLoaded || !controller.hasHydrated || !controller.isDesktop) {
      return;
    }

    let disposed = false;
    let unsubscribe: (() => void) | null = null;

    const routeInvocation = async (
      invocation: FileManagerInvocation,
    ): Promise<void> => {
      const fileManager = fileManagerStateRef.current.controller;
      const route = await resolveFileManagerInvocation(
        invocation,
        fileManager.knownWorkspaceRoots,
      );

      if (disposed) {
        return;
      }

      await fileManager.onRoute(route);

      if (!disposed) {
        fileManagerStateRef.current.selectApp(
          route.destination === "chat" ? "chat" : "workspaces",
        );
      }
    };

    const drainInvocations = (): void => {
      fileManagerDrainRef.current = fileManagerDrainRef.current
        .catch(() => undefined)
        .then(async () => {
          const invocations = await takeFileManagerInvocations();

          for (const invocation of invocations) {
            if (disposed) {
              return;
            }
            await routeInvocation(invocation);
          }
        })
        .catch((error: unknown) => {
          console.error("Failed to open the file-manager selection", error);
        });
    };

    void subscribeToFileManagerInvocations(drainInvocations)
      .then((stopListening) => {
        if (disposed) {
          stopListening();
          return;
        }
        unsubscribe = stopListening;
        drainInvocations();
      })
      .catch((error: unknown) => {
        console.error("Failed to listen for file-manager selections", error);
      });

    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [appShellLoaded, controller.hasHydrated, controller.isDesktop]);

  const shellCommandStateRef = useRef({
    activeApp,
    chatZoom,
    controller,
    selectApp,
    toggleQuickChatFromShortcut,
  });
  shellCommandStateRef.current = {
    activeApp,
    chatZoom,
    controller,
    selectApp,
    toggleQuickChatFromShortcut,
  };
  const shellCommands = useMemo<readonly CommandDefinition[]>(() => {
    const state = () => shellCommandStateRef.current;
    const viewCommands: Array<{
      id: keyof typeof import("@machdoch/media-studio/tauri/ui/commands/command-defaults.js").DEFAULT_COMMAND_SHORTCUTS;
      app: MainAppId;
      title: string;
    }> = [
      { id: "app.view.chat", app: "chat", title: "Open Chat" },
      { id: "app.view.ralph", app: "ralph", title: "Open Ralph" },
      { id: "app.view.media", app: "media", title: "Open Media Studio" },
      { id: "app.view.tts", app: "tts", title: "Open Text to Speech" },
      {
        id: "app.view.instructions",
        app: "instructions",
        title: "Open Instructions",
      },
      { id: "app.view.mcp", app: "mcp", title: "Open MCP servers" },
      {
        id: "app.view.workspaces",
        app: "workspaces",
        title: "Open Workspace Management",
      },
    ];
    const disabled = (reason: string) => ({
      state: "disabled" as const,
      reason,
    });
    const enabled = { state: "enabled" as const };
    const chatZoomShortcut = (
      id:
        | "chat.zoom.in"
        | "chat.zoom.in-alternate"
        | "chat.zoom.out"
        | "chat.zoom.reset",
    ): ShortcutSpec => ({
      chord: getDefaultCommandShortcut(id),
      runtimes: ["tauri"],
      allowRepeat: true,
      allowIn: ["document", "text-entry", "interactive-control"],
    });
    return [
      {
        id: "app.settings.open",
        title: "Open Settings",
        group: "Navigation",
        keywords: ["preferences", "configuration"],
        scope: { kind: "global", ownerId: "app" },
        shortcuts: [
          {
            chord: getDefaultCommandShortcut("app.settings.open"),
            runtimes: ["tauri"],
          },
        ],
        palette: "visible",
        overlayPolicy: "replace-non-modal",
        execute: () => state().controller.openProviderSettings(),
      },
      {
        id: "app.quick-chat.toggle",
        title: "Toggle Quick Chat",
        group: "Navigation",
        keywords: ["assistant", "ask"],
        scope: { kind: "global", ownerId: "app" },
        shortcuts: [
          {
            chord: getDefaultCommandShortcut("app.quick-chat.toggle"),
            runtimes: ["tauri"],
            allowIn: [
              "document",
              "text-entry",
              "interactive-control",
              "command-surface",
            ],
          },
        ],
        palette: "visible",
        order: 5,
        overlayPolicy: "replace-non-modal",
        execute: () => state().toggleQuickChatFromShortcut(),
      },
      ...viewCommands.map(
        ({ id, app, title }, order): CommandDefinition => ({
          id,
          title,
          group: "Navigation",
          scope: { kind: "global", ownerId: "app" },
          shortcuts: [
            {
              chord: getDefaultCommandShortcut(id),
              runtimes: ["tauri"],
            },
          ],
          palette: "visible",
          order: order + 10,
          current: () => state().activeApp === app,
          overlayPolicy: "replace-non-modal",
          execute: () =>
            state().selectApp(app) ? { type: "close" } : { type: "cancelled" },
        }),
      ),
      {
        id: "app.scheduler.open",
        title: "Open Smart Scheduler",
        group: "Navigation",
        keywords: ["scheduled prompts", "jobs"],
        scope: { kind: "global", ownerId: "app" },
        palette: "visible",
        order: 20,
        overlayPolicy: "replace-non-modal",
        execute: () => setSchedulerOpen(true),
      },
      {
        id: "app.cloud.open",
        title: "Open machdoch.cloud",
        group: "Navigation",
        keywords: ["fleet", "enrollment", "managed host"],
        scope: { kind: "global", ownerId: "app" },
        palette: "visible",
        order: 21,
        overlayPolicy: "replace-non-modal",
        execute: () => setCloudServerOpen(true),
      },
      {
        id: "chat.session.new",
        title: "New session",
        group: "Chat",
        keywords: ["conversation", "task"],
        scope: { kind: "view", ownerId: "chat" },
        shortcuts: [
          {
            chord: getDefaultCommandShortcut("chat.session.new"),
            runtimes: ["tauri"],
            allowIn: [
              "document",
              "text-entry",
              "interactive-control",
              "command-surface",
            ],
          },
        ],
        palette: "visible",
        execute: () => state().controller.sidebar.onCreateSession(),
      },
      {
        id: "chat.sessions.search",
        title: "Search sessions",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        shortcuts: [
          {
            chord: getDefaultCommandShortcut("chat.sessions.search"),
            runtimes: ["tauri"],
            allowIn: [
              "document",
              "text-entry",
              "interactive-control",
              "command-surface",
            ],
          },
        ],
        palette: "visible",
        execute: () => {
          setSessionsOpen(true);
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              sessionSearchInputRef.current?.focus({ preventScroll: true });
            });
          });
        },
      },
      {
        id: "chat.zoom.in",
        title: "Zoom in chat",
        group: "Chat",
        keywords: ["larger text", "font size"],
        scope: { kind: "view", ownerId: "chat" },
        shortcuts: [
          chatZoomShortcut("chat.zoom.in"),
          chatZoomShortcut("chat.zoom.in-alternate"),
        ],
        palette: "visible",
        availability: () =>
          state().chatZoom.zoomPercent < MAX_CHAT_ZOOM_PERCENT
            ? enabled
            : disabled("Chat is at maximum zoom"),
        execute: () => {
          const { chatZoom } = state();
          chatZoom.onZoomPercentChange(
            stepChatZoomPercent(chatZoom.zoomPercent, 1),
          );
        },
      },
      {
        id: "chat.zoom.out",
        title: "Zoom out chat",
        group: "Chat",
        keywords: ["smaller text", "font size"],
        scope: { kind: "view", ownerId: "chat" },
        shortcuts: [chatZoomShortcut("chat.zoom.out")],
        palette: "visible",
        availability: () =>
          state().chatZoom.zoomPercent > MIN_CHAT_ZOOM_PERCENT
            ? enabled
            : disabled("Chat is at minimum zoom"),
        execute: () => {
          const { chatZoom } = state();
          chatZoom.onZoomPercentChange(
            stepChatZoomPercent(chatZoom.zoomPercent, -1),
          );
        },
      },
      {
        id: "chat.zoom.reset",
        title: "Reset chat zoom",
        group: "Chat",
        keywords: ["actual size", "font size"],
        scope: { kind: "view", ownerId: "chat" },
        shortcuts: [chatZoomShortcut("chat.zoom.reset")],
        palette: "visible",
        availability: () =>
          state().chatZoom.zoomPercent !== DEFAULT_CHAT_ZOOM_PERCENT
            ? enabled
            : disabled("Chat is already at 100%"),
        execute: () =>
          state().chatZoom.onZoomPercentChange(DEFAULT_CHAT_ZOOM_PERCENT),
      },
      {
        id: "chat.session.open",
        title: "Open session",
        group: "Chat",
        keywords: ["switch conversation"],
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          state().controller.sidebar.filteredSessions.length > 0
            ? enabled
            : disabled("No sessions match the current filters"),
        children: () => ({
          id: "chat-session-open",
          title: "Open session",
          searchPlaceholder: "Choose session",
          groups: [
            {
              id: "sessions",
              items: state().controller.sidebar.filteredSessions.map(
                (session) => ({
                  id: session.id,
                  title: getSessionTitle(session),
                  keywords: [session.workspace ?? "", ...session.tags].filter(
                    Boolean,
                  ),
                  current:
                    session.id === state().controller.sidebar.activeSessionId,
                  execute: () =>
                    state().controller.sidebar.onActivateSession(session.id),
                }),
              ),
            },
          ],
        }),
      },
      {
        id: "chat.session.pin",
        title: "Pin active session",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () => {
          const current = state().controller;
          if (typeof current.header.activeSession.pinnedAt === "number")
            return { state: "hidden" };
          return current.header.canPinSession
            ? enabled
            : disabled("This session cannot be pinned");
        },
        execute: () => state().controller.header.onTogglePinnedSession(),
      },
      {
        id: "chat.session.unpin",
        title: "Unpin active session",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () => {
          const current = state().controller;
          if (typeof current.header.activeSession.pinnedAt !== "number")
            return { state: "hidden" };
          return current.header.canPinSession
            ? enabled
            : disabled("This session cannot be unpinned");
        },
        execute: () => state().controller.header.onTogglePinnedSession(),
      },
      {
        id: "chat.session.duplicate",
        title: "Duplicate active session",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          state().controller.header.canBranchSession
            ? enabled
            : disabled("This session cannot be duplicated"),
        execute: () => {
          const current = state().controller;
          return current.sidebar.onDuplicateSession(
            current.header.activeSession.id,
          );
        },
      },
      {
        id: "chat.session.branch",
        title: "Branch active session",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          state().controller.header.canBranchSession
            ? enabled
            : disabled("This session cannot be branched"),
        execute: () => state().controller.header.onBranchSession(),
      },
      {
        id: "chat.session.history.clear",
        title: "Clear Quick Chat history",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          !state().controller.header.showClearSessionHistory
            ? { state: "hidden" }
            : state().controller.header.canClearSessionHistory
              ? enabled
              : disabled("Quick Chat history is already empty"),
        execute: () => state().controller.header.onClearSessionHistory(),
      },
      {
        id: "chat.session.archive",
        title: "Archive active session",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          canArchiveSession(state().controller.header.activeSession)
            ? enabled
            : disabled("This session cannot be archived"),
        execute: () => {
          const current = state().controller;
          return current.sidebar.onArchiveSession(
            current.header.activeSession.id,
          );
        },
      },
      {
        id: "chat.session.rename",
        title: "Rename active session",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          state().controller.header.canRenameSession
            ? enabled
            : disabled("This session cannot be renamed"),
        execute: () => {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              state().controller.header.onStartRename();
            });
          });
        },
      },
      {
        id: "chat.session.tags.edit",
        title: "Edit session tags",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          state().controller.header.canEditSessionMetadata
            ? enabled
            : disabled("This session's tags cannot be edited"),
        execute: () => {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              const input = document.querySelector<HTMLInputElement>(
                'input[aria-label="Session tags"]',
              );
              input?.focus({ preventScroll: true });
              input?.select();
            });
          });
        },
      },
      {
        id: "chat.session.delete",
        title: "Delete active session",
        group: "Chat",
        scope: { kind: "view", ownerId: "chat" },
        palette: "visible",
        availability: () =>
          state().controller.header.canDeleteSession
            ? enabled
            : disabled("This session cannot be deleted"),
        execute: () => {
          const current = state().controller;
          if (
            !window.confirm(`Delete “${current.header.currentSessionTitle}”?`)
          ) {
            return { type: "cancelled" };
          }
          current.header.onDeleteSession();
          return { type: "close" };
        },
      },
    ];
  }, []);

  useEffect(() => {
    if (activeApp === "chat") {
      setChatCompletedSinceView(false);
    }
  }, [activeApp]);

  useEffect(() => {
    const activeOperationIds = new Set(controller.chatViewOperationIds);
    const completedOperationIds = getCompletedOperationIds(
      previousChatOperationIdsRef.current,
      activeOperationIds,
    );

    if (completedOperationIds.length > 0 && activeApp !== "chat") {
      setChatCompletedSinceView(true);
    }

    previousChatOperationIdsRef.current = activeOperationIds;
  }, [activeApp, controller.chatViewOperationIds]);

  useEffect(() => {
    if (isTestEnvironment()) {
      return;
    }

    let cancelled = false;

    void loadOnboardingState().then((state) => {
      if (cancelled) {
        return;
      }

      setOnboardingOpen(!state?.completedAt && !state?.skippedAt);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (isTestEnvironment()) {
      return;
    }

    void Promise.all(
      schedulerWorkspaceRoots.map((workspaceRoot) =>
        listSchedulerJobs(workspaceRoot).catch((error) => {
          console.error(
            `Failed to register Smart Scheduler workspace ${workspaceRoot}`,
            error,
          );
        }),
      ),
    ).then((results) => {
      if (schedulerGranted && results.some((result) => result?.jobs.length)) {
        void ensurePersistentSchedulerService(null).catch((error) => {
          console.error(
            "Persistent Smart Scheduler service failed to start",
            error,
          );
        });
      }
    });
  }, [schedulerGranted, schedulerWorkspaceRoots]);

  const workspaceChatBridges = useWorkspaceChatBridges(
    controller.composer.activeSession.workspace,
    controller.composer.activeSession.messages,
    controller.workspaceChat,
    () => selectApp("chat"),
  );

  useEffect(
    () => onOpenWorkspaceSection(() => selectApp("workspaces")),
    [selectApp],
  );
  useEffect(() => onRalphRunRequest(() => selectApp("ralph")), [selectApp]);

  useEffect(() => {
    if (isTestEnvironment()) {
      return;
    }

    const activeWorkspace = controller.composer.activeSession.workspace?.trim();

    if (!activeWorkspace || !schedulerGranted) {
      return;
    }

    let stopped = false;
    let running = false;

    const tick = async (): Promise<void> => {
      if (stopped || running) {
        return;
      }

      running = true;

      try {
        await syncScheduledPrompts(activeWorkspace);
        const jobs = await listSchedulerJobs(activeWorkspace);

        if (jobs.jobs.length === 0) {
          return;
        }

        await ensurePersistentSchedulerService(activeWorkspace);
        await pollAllSchedulerWorkspaces(activeWorkspace);
      } catch (error) {
        console.error("Smart Scheduler tick failed", error);
      } finally {
        running = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void tick();
    }, 5_000);
    const intervalTimer = window.setInterval(() => {
      void tick();
    }, 60_000);

    return () => {
      stopped = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, [controller.composer.activeSession.workspace, schedulerGranted]);

  const closeOnboarding = async (skipped: boolean): Promise<void> => {
    const timestamp = Date.now();

    try {
      await controller.flushPersistence();
      await retryAppShellStorageOperation(() =>
        saveOnboardingState({
          version: 1,
          completedAt: timestamp,
          ...(skipped ? { skippedAt: timestamp } : {}),
        }),
      );
      setOnboardingOpen(false);
    } catch (error) {
      console.error("Failed to persist onboarding completion", error);
      throw error;
    }
  };

  if (!appShellLoaded || !controller.hasHydrated) {
    return (
      <div className="grid h-screen w-full place-items-center bg-slate-950 px-6 text-slate-100">
        <div className="grid max-w-md gap-4 text-center">
          <p className="text-sm text-slate-400">
            {appShellLoadError ?? "Loading your workspace layout..."}
          </p>
          {appShellLoadError ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setAppShellLoadAttempt((attempt) => attempt + 1)}
            >
              Retry
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <CommandProvider activeView={activeApp} commands={shellCommands}>
      <FindInView activeView={activeApp} />
      <Dialog
        open={controller.catalogOpen}
        onOpenChange={controller.setCatalogOpen}
        commandOverlayId="settings-dialog"
        commandOverlayAllowGlobalCommands={["app.palette.toggle"]}
      >
        <ApplicationShell
          className="app-shell rounded-xl border border-slate-800 antialiased"
          topbar={
            <ShellTitlebar
              {...controller.titlebar}
              onUpgrade={openPlan}
              updateStatus={<UpdateStatus updater={updater} />}
              downloads={<MediaDownloadCenter />}
              quickChat={
                controller.isDesktop && !controller.hasAnyProvider ? null : (
                  <QuickChatButton
                    open={quickChatOpen}
                    running={quickChatRunning}
                    unread={quickChatUnread}
                    onToggle={() => setQuickChatOpen((open) => !open)}
                  />
                )
              }
            />
          }
          navigation={
            <AppRail
              activeApp={activeApp}
              chatActivity={chatActivity}
              ralphActivity={ralphActivity}
              mediaActivity={mediaActivity}
              schedulerActivity={schedulerActivity}
              onSelectApp={selectApp}
              onOpenScheduler={() => setSchedulerOpen(true)}
              onOpenCloudServer={() => setCloudServerOpen(true)}
              onOpenSettings={controller.openProviderSettings}
            />
          }
          overlays={
            <>
              <FileDropOverlay
                active={controller.fileDrop.isActive}
                label="Attach to task"
              />

              <InstallStep blocked={onboardingOpen || controller.catalogOpen} />

              {onboardingOpen && !controller.catalogOpen ? (
                <Suspense
                  fallback={
                    <div
                      role="status"
                      aria-live="polite"
                      className="absolute inset-0 z-70 grid place-items-center bg-slate-950/92 text-sm text-slate-400 backdrop-blur-xl"
                    >
                      Preparing settings…
                    </div>
                  }
                >
                  <OnboardingWizard
                    activeSession={controller.composer.activeSession}
                    chooserProviders={controller.composer.chooserProviders}
                    hasAnyProvider={controller.hasAnyProvider}
                    effectiveWorkspaceMode={
                      controller.settingsDialog.effectiveWorkspaceMode
                    }
                    isUiControlAvailable={
                      controller.composer.isUiControlAvailable
                    }
                    uiControlDescription={
                      controller.composer.uiControlDescription
                    }
                    settingsSection={controller.settingsDialog.settingsSection}
                    onSettingsSectionChange={
                      controller.settingsDialog.onSettingsSectionChange
                    }
                    providerSetup={controller.settingsDialog.providerSetup}
                    webSearchSetup={controller.settingsDialog.webSearchSetup}
                    agentLimitsSetup={
                      controller.settingsDialog.agentLimitsSetup
                    }
                    appearanceSetup={appearance}
                    memorySetup={controller.settingsDialog.memorySetup}
                    desktopSetup={controller.settingsDialog.desktopSetup}
                    workspaceRunSetup={
                      controller.settingsDialog.workspaceRunSetup
                    }
                    voiceSetup={controller.settingsDialog.voiceSetup}
                    onSelectFolder={controller.composer.onSelectFolder}
                    onSessionModelSelection={
                      controller.composer.onSessionModelSelection
                    }
                    onSessionModeSelection={
                      controller.composer.onSessionModeSelection
                    }
                    onUiControlEnabledChange={
                      controller.composer.onUiControlEnabledChange
                    }
                    onFinish={() => {
                      return closeOnboarding(false);
                    }}
                    onSkip={() => {
                      return closeOnboarding(true);
                    }}
                  />
                </Suspense>
              ) : null}

              {controller.voiceInputOverlay.visible ? (
                <div className="absolute inset-0 z-50 overflow-hidden bg-slate-950/96 backdrop-blur-xl">
                  <UpgradeGate
                    entitlement="voice"
                    onUpgrade={() => {
                      controller.voiceInputOverlay.onCancel();
                      openPlan();
                    }}
                    className="h-full"
                  >
                    <VoiceInputOverlay
                      title="Voice input"
                      starting={controller.voiceInputOverlay.starting}
                      recording={controller.voiceInputOverlay.recording}
                      transcribing={controller.voiceInputOverlay.transcribing}
                      level={controller.voiceInputOverlay.level}
                      statusText={controller.voiceInputOverlay.statusText}
                      statusTone={controller.voiceInputOverlay.statusTone}
                      primaryActionDisabled={
                        controller.voiceInputOverlay.starting ||
                        controller.voiceInputOverlay.transcribing
                      }
                      onPrimaryAction={controller.voiceInputOverlay.onAction}
                      onCancel={controller.voiceInputOverlay.onCancel}
                      className="rounded-xl border border-slate-800/70 bg-slate-950/96"
                      headerClassName="px-8"
                    />
                  </UpgradeGate>
                </div>
              ) : null}
            </>
          }
        >
          {activeApp === "chat" ? (
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
              {isMobile ? (
                <Sheet open={sessionsOpen} onOpenChange={setSessionsOpen}>
                  <SheetContent
                    side="left"
                    showCloseButton={false}
                    aria-describedby={undefined}
                    className="app-session-drawer w-[min(24rem,100dvw)] max-w-full gap-0 border-slate-800 bg-slate-950 p-0"
                  >
                    <SheetTitle className="sr-only">Sessions</SheetTitle>
                    <SessionsSidebar
                      {...controller.sidebar}
                      searchInputRef={sessionSearchInputRef}
                      onClose={() => setSessionsOpen(false)}
                      onActivateSession={(sessionId) => {
                        controller.sidebar.onActivateSession(sessionId);
                        setSessionsOpen(false);
                      }}
                      onCreateSession={() => {
                        controller.sidebar.onCreateSession();
                        setSessionsOpen(false);
                      }}
                    />
                  </SheetContent>
                </Sheet>
              ) : (
                <SessionsSidebar
                  {...controller.sidebar}
                  searchInputRef={sessionSearchInputRef}
                />
              )}

              {controller.isDesktop && !controller.hasAnyProvider ? (
                <ProviderEmptyState
                  onOpenSettings={controller.openProviderSettings}
                />
              ) : (
                <WorkspaceChatDock
                  key={controller.composer.activeSession.workspace ?? ""}
                  workspaceRoot={
                    controller.composer.activeSession.workspace?.trim() || null
                  }
                  {...workspaceChatBridges}
                >
                  <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
                    <SessionHeader
                      {...controller.header}
                      onOpenSessions={
                        isMobile ? () => setSessionsOpen(true) : undefined
                      }
                      onOpenWorkspaces={() => selectApp("workspaces")}
                    />

                    <div
                      data-find-scope="conversation"
                      className="relative min-h-0 min-w-0 flex-1 overflow-hidden"
                    >
                      <ScrollArea className="h-full min-w-0" type="always">
                        <ZoomableChatContent
                          zoomPercent={chatZoom.zoomPercent}
                          onZoomPercentChange={chatZoom.onZoomPercentChange}
                        >
                          <ConversationFeed
                            key={controller.composer.activeSession.id}
                            {...controller.conversation}
                            showChangedFiles={
                              appearance.settings.showChangedFiles
                            }
                            hideEmptyState={
                              controller.composer.activeSession
                                .specialSession === "pose"
                            }
                            poseScenePreview={
                              controller.composer.activeSession
                                .specialSession === "pose" ? (
                                <PoseScenePreview
                                  key={controller.composer.activeSession.id}
                                  sessionId={
                                    controller.composer.activeSession.id
                                  }
                                  initialScene={
                                    controller.composer.activeSession.poseScene
                                  }
                                  onSceneChange={(scene) =>
                                    controller.updatePoseScene(
                                      controller.composer.activeSession.id,
                                      scene,
                                    )
                                  }
                                />
                              ) : undefined
                            }
                          />
                        </ZoomableChatContent>
                      </ScrollArea>
                      <ScrollToTopButton
                        visible={controller.conversation.showScrollToTopButton}
                        onClick={controller.conversation.onScrollToTop}
                        className="top-4 right-4"
                      />
                      <ScrollToNewestButton
                        visible={
                          controller.conversation.showScrollToNewestButton
                        }
                        onClick={controller.conversation.onScrollToNewest}
                        className="bottom-4 right-4"
                      />
                    </div>

                    <footer className="app-session-footer min-w-0 border-t border-slate-900/80 bg-slate-950/40 px-5 pb-3 pt-2.5 backdrop-blur-xl">
                      <div className="mx-auto w-full max-w-5xl min-w-0">
                        <SessionComposer
                          key={controller.composer.activeSession.id}
                          {...controller.composer}
                          onBrowseMediaAssets={() => {
                            setPendingMediaSection("library");
                            selectApp("media");
                          }}
                          onCreateMediaAsset={(prompt) => {
                            setPendingMediaDraftPrompt(prompt);
                            setPendingMediaSection("generate");
                            selectApp("media");
                          }}
                        />
                      </div>
                    </footer>
                  </main>
                </WorkspaceChatDock>
              )}
            </div>
          ) : null}

          {activeApp === "ralph" ? (
            <div
              data-find-scope="RALPH"
              className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <Suspense fallback={appLoadingFallback}>
                <AppControlViewMarker id="ralph" />
                <RalphApp
                  isActive
                  providerStatuses={controller.titlebar.providerStatuses}
                  onOpenMediaRun={(runId) => {
                    setPendingMediaRunId(runId);
                    selectApp("media");
                  }}
                />
              </Suspense>
            </div>
          ) : null}

          {activeApp === "media" ? (
            <div
              data-find-scope="Media Studio"
              className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <UpgradeGate entitlement="media.studio" onUpgrade={openPlan}>
                <Suspense fallback={appLoadingFallback}>
                  <MediaStudio
                    savedPoseScenes={controller.savedPoseScenes}
                    onRenamePoseScene={controller.renamePoseScene}
                    onOpenPoseChat={(map) => {
                      controller.createPoseChat(map);
                      selectApp("chat");
                    }}
                    providerStatuses={controller.titlebar.providerStatuses}
                    onOpenProviderSettings={controller.openProviderSettings}
                    workspaceRoot={controller.composer.activeSession.workspace}
                    openRunId={pendingMediaRunId}
                    onOpenRunHandled={() => setPendingMediaRunId(null)}
                    openSection={pendingMediaSection}
                    onOpenSectionHandled={() => setPendingMediaSection(null)}
                    openAssetId={pendingMediaAssetId}
                    onOpenAssetHandled={() => setPendingMediaAssetId(null)}
                    importPath={pendingMediaImportPath}
                    onImportPathHandled={() => setPendingMediaImportPath(null)}
                    draftPrompt={pendingMediaDraftPrompt}
                    onDraftPromptHandled={() =>
                      setPendingMediaDraftPrompt(null)
                    }
                  />
                </Suspense>
              </UpgradeGate>
            </div>
          ) : null}

          {activeApp === "tts" ? (
            <div
              data-find-scope="Text to Speech"
              className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <UpgradeGate entitlement="voice" onUpgrade={openPlan}>
                <Suspense fallback={appLoadingFallback}>
                  <AppControlViewMarker id="tts" />
                  <TextToSpeechStudio
                    runtime={speechRuntime}
                    assetUrl={speechAssetUrl}
                    openProjectId={pendingSpeechProjectId}
                    onProjectOpened={speechProjectOpened}
                    onMediaHandoff={(handoff) => {
                      setPendingMediaAssetId(handoff.assetId);
                      setPendingMediaSection("library");
                      selectApp("media");
                    }}
                  />
                </Suspense>
              </UpgradeGate>
            </div>
          ) : null}

          {activeApp === "instructions" ? (
            <div
              data-find-scope="Instructions"
              className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <Suspense fallback={appLoadingFallback}>
                <AppControlViewMarker id="instructions" />
                <InstructionManager
                  setup={controller.instructionManagement}
                  onDirtyChange={setInstructionDraftDirty}
                />
              </Suspense>
            </div>
          ) : null}

          {activeApp === "mcp" ? (
            <div
              data-find-scope="MCP servers"
              className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <Suspense fallback={appLoadingFallback}>
                <AppControlViewMarker id="mcp" />
                <McpManager
                  workspaceRoot={controller.composer.activeSession.workspace}
                  integrationRequest={integrationRequest}
                  onDirtyChange={setMcpDraftDirty}
                />
              </Suspense>
            </div>
          ) : null}

          {activeApp === "workspaces" ? (
            <div
              data-find-scope="Workspace Management"
              className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <Suspense fallback={appLoadingFallback}>
                <WorkspaceManager
                  setup={controller.instructionManagement}
                  workspaceSetup={controller.workspaceManagement}
                  activeWorkspaceRoot={
                    controller.composer.activeSession.workspace
                  }
                  onDirtyChange={setWorkspaceDraftDirty}
                />
              </Suspense>
            </div>
          ) : null}
        </ApplicationShell>

        {controller.catalogOpen ? (
          <Suspense fallback={null}>
            <SettingsDialog
              settingsSection={controller.settingsDialog.settingsSection}
              onSettingsSectionChange={
                controller.settingsDialog.onSettingsSectionChange
              }
              onClose={() => controller.setCatalogOpen(false)}
              providerSetup={controller.settingsDialog.providerSetup}
              webSearchSetup={controller.settingsDialog.webSearchSetup}
              agentLimitsSetup={controller.settingsDialog.agentLimitsSetup}
              appearanceSetup={appearance}
              chatZoomSetup={chatZoom}
              memorySetup={controller.settingsDialog.memorySetup}
              desktopSetup={controller.settingsDialog.desktopSetup}
              workspaceRunSetup={controller.settingsDialog.workspaceRunSetup}
              voiceSetup={controller.settingsDialog.voiceSetup}
            />
          </Suspense>
        ) : null}
      </Dialog>

      <Dialog
        open={cloudServerOpen}
        onOpenChange={setCloudServerOpen}
        commandOverlayId="cloud"
        commandOverlayAllowGlobalCommands={["app.palette.toggle"]}
      >
        <CloudPanel
          workspaceRoot={controller.composer.activeSession.workspace}
          onUpgrade={openPlan}
        />
      </Dialog>

      {schedulerOpen ? (
        <Dialog
          open
          onOpenChange={setSchedulerOpen}
          commandOverlayId="scheduler"
          commandOverlayAllowGlobalCommands={["app.palette.toggle"]}
        >
          <SchedulerPanel
            workspaceRoot={controller.composer.activeSession.workspace}
            onUpgrade={openPlan}
          />
        </Dialog>
      ) : null}

      <ShareMessageDialog {...controller.shareMessageDialog} />
      <AttachmentImagePreviewDialog
        preview={controller.attachmentImagePreview.preview}
        onOpenChange={controller.attachmentImagePreview.onOpenChange}
        onEditMediaAsset={(attachment) => {
          controller.attachmentImagePreview.onOpenChange(false);
          setPendingMediaAssetId(attachment.assetId);
          selectApp("media");
        }}
        onSaveToMediaLibrary={(attachment) => {
          controller.attachmentImagePreview.onOpenChange(false);
          setPendingMediaImportPath(attachment.path);
          selectApp("media");
        }}
      />

      {controller.filePreview.preview ? (
        <Suspense
          fallback={
            <FilePreviewDialogFallback
              preview={controller.filePreview.preview}
              onOpenChange={controller.filePreview.onOpenChange}
              onOpenExternal={controller.filePreview.onOpenExternal}
            />
          }
        >
          <FilePreviewDialog
            preview={controller.filePreview.preview}
            markdownContext={controller.filePreview.markdownContext}
            onOpenChange={controller.filePreview.onOpenChange}
            onOpenExternal={controller.filePreview.onOpenExternal}
          />
        </Suspense>
      ) : null}

      <QuickChatPanel
        open={quickChatOpen}
        onOpenChange={setQuickChatOpen}
        quickTask={controller.quickTask}
        composer={controller.quickTaskComposer}
        focusRequest={quickChatFocusRequest}
        onClearHistory={controller.clearQuickTaskHistory}
        onOpenInChat={openQuickChatInChat}
        onOpenAttachment={(attachment) =>
          controller.conversation.onOpenAttachment(
            attachment,
            controller.quickTask.workspaceRoot,
          )
        }
      />

      {controller.inputNeeded ? (
        <ChatInputNeededDialog {...controller.inputNeeded} />
      ) : null}

      <ChatInterviewDialog {...controller.chatInterview} />
      <UpdateDialog
        updater={updater}
        blocked={onboardingOpen || controller.catalogOpen}
      />
    </CommandProvider>
  );
};
