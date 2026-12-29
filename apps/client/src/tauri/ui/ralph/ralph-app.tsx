import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  LoaderCircle,
  Play,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import {
  createInitialShellState,
  normalizeShellState,
  rememberRecentWorkspace,
  removeRecentWorkspace,
  type ShellPersistedState,
} from "../chat-session.model";
import { getWorkspaceLabel } from "../chat-session/_helpers/session-shell";
import { WorkspacePicker } from "../chat-session/components/workspace-picker";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@machdoch/client-ui/dropdown-menu";
import { Input } from "@machdoch/media-studio/tauri/ui/components/ui/input.js";
import {
  broadcastShellStateChanged,
  DEFAULT_RALPH_SETTINGS,
  loadRalphSettings,
  loadShellState,
  saveRalphSettings,
  subscribeToShellStateChanged,
  updateShellStateAtomically,
  type RalphSettings,
} from "../lib/shell-store";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import {
  getCatalogModelsForProvider,
  getDefaultModelForProvider,
  RUNNABLE_PROVIDER_ORDER,
  type CatalogModel,
  type ProviderModelCatalogSnapshot,
  type RuntimeProvider,
} from "../model-catalog";
import { getProviderLabel } from "@machdoch/product-ui/provider-labels";
import {
  getReasoningModesForProvider,
  normalizeReasoningModeForProvider,
  REASONING_LABELS,
} from "../reasoning-options";
import {
  loadGlobalProviderAvailability,
  loadProviderModelCatalog,
  type ReasoningMode,
  type RuntimeProviderAvailability,
} from "../runtime";
import { subscribeToSettingsImport } from "../settings-transfer";
import { RalphFlowEditor } from "./ralph-flow-editor";
import { RalphOverview } from "./components/ralph-overview";
import { onRalphRunRequest, takeRalphRunRequest } from "./ralph-navigation";
import type { RalphOverviewSelection } from "./ralph-overview-model";
import { useRalphOverview } from "./use-ralph-overview";

interface RuntimeModelPickerProps {
  icon: LucideIcon;
  label: string;
  provider: RuntimeProvider;
  model: string;
  catalog: ProviderModelCatalogSnapshot | null;
  providers: readonly RuntimeProvider[];
  onChange: (provider: RuntimeProvider, model: string) => void;
  dense?: boolean;
}

const isRalphRunnableProvider = (provider: RuntimeProvider): boolean => {
  return RUNNABLE_PROVIDER_ORDER.includes(provider);
};

const getPreferredModelForProvider = (
  provider: RuntimeProvider,
  catalog: ProviderModelCatalogSnapshot | null,
): string => {
  const models = getCatalogModelsForProvider(provider, catalog);
  const defaultModel = getDefaultModelForProvider(provider);

  return models.some((model) => model.id === defaultModel)
    ? defaultModel
    : (models[0]?.id ?? defaultModel);
};

const getModelLabel = (models: CatalogModel[], model: string): string => {
  return models.find((entry) => entry.id === model)?.label ?? model;
};

const loadSharedShellState = async (): Promise<ShellPersistedState> => {
  return normalizeShellState(await loadShellState(createInitialShellState()));
};

const RuntimeModelPicker = ({
  icon: Icon,
  label,
  provider,
  model,
  catalog,
  providers,
  onChange,
  dense = false,
}: RuntimeModelPickerProps): JSX.Element => {
  const models = useMemo(
    () => getCatalogModelsForProvider(provider, catalog),
    [catalog, provider],
  );
  const modelLabel = getModelLabel(models, model);

  if (dense) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-label={`${label} provider and model: ${getProviderLabel(provider)}, ${modelLabel}`}
            className="h-8 w-full min-w-0 justify-between overflow-hidden rounded-lg border-slate-700 bg-slate-950 px-3 text-xs font-medium text-slate-100 shadow-none hover:border-slate-600 hover:bg-slate-900"
          >
            <span className="flex min-w-0 items-center overflow-hidden whitespace-nowrap">
              <Icon
                aria-hidden="true"
                className="mr-1.5 h-3.5 w-3.5 shrink-0 text-slate-500"
              />
              <span className="min-w-0 truncate">
                {getProviderLabel(provider)}
                <span className="px-1.5 text-slate-600">/</span>
                {modelLabel}
              </span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={5}
          className="z-[90] w-72"
        >
          <div className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-slate-500">
            Provider
          </div>
          {providers.map((nextProvider) => {
            const active = nextProvider === provider;

            return (
              <DropdownMenuItem
                key={nextProvider}
                onSelect={() => {
                  onChange(
                    nextProvider,
                    getPreferredModelForProvider(nextProvider, catalog),
                  );
                }}
                className={cn(
                  "flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded px-2 py-1.5 text-xs font-medium outline-none focus:bg-sky-500/15 focus:text-sky-100",
                  active ? "bg-sky-500/10 text-sky-100" : "text-slate-300",
                )}
              >
                <span className="min-w-0 truncate">
                  {getProviderLabel(nextProvider)}
                </span>
                {active ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                ) : null}
              </DropdownMenuItem>
            );
          })}

          <div className="mt-1 border-t border-slate-800 px-2 pb-1 pt-2 text-[11px] font-medium text-slate-500">
            Model
          </div>
          {models.map((entry) => {
            const active = entry.id === model;

            return (
              <DropdownMenuItem
                key={entry.id}
                onSelect={() => onChange(provider, entry.id)}
                className={cn(
                  "flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded px-2 py-1.5 text-xs font-medium outline-none focus:bg-sky-500/15 focus:text-sky-100",
                  active ? "bg-sky-500/10 text-sky-100" : "text-slate-300",
                )}
              >
                <span className="min-w-0 truncate">{entry.label}</span>
                {active ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                ) : null}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <div
      className={cn(
        "grid min-w-0 gap-2",
        dense
          ? "grid-cols-[minmax(6rem,0.65fr)_minmax(10rem,1.35fr)]"
          : "grid-cols-[7rem_minmax(0,1fr)]",
      )}
    >
      <label className="grid min-w-0 gap-1">
        <span className="text-[11px] font-medium text-slate-500">{label}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className={cn(
                "min-w-0 justify-between rounded-lg border-slate-700 bg-slate-950 px-3 font-medium text-slate-100 shadow-none hover:border-slate-600 hover:bg-slate-900",
                dense ? "h-8 text-xs" : "h-9 text-sm",
              )}
            >
              <span className="truncate">{getProviderLabel(provider)}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            sideOffset={5}
            className="z-[90] min-w-[var(--radix-dropdown-menu-trigger-width)]"
          >
            {providers.map((nextProvider) => {
              const active = nextProvider === provider;

              return (
                <DropdownMenuItem
                  key={nextProvider}
                  onSelect={() => {
                    onChange(
                      nextProvider,
                      getPreferredModelForProvider(nextProvider, catalog),
                    );
                  }}
                  className={cn(
                    "flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded px-2 py-1.5 text-xs font-medium outline-none focus:bg-sky-500/15 focus:text-sky-100",
                    active ? "bg-sky-500/10 text-sky-100" : "text-slate-300",
                  )}
                >
                  <span className="min-w-0 truncate">
                    {getProviderLabel(nextProvider)}
                  </span>
                  {active ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                  ) : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </label>

      <label className="grid min-w-0 gap-1">
        <span className="text-[11px] font-medium text-slate-500">Model</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className={cn(
                "min-w-0 justify-between rounded-lg border-slate-700 bg-slate-950 px-3 font-medium text-slate-100 shadow-none hover:border-slate-600 hover:bg-slate-900",
                dense ? "h-8 text-xs" : "h-9 text-sm",
              )}
            >
              <span className="truncate">{modelLabel}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            sideOffset={5}
            className="z-[90] min-w-[var(--radix-dropdown-menu-trigger-width)]"
          >
            {models.map((entry) => {
              const active = entry.id === model;

              return (
                <DropdownMenuItem
                  key={entry.id}
                  onSelect={() => onChange(provider, entry.id)}
                  className={cn(
                    "flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded px-2 py-1.5 text-xs font-medium outline-none focus:bg-sky-500/15 focus:text-sky-100",
                    active ? "bg-sky-500/10 text-sky-100" : "text-slate-300",
                  )}
                >
                  <span className="min-w-0 truncate">{entry.label}</span>
                  {active ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                  ) : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </label>
    </div>
  );
};

export const getConnectedRalphProviderChoices = (
  providerAvailability: readonly RuntimeProviderAvailability[],
  catalog: ProviderModelCatalogSnapshot | null = null,
): RuntimeProvider[] => {
  const providerConfigured = new Map(
    providerAvailability.map((entry) => [entry.provider, entry.configured]),
  );
  const catalogAvailable = new Map(
    (catalog?.providers ?? []).map((entry) => [
      entry.provider,
      entry.available,
    ]),
  );

  return RUNNABLE_PROVIDER_ORDER.filter(
    (provider) =>
      (providerConfigured.get(provider) ?? false) ||
      (catalogAvailable.get(provider) ?? false),
  );
};

export const getRalphProviderChoices = (
  providerAvailability: readonly RuntimeProviderAvailability[],
  catalog: ProviderModelCatalogSnapshot | null = null,
): RuntimeProvider[] => {
  const connectedProviders = getConnectedRalphProviderChoices(
    providerAvailability,
    catalog,
  );

  return connectedProviders.length > 0
    ? connectedProviders
    : [...RUNNABLE_PROVIDER_ORDER];
};

const getPendingRalphProviderChoices = (
  settings: RalphSettings,
): RuntimeProvider[] => {
  const providers = [settings.generationProvider, settings.runProvider].filter(
    isRalphRunnableProvider,
  );

  return providers.length > 0
    ? Array.from(new Set(providers))
    : [...RUNNABLE_PROVIDER_ORDER];
};

const normalizeRalphProviderModel = (
  provider: RuntimeProvider,
  model: string,
): { provider: RuntimeProvider; model: string } => {
  return {
    provider,
    model: model.trim() ? model : getDefaultModelForProvider(provider),
  };
};

export const normalizeRalphRuntimeSettings = (
  settings: RalphSettings,
): RalphSettings => {
  const generation = normalizeRalphProviderModel(
    settings.generationProvider,
    settings.generationModel,
  );
  const run = normalizeRalphProviderModel(
    settings.runProvider,
    settings.runModel,
  );

  return {
    ...settings,
    generationProvider: generation.provider,
    generationModel: generation.model,
    ...(generation.provider === settings.generationProvider
      ? {}
      : { generationReasoning: undefined }),
    runProvider: run.provider,
    runModel: run.model,
    ...(run.provider === settings.runProvider
      ? {}
      : { runReasoning: undefined }),
  };
};

export const mergeLoadedRalphSettings = (
  loaded: RalphSettings,
  current: RalphSettings,
  dirtyFields: ReadonlySet<keyof RalphSettings>,
): RalphSettings => {
  const merged = { ...loaded } as RalphSettings;
  const mutableMerged = merged as unknown as Record<string, unknown>;
  const currentRecord = current as unknown as Record<string, unknown>;

  for (const field of dirtyFields) {
    mutableMerged[field] = currentRecord[field];
  }

  return merged;
};

export interface RalphAppProps {
  initialSettings?: Partial<RalphSettings>;
  workspaceRoots?: readonly string[];
  isActive: boolean;
  providerStatuses?: readonly RuntimeProviderAvailability[];
  modelCatalog?: ProviderModelCatalogSnapshot;
  onOpenMediaRun?: (runId: string) => void;
}

export const RalphApp = ({
  initialSettings,
  workspaceRoots,
  isActive,
  providerStatuses,
  modelCatalog,
  onOpenMediaRun,
}: RalphAppProps): JSX.Element => {
  const [settings, setSettings] = useState<RalphSettings>(() => ({
    ...DEFAULT_RALPH_SETTINGS,
    ...initialSettings,
  }));
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [providerAvailability, setProviderAvailability] = useState<
    RuntimeProviderAvailability[] | null
  >(null);
  const [catalog, setCatalog] = useState<ProviderModelCatalogSnapshot | null>(
    null,
  );
  const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>([]);
  const [shellStateLoaded, setShellStateLoaded] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [view, setView] = useState<"overview" | "editor">("overview");
  const [editorSelection, setEditorSelection] = useState<
    (RalphOverviewSelection & { revision: number }) | null
  >(null);
  useEffect(() => {
    if (modelCatalog) setCatalog(modelCatalog);
  }, [modelCatalog]);
  const overview = useRalphOverview(
    settings.workspaceRoot
      ? [settings.workspaceRoot, ...recentWorkspaces]
      : recentWorkspaces,
    isActive && view === "overview" && settingsLoaded && shellStateLoaded,
  );
  const settingsRef = useRef(settings);
  const settingsEditRevisionRef = useRef(0);
  const dirtySettingsFieldsRef = useRef(new Set<keyof RalphSettings>());
  const settingsSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const recentWorkspacesRequestRef = useRef(0);

  settingsRef.current = settings;

  const persistSettings = (
    next: RalphSettings,
    base: RalphSettings = next,
  ): void => {
    const editRevision = settingsEditRevisionRef.current;
    settingsSaveChainRef.current = settingsSaveChainRef.current
      .catch(() => undefined)
      .then(async () => {
        const committed = await saveRalphSettings(next, base);
        if (settingsEditRevisionRef.current === editRevision) {
          settingsRef.current = committed;
          setSettings(committed);
        }
      })
      .catch((error: unknown) => {
        console.error("Failed to persist Ralph settings", error);
      });
  };

  const updateSettings = (patch: Partial<RalphSettings>): void => {
    const base = settingsRef.current;
    const normalized = normalizeRalphRuntimeSettings({
      ...base,
      ...patch,
      version: 1,
    });

    settingsEditRevisionRef.current += 1;
    for (const field of Object.keys(patch) as Array<keyof RalphSettings>) {
      dirtySettingsFieldsRef.current.add(field);
    }
    settingsRef.current = normalized;
    setSettings(normalized);
    persistSettings(normalized, base);
  };
  const generationReasoning = settings.generationReasoning
    ? normalizeReasoningModeForProvider(
        settings.generationReasoning,
        settings.generationProvider,
        settings.generationModel,
      )
    : undefined;
  const runReasoning = settings.runReasoning
    ? normalizeReasoningModeForProvider(
        settings.runReasoning,
        settings.runProvider,
        settings.runModel,
      )
    : undefined;
  const generationReasoningOptions = getReasoningModesForProvider(
    settings.generationProvider,
    settings.generationModel,
  );
  const runReasoningOptions = getReasoningModesForProvider(
    settings.runProvider,
    settings.runModel,
  );
  const effectiveProviderAvailability =
    providerStatuses && providerStatuses.length > 0
      ? providerStatuses
      : providerAvailability;
  const providerChoices = useMemo(
    () =>
      effectiveProviderAvailability
        ? getRalphProviderChoices(effectiveProviderAvailability, catalog)
        : getPendingRalphProviderChoices(settings),
    [catalog, effectiveProviderAvailability, settings],
  );

  useEffect(() => {
    let cancelled = false;
    const editRevisionAtStart = settingsEditRevisionRef.current;

    void loadRalphSettings({ ...DEFAULT_RALPH_SETTINGS, ...initialSettings })
      .then((loadedSettings) => {
        if (!cancelled) {
          const dirtyFields = dirtySettingsFieldsRef.current;
          const loaded = workspaceRoots
            ? {
                ...loadedSettings,
                workspaceRoot: workspaceRoots.includes(
                  loadedSettings.workspaceRoot ?? "",
                )
                  ? loadedSettings.workspaceRoot
                  : (initialSettings?.workspaceRoot ?? null),
              }
            : loadedSettings;
          const mergedSettings =
            settingsEditRevisionRef.current === editRevisionAtStart
              ? loaded
              : mergeLoadedRalphSettings(
                  loaded,
                  settingsRef.current,
                  dirtyFields,
                );
          const normalizedSettings =
            normalizeRalphRuntimeSettings(mergedSettings);

          settingsRef.current = normalizedSettings;
          setSettings(normalizedSettings);
          if (
            normalizedSettings.generationProvider !==
              loadedSettings.generationProvider ||
            normalizedSettings.generationModel !==
              loadedSettings.generationModel ||
            normalizedSettings.runProvider !== loadedSettings.runProvider ||
            normalizedSettings.runModel !== loadedSettings.runModel ||
            settingsEditRevisionRef.current !== editRevisionAtStart
          ) {
            persistSettings(normalizedSettings, loadedSettings);
          }
          setSettingsLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSettingsLoaded(true);
        }
      });

    void loadProviderModelCatalog()
      .then((loadedCatalog) => {
        if (!cancelled) {
          setCatalog(loadedCatalog);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCatalog(null);
        }
      });

    void loadGlobalProviderAvailability()
      .then((loadedProviderAvailability) => {
        if (!cancelled) {
          setProviderAvailability(loadedProviderAvailability);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Failed to load Ralph provider availability", error);
          setProviderAvailability([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;

    void subscribeToSettingsImport((event) => {
      if (!event.categories.includes("ralph.preferences-global")) {
        return;
      }
      void loadRalphSettings()
        .then((loadedSettings) => {
          if (disposed) {
            return;
          }
          const normalizedSettings =
            normalizeRalphRuntimeSettings(loadedSettings);
          settingsEditRevisionRef.current += 1;
          dirtySettingsFieldsRef.current.clear();
          settingsRef.current = normalizedSettings;
          setSettings(normalizedSettings);
        })
        .catch((error: unknown) => {
          if (!disposed) {
            console.error("Failed to reload imported RALPH preferences", error);
          }
        });
    })
      .then((dispose) => {
        if (disposed) {
          dispose();
          return;
        }
        unsubscribe = dispose;
      })
      .catch((error: unknown) => {
        if (!disposed) {
          console.error(
            "Failed to subscribe to imported RALPH preferences",
            error,
          );
        }
      });

    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const refreshRecentWorkspaces = async (): Promise<void> => {
      if (workspaceRoots) {
        setRecentWorkspaces([...workspaceRoots]);
        setShellStateLoaded(true);
        return;
      }
      const requestId = recentWorkspacesRequestRef.current + 1;
      recentWorkspacesRequestRef.current = requestId;
      try {
        const shellState = await loadSharedShellState();

        if (!cancelled && requestId === recentWorkspacesRequestRef.current) {
          setRecentWorkspaces(shellState.recentWorkspaces);
          setShellStateLoaded(true);
        }
      } catch (error) {
        console.error("Failed to load Ralph workspace history", error);
        if (!cancelled && requestId === recentWorkspacesRequestRef.current) {
          setShellStateLoaded(true);
        }
      }
    };

    void refreshRecentWorkspaces();
    void subscribeToShellStateChanged(() => {
      void refreshRecentWorkspaces();
    }).then((dispose) => {
      if (cancelled) {
        dispose();
        return;
      }

      unsubscribe = dispose;
    });

    return () => {
      cancelled = true;
      recentWorkspacesRequestRef.current += 1;
      unsubscribe?.();
    };
  }, [workspaceRoots]);

  const persistRecentWorkspace = async (workspace: string): Promise<void> => {
    if (workspaceRoots) return;
    await updateShellStateAtomically(createInitialShellState(), (current) => {
      const shellState = normalizeShellState(current);

      return {
        ...shellState,
        recentWorkspaces: rememberRecentWorkspace(
          shellState.recentWorkspaces,
          workspace,
        ),
      } satisfies ShellPersistedState;
    });
    await broadcastShellStateChanged();
  };

  const persistRecentWorkspaceRemoval = async (
    workspace: string,
  ): Promise<void> => {
    if (workspaceRoots) return;
    await updateShellStateAtomically(createInitialShellState(), (current) => {
      const shellState = normalizeShellState(current);

      return {
        ...shellState,
        recentWorkspaces: removeRecentWorkspace(
          shellState.recentWorkspaces,
          workspace,
        ),
      } satisfies ShellPersistedState;
    });
    await broadcastShellStateChanged();
  };

  const applyWorkspaceSelection = (workspace: string): boolean => {
    const normalizedWorkspace = workspace.trim();
    if (workspaceRoots && !workspaceRoots.includes(normalizedWorkspace))
      return false;

    if (!normalizedWorkspace) return false;
    if (normalizedWorkspace === settingsRef.current.workspaceRoot) return true;

    if (
      editorDirty &&
      !window.confirm(
        "The selected Ralph flow has unsaved changes. Discard them and switch workspaces?",
      )
    ) {
      return false;
    }

    updateSettings({ workspaceRoot: normalizedWorkspace });
    setEditorDirty(false);
    setRecentWorkspaces((current) =>
      rememberRecentWorkspace(current, normalizedWorkspace),
    );
    void persistRecentWorkspace(normalizedWorkspace).catch((error) => {
      console.error("Failed to save Ralph workspace history", error);
    });
    return true;
  };

  const openOverviewSelection = (selection: RalphOverviewSelection): void => {
    if (
      selection.workspaceRoot === settingsRef.current.workspaceRoot &&
      editorDirty &&
      !window.confirm(
        "The selected Ralph flow has unsaved changes. Discard them and open this flow?",
      )
    )
      return;
    if (!applyWorkspaceSelection(selection.workspaceRoot)) return;
    updateSettings({ flowLibraryMode: selection.scope });
    setEditorDirty(false);
    setEditorSelection((current) => ({
      ...selection,
      revision: (current?.revision ?? 0) + 1,
    }));
    setView("editor");
  };
  const openSelectionRef = useRef(openOverviewSelection);
  openSelectionRef.current = openOverviewSelection;
  useEffect(() => {
    if (!settingsLoaded || !shellStateLoaded) return;
    const open = (): void => {
      const selection = takeRalphRunRequest();
      if (selection) openSelectionRef.current(selection);
    };
    open();
    return onRalphRunRequest(open);
  }, [settingsLoaded, shellStateLoaded]);

  const removeWorkspaceFromHistory = (workspace: string): void => {
    setRecentWorkspaces((current) => removeRecentWorkspace(current, workspace));
    void persistRecentWorkspaceRemoval(workspace).catch((error) => {
      console.error("Failed to remove Ralph workspace history entry", error);
    });
  };

  const chooseWorkspace = async (): Promise<void> => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: "Choose Ralph workspace",
    });

    if (typeof selected === "string" && selected.trim()) {
      applyWorkspaceSelection(selected);
    }
  };

  return (
    <section className="grid min-h-0 min-w-0 flex-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-slate-950">
      {view === "overview" ? (
        <div className="row-span-2 min-h-0 min-w-0">
          <RalphOverview
            {...overview}
            workspaceRoot={settings.workspaceRoot}
            onOpen={openOverviewSelection}
            onRefresh={overview.refresh}
            onChooseWorkspace={
              workspaceRoots ? undefined : () => void chooseWorkspace()
            }
            onReturnToEditor={
              editorSelection ? () => setView("editor") : undefined
            }
          />
        </div>
      ) : null}
      <header
        hidden={view !== "editor"}
        className={cn(
          "grid gap-2 border-b border-slate-800 bg-slate-950/95 px-3 py-2 shadow-[0_10px_30px_rgba(2,6,23,0.18)]",
          view !== "editor" && "hidden",
        )}
      >
        <div>
          <Button
            type="button"
            variant="ghost"
            className="h-8 text-xs text-slate-300"
            onClick={() => setView("overview")}
          >
            <ArrowLeft className="h-3.5 w-3.5" /> All workspaces
          </Button>
        </div>
        <div className="grid min-w-0 grid-cols-1 items-end gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(13rem,1fr)_minmax(0,max-content)_minmax(0,max-content)_auto]">
          <div className="grid min-w-0 gap-1">
            <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-slate-500">
              <span className="truncate">Workspace</span>
              {!settingsLoaded || !shellStateLoaded ? (
                <LoaderCircle className="h-3 w-3 shrink-0 animate-spin text-sky-300" />
              ) : null}
            </span>
            <WorkspacePicker
              currentWorkspace={settings.workspaceRoot}
              workspaceLabel={
                settings.workspaceRoot
                  ? getWorkspaceLabel(settings.workspaceRoot)
                  : "Choose workspace"
              }
              recentWorkspaces={recentWorkspaces}
              hasActiveWorkspace={Boolean(settings.workspaceRoot)}
              workspaceLocked={false}
              allowNotSet={false}
              buttonAriaLabel="Ralph workspace"
              commandId="ralph.workspace.select"
              commandViewId="ralph"
              allowBrowse={!workspaceRoots}
              onSelectWorkspace={(workspace) => {
                if (workspace) {
                  applyWorkspaceSelection(workspace);
                }
              }}
              onRemoveWorkspace={removeWorkspaceFromHistory}
              onChooseNewWorkspace={chooseWorkspace}
              buttonClassName="h-8 w-full justify-start rounded-lg border-slate-700 bg-slate-950 px-3 text-xs font-medium text-slate-100 shadow-none hover:border-slate-600 hover:bg-slate-900"
            />
          </div>

          <RuntimeModelPicker
            dense
            icon={Sparkles}
            label="Generate"
            provider={settings.generationProvider}
            model={settings.generationModel}
            catalog={catalog}
            providers={providerChoices}
            onChange={(provider, model) =>
              updateSettings({
                generationProvider: provider,
                generationModel: model,
                ...(settings.generationReasoning
                  ? {
                      generationReasoning: normalizeReasoningModeForProvider(
                        settings.generationReasoning,
                        provider,
                        model,
                      ),
                    }
                  : {}),
              })
            }
          />

          <RuntimeModelPicker
            dense
            icon={Play}
            label="Run"
            provider={settings.runProvider}
            model={settings.runModel}
            catalog={catalog}
            providers={providerChoices}
            onChange={(provider, model) =>
              updateSettings({
                runProvider: provider,
                runModel: model,
                ...(settings.runReasoning
                  ? {
                      runReasoning: normalizeReasoningModeForProvider(
                        settings.runReasoning,
                        provider,
                        model,
                      ),
                    }
                  : {}),
              })
            }
          />

          <Button
            type="button"
            variant="ghost"
            aria-label="Ralph settings"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((current) => !current)}
            className={cn(
              "h-8 shrink-0 rounded-lg px-3 text-xs hover:bg-slate-900 hover:text-white",
              showAdvanced ? "bg-slate-900 text-white" : "text-slate-300",
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Settings
          </Button>
        </div>

        {showAdvanced ? (
          <div className="grid gap-2 border-t border-slate-800 pt-3 md:grid-cols-2 xl:grid-cols-3">
            <label className="grid gap-1 text-sm text-slate-200">
              <span className="font-medium">Generation reasoning</span>
              <select
                value={generationReasoning ?? "default"}
                aria-label="Ralph generation reasoning"
                onChange={(event) =>
                  updateSettings({
                    generationReasoning: event.target.value as ReasoningMode,
                  })
                }
                className="h-9 rounded-md border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 outline-none focus:border-slate-500"
              >
                {generationReasoningOptions.map((reasoning) => (
                  <option key={reasoning} value={reasoning}>
                    {REASONING_LABELS[reasoning]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm text-slate-200">
              <span className="font-medium">Run reasoning</span>
              <select
                value={runReasoning ?? "default"}
                aria-label="Ralph run reasoning"
                onChange={(event) =>
                  updateSettings({
                    runReasoning: event.target.value as ReasoningMode,
                  })
                }
                className="h-9 rounded-md border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 outline-none focus:border-slate-500"
              >
                {runReasoningOptions.map((reasoning) => (
                  <option key={reasoning} value={reasoning}>
                    {REASONING_LABELS[reasoning]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm text-slate-200">
              <span className="font-medium">Max transitions</span>
              <Input
                type="number"
                min={1}
                value={settings.defaultMaxTransitions ?? ""}
                aria-label="Ralph max transitions"
                placeholder="Unlimited"
                onChange={(event) =>
                  updateSettings({
                    defaultMaxTransitions: event.target.value
                      ? Number.parseInt(event.target.value, 10)
                      : undefined,
                  })
                }
                className="h-9 border-slate-700 bg-slate-950 text-sm text-slate-100"
              />
            </label>
          </div>
        ) : null}
      </header>

      <div
        className={cn(
          "relative min-h-0 min-w-0 overflow-hidden",
          view !== "editor" && "hidden",
        )}
        hidden={view !== "editor"}
      >
        {editorSelection ? (
          <RalphFlowEditor
            key={`${settings.workspaceRoot ?? "no-workspace"}:${editorSelection.revision}`}
            initialSelection={
              editorSelection.workspaceRoot === settings.workspaceRoot
                ? editorSelection
                : undefined
            }
            workspaceRoot={settings.workspaceRoot}
            isActive={isActive && view === "editor"}
            onDirtyChange={setEditorDirty}
            flowLibraryMode={settings.flowLibraryMode}
            onFlowLibraryModeChange={(flowLibraryMode) =>
              updateSettings({ flowLibraryMode })
            }
            runMode="machdoch"
            generationProvider={settings.generationProvider}
            generationModel={settings.generationModel}
            generationReasoning={generationReasoning}
            runProvider={settings.runProvider}
            runModel={settings.runModel}
            runReasoning={runReasoning}
            defaultMaxTransitions={settings.defaultMaxTransitions}
            providerOptions={providerChoices}
            generationPromptHistory={settings.generationPromptHistory}
            onGenerationPromptHistoryChange={(generationPromptHistory) =>
              updateSettings({ generationPromptHistory })
            }
            onOpenMediaRun={onOpenMediaRun}
          />
        ) : null}
      </div>
    </section>
  );
};
