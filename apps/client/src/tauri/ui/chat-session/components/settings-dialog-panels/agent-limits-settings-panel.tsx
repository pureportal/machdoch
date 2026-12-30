import { SettingsNumberInput } from "./settings-number-input";
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import {
  AGENT_LIMIT_BOUNDS,
  DEFAULT_USER_AGENT_LIMITS_SETTINGS,
} from "../../../../../core/runtime-contract.generated.js";
import { useOptionalRegisterCommands } from "@machdoch/media-studio/tauri/ui/commands/command-context.js";
import {
  asPaletteCommands,
  type CommandDefinition,
  type CommandPageItem,
} from "@machdoch/media-studio/tauri/ui/commands/command-types.js";
import {
  getCatalogModelsForProvider,
  getDefaultReviewModelForProvider,
  SUPPORTED_PROVIDER_ORDER,
  type ProviderModelCatalogSnapshot,
  type RuntimeProvider,
} from "../../../model-catalog";
import { getProviderLabel } from "@machdoch/product-ui/provider-labels";
import {
  getReasoningModesForProvider,
  REASONING_LABELS,
} from "../../../reasoning-options";
import {
  loadProviderModelCatalog,
  type UserAgentLimitsSettings,
  type UserReviewModelSettings,
} from "../../../runtime";
import {
  ChoiceButtons,
  SettingPanel,
  SettingsAutoSaveStatus,
  SettingsCard,
  SettingsStatus,
  rebaseDirtySettingsDraft,
  useDebouncedAutoSave,
} from "./shared";
import { useSettingsNavigationGuard } from "./navigation-guard";
import type { AgentLimitsSettingsControls } from "./types";
import { clampIntegerSetting } from "./number-settings";

export interface AgentLimitsSettingsPanelProps {
  setup: AgentLimitsSettingsControls;
}

const DEFAULT_REVIEW_MODEL_PROVIDER: RuntimeProvider = "openai";

const isRuntimeProvider = (
  provider: string | undefined,
): provider is RuntimeProvider => {
  return SUPPORTED_PROVIDER_ORDER.includes(provider as RuntimeProvider);
};

export const normalizeReviewModelDraft = (
  settings: UserReviewModelSettings,
  catalog: ProviderModelCatalogSnapshot | null = null,
): UserReviewModelSettings => {
  if (settings.mode !== "dedicated") {
    return { mode: "base" };
  }

  const provider = isRuntimeProvider(settings.provider)
    ? settings.provider
    : DEFAULT_REVIEW_MODEL_PROVIDER;
  const model =
    settings.model?.trim() ||
    getDefaultReviewModelForProvider(provider, catalog);

  return {
    mode: "dedicated",
    provider,
    model,
    ...(settings.reasoning ? { reasoning: settings.reasoning } : {}),
  };
};

export const hasReviewModelDraftChanges = (
  left: UserReviewModelSettings,
  right: UserReviewModelSettings,
): boolean => {
  return (
    left.mode !== right.mode ||
    left.provider !== right.provider ||
    left.model !== right.model ||
    left.reasoning !== right.reasoning
  );
};

export const normalizeAgentLimitsDraft = (
  settings: UserAgentLimitsSettings,
): UserAgentLimitsSettings => {
  return {
    automaticRetries: settings.automaticRetries,
    retryAttempts: clampIntegerSetting(
      settings.retryAttempts,
      AGENT_LIMIT_BOUNDS.retryAttempts.min,
      AGENT_LIMIT_BOUNDS.retryAttempts.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.retryAttempts,
    ),
    stopQueueOnFailure: settings.stopQueueOnFailure,
    infinite: settings.infinite,
    executorTurns: clampIntegerSetting(
      settings.executorTurns,
      AGENT_LIMIT_BOUNDS.executorTurns.min,
      AGENT_LIMIT_BOUNDS.executorTurns.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.executorTurns,
    ),
    autopilotExecutorIterations: clampIntegerSetting(
      settings.autopilotExecutorIterations,
      AGENT_LIMIT_BOUNDS.autopilotExecutorIterations.min,
      AGENT_LIMIT_BOUNDS.autopilotExecutorIterations.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.autopilotExecutorIterations,
    ),
    goalPasses: clampIntegerSetting(
      settings.goalPasses,
      AGENT_LIMIT_BOUNDS.goalPasses.min,
      AGENT_LIMIT_BOUNDS.goalPasses.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalPasses,
    ),
    goalStalledPasses: clampIntegerSetting(
      settings.goalStalledPasses,
      AGENT_LIMIT_BOUNDS.goalStalledPasses.min,
      AGENT_LIMIT_BOUNDS.goalStalledPasses.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalStalledPasses,
    ),
    goalVerificationMinutes: clampIntegerSetting(
      settings.goalVerificationMinutes,
      AGENT_LIMIT_BOUNDS.goalVerificationMinutes.min,
      AGENT_LIMIT_BOUNDS.goalVerificationMinutes.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.goalVerificationMinutes,
    ),
    backgroundWaitMinutes: clampIntegerSetting(
      settings.backgroundWaitMinutes,
      AGENT_LIMIT_BOUNDS.backgroundWaitMinutes.min,
      AGENT_LIMIT_BOUNDS.backgroundWaitMinutes.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.backgroundWaitMinutes,
    ),
    usageLimitWaitMinutes: clampIntegerSetting(
      settings.usageLimitWaitMinutes,
      AGENT_LIMIT_BOUNDS.usageLimitWaitMinutes.min,
      AGENT_LIMIT_BOUNDS.usageLimitWaitMinutes.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.usageLimitWaitMinutes,
    ),
    questionTimeoutMinutes: clampIntegerSetting(
      settings.questionTimeoutMinutes,
      AGENT_LIMIT_BOUNDS.questionTimeoutMinutes.min,
      AGENT_LIMIT_BOUNDS.questionTimeoutMinutes.max,
      DEFAULT_USER_AGENT_LIMITS_SETTINGS.questionTimeoutMinutes,
    ),
  };
};

export const hasAgentLimitsDraftChanges = (
  left: UserAgentLimitsSettings,
  right: UserAgentLimitsSettings,
): boolean => {
  return (
    left.infinite !== right.infinite ||
    left.automaticRetries !== right.automaticRetries ||
    left.retryAttempts !== right.retryAttempts ||
    left.stopQueueOnFailure !== right.stopQueueOnFailure ||
    left.executorTurns !== right.executorTurns ||
    left.autopilotExecutorIterations !== right.autopilotExecutorIterations ||
    left.goalPasses !== right.goalPasses ||
    left.goalStalledPasses !== right.goalStalledPasses ||
    left.goalVerificationMinutes !== right.goalVerificationMinutes ||
    left.backgroundWaitMinutes !== right.backgroundWaitMinutes ||
    left.usageLimitWaitMinutes !== right.usageLimitWaitMinutes ||
    left.questionTimeoutMinutes !== right.questionTimeoutMinutes
  );
};

const GOAL_LIMIT_FIELDS = [
  ["goalPasses", "Goal passes", "Native goal reruns before pausing."],
  [
    "goalStalledPasses",
    "Stalled goal passes",
    "Passes without new progress before pausing.",
  ],
  ["goalVerificationMinutes", "Goal check minutes", undefined],
  ["backgroundWaitMinutes", "Background job wait minutes", undefined],
  [
    "usageLimitWaitMinutes",
    "Plan limit wait minutes",
    "0 stops instead of waiting.",
  ],
] as const;

export const AgentLimitsSettingsPanel = ({
  setup,
}: AgentLimitsSettingsPanelProps): JSX.Element => {
  const [draft, setDraft] = useState<UserAgentLimitsSettings>(setup.settings);
  const [reviewDraft, setReviewDraft] = useState<UserReviewModelSettings>(
    setup.reviewModelSettings,
  );
  const lastExternalSettingsRef = useRef(setup.settings);
  const lastExternalReviewSettingsRef = useRef(setup.reviewModelSettings);
  const suppressUnmountFlushRef = useRef(false);
  const [providerModelCatalog, setProviderModelCatalog] =
    useState<ProviderModelCatalogSnapshot | null>(null);
  const [modelCatalogError, setModelCatalogError] = useState<string | null>(
    null,
  );
  const normalizedDraft = normalizeAgentLimitsDraft(draft);
  const dirty = hasAgentLimitsDraftChanges(normalizedDraft, setup.settings);
  const normalizedReviewDraft = normalizeReviewModelDraft(
    reviewDraft,
    providerModelCatalog,
  );
  const normalizedSavedReviewSettings = normalizeReviewModelDraft(
    setup.reviewModelSettings,
    providerModelCatalog,
  );
  const reviewDirty = hasReviewModelDraftChanges(
    normalizedReviewDraft,
    normalizedSavedReviewSettings,
  );
  const reviewProvider =
    normalizedReviewDraft.mode === "dedicated" &&
    isRuntimeProvider(normalizedReviewDraft.provider)
      ? normalizedReviewDraft.provider
      : DEFAULT_REVIEW_MODEL_PROVIDER;
  const reviewModel =
    normalizedReviewDraft.mode === "dedicated"
      ? normalizedReviewDraft.model
      : getDefaultReviewModelForProvider(reviewProvider, providerModelCatalog);
  const reviewProviderModels = getCatalogModelsForProvider(
    reviewProvider,
    providerModelCatalog,
  );
  const reviewModelInCatalog = reviewProviderModels.some(
    (model) => model.id === reviewModel,
  );
  const reviewReasoning = normalizedReviewDraft.reasoning;
  const reviewReasoningModes = getReasoningModesForProvider(
    reviewProvider,
    reviewModel,
    reviewProviderModels.find((model) => model.id === reviewModel)
      ?.capabilities,
  );
  const reviewProviderConfigured =
    setup.providerAvailability.find(
      (provider) => provider.provider === reviewProvider,
    )?.configured ?? false;
  const reviewDraftValid =
    normalizedReviewDraft.mode === "base" || reviewProviderConfigured;
  const settingsDirty = dirty || reviewDirty;
  const dirtyText =
    dirty && reviewDirty
      ? "Unsaved agent execution changes"
      : dirty
        ? "Unsaved agent limit changes"
        : "Unsaved review model changes";
  const autoSaveSignature = JSON.stringify({
    agentLimits: normalizedDraft,
    reviewModel: normalizedReviewDraft,
  });
  const saveDirtySettings = async (): Promise<void> => {
    if (dirty) {
      const limitsSaved = await setup.onSave(normalizedDraft);

      if (limitsSaved === false) {
        return;
      }
    }

    if (reviewDirty && reviewDraftValid) {
      await setup.onReviewModelSave(normalizedReviewDraft);
    }
  };

  useDebouncedAutoSave({
    dirty: dirty || (reviewDirty && reviewDraftValid),
    saving: setup.saving,
    signature: autoSaveSignature,
    onSave: saveDirtySettings,
    suppressUnmountFlushRef,
  });

  useSettingsNavigationGuard({
    dirty: settingsDirty,
    title: "Unsaved agent settings",
    description: setup.saving
      ? "Wait for the current agent settings save to finish before leaving."
      : "Execution and review-model changes that have not been saved will be discarded.",
    canDiscard: !setup.saving,
    onDiscard: () => {
      suppressUnmountFlushRef.current = true;
      setDraft(setup.settings);
      setReviewDraft(setup.reviewModelSettings);
    },
  });

  useEffect(() => {
    const previousSettings = lastExternalSettingsRef.current;
    lastExternalSettingsRef.current = setup.settings;
    setDraft((currentDraft) =>
      rebaseDirtySettingsDraft(currentDraft, previousSettings, setup.settings),
    );
  }, [setup.settings]);

  useEffect(() => {
    const previousSettings = lastExternalReviewSettingsRef.current;
    lastExternalReviewSettingsRef.current = setup.reviewModelSettings;
    setReviewDraft((currentDraft) =>
      rebaseDirtySettingsDraft(
        currentDraft,
        previousSettings,
        setup.reviewModelSettings,
      ),
    );
  }, [setup.reviewModelSettings]);

  useEffect(() => {
    let cancelled = false;

    void loadProviderModelCatalog()
      .then((catalog) => {
        if (!cancelled) {
          setProviderModelCatalog(catalog);
          setModelCatalogError(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Failed to load provider model catalog", error);
          setModelCatalogError(
            "The current model catalog could not be loaded. Saved model values remain available.",
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const agentCommandStateRef = useRef({
    draft,
    reviewDraft,
    reviewProvider,
    reviewModel,
    reviewProviderModels,
    providerModelCatalog,
    dirty,
    reviewDirty,
    reviewDraftValid,
    saving: setup.saving,
    providerAvailability: setup.providerAvailability,
    saveDirtySettings,
    setDraft,
    setReviewDraft,
  });
  agentCommandStateRef.current = {
    draft,
    reviewDraft,
    reviewProvider,
    reviewModel,
    reviewProviderModels,
    providerModelCatalog,
    dirty,
    reviewDirty,
    reviewDraftValid,
    saving: setup.saving,
    providerAvailability: setup.providerAvailability,
    saveDirtySettings,
    setDraft,
    setReviewDraft,
  };
  const agentCommands = useMemo<readonly CommandDefinition[]>(() => {
    const scope = { kind: "overlay" as const, ownerId: "settings-dialog" };
    const state = () => agentCommandStateRef.current;
    const numericKey = (index: number): CommandPageItem["numericKey"] =>
      index < 9 ? (`${index + 1}` as CommandPageItem["numericKey"]) : undefined;
    return asPaletteCommands([
      {
        id: "settings.agent.save",
        title: "Save agent settings",
        group: "Settings: Agent",
        scope,
        availability: () =>
          state().saving
            ? { state: "disabled", reason: "Agent settings are saving." }
            : !state().dirty && !state().reviewDirty
              ? { state: "disabled", reason: "No agent settings to save." }
              : !state().reviewDraftValid
                ? {
                    state: "disabled",
                    reason: "Choose a configured review provider.",
                  }
                : { state: "enabled" },
        execute: () => void state().saveDirtySettings(),
      },
      {
        id: "settings.agent.limit-mode.select",
        title: "Choose agent limit mode",
        group: "Settings: Agent",
        scope,
        availability: () =>
          state().saving
            ? { state: "disabled", reason: "Agent settings are saving." }
            : { state: "enabled" },
        children: () => ({
          id: "settings.agent.limit-mode.select.page",
          title: "Choose agent limit mode",
          searchPlaceholder: "Search modes",
          numericSelection: true,
          groups: [
            {
              id: "modes",
              items: (
                [
                  ["finite", "Finite"],
                  ["infinite", "Unlimited"],
                ] as const
              ).map(([mode, title], index) => ({
                id: mode,
                title,
                current: state().draft.infinite === (mode === "infinite"),
                numericKey: numericKey(index),
                execute: () =>
                  state().setDraft((current) => ({
                    ...current,
                    infinite: mode === "infinite",
                  })),
              })),
            },
          ],
        }),
      },
      {
        id: "settings.agent.review-mode.select",
        title: "Choose review model mode",
        group: "Settings: Agent",
        scope,
        availability: () =>
          state().saving
            ? { state: "disabled", reason: "Agent settings are saving." }
            : { state: "enabled" },
        children: () => ({
          id: "settings.agent.review-mode.select.page",
          title: "Choose review model mode",
          searchPlaceholder: "Search review modes",
          numericSelection: true,
          groups: [
            {
              id: "modes",
              items: (
                [
                  ["base", "Use task model"],
                  ["dedicated", "Dedicated review model"],
                ] as const
              ).map(([mode, title], index) => ({
                id: mode,
                title,
                current: state().reviewDraft.mode === mode,
                numericKey: numericKey(index),
                execute: () =>
                  state().setReviewDraft(
                    mode === "base"
                      ? { mode: "base" }
                      : {
                          mode: "dedicated",
                          provider: state().reviewProvider,
                          model: state().reviewModel,
                        },
                  ),
              })),
            },
          ],
        }),
      },
      {
        id: "settings.agent.review-provider.select",
        title: "Choose review model provider",
        group: "Settings: Agent",
        scope,
        availability: () =>
          state().reviewDraft.mode !== "dedicated"
            ? { state: "hidden" }
            : state().saving
              ? { state: "disabled", reason: "Agent settings are saving." }
              : { state: "enabled" },
        children: () => ({
          id: "settings.agent.review-provider.select.page",
          title: "Choose review model provider",
          searchPlaceholder: "Search providers",
          numericSelection: true,
          groups: [
            {
              id: "providers",
              items: SUPPORTED_PROVIDER_ORDER.map((provider, index) => ({
                id: provider,
                title: getProviderLabel(provider),
                current: state().reviewProvider === provider,
                numericKey: numericKey(index),
                availability: state().providerAvailability.find(
                  (item) => item.provider === provider,
                )?.configured
                  ? { state: "enabled" }
                  : {
                      state: "disabled",
                      reason: "Configure this provider first.",
                    },
                execute: () =>
                  state().setReviewDraft({
                    mode: "dedicated",
                    provider,
                    model: getDefaultReviewModelForProvider(
                      provider,
                      state().providerModelCatalog,
                    ),
                  }),
              })),
            },
          ],
        }),
      },
      {
        id: "settings.agent.review-model.select",
        title: "Choose review model",
        group: "Settings: Agent",
        scope,
        availability: () =>
          state().reviewDraft.mode !== "dedicated"
            ? { state: "hidden" }
            : state().reviewProviderModels.length
              ? { state: "enabled" }
              : {
                  state: "disabled",
                  reason: "No review models are available.",
                },
        children: () => ({
          id: "settings.agent.review-model.select.page",
          title: "Choose review model",
          searchPlaceholder: "Search models",
          groups: [
            {
              id: "models",
              items: state().reviewProviderModels.map((model) => ({
                id: model.id,
                title: model.label,
                current: state().reviewModel === model.id,
                execute: () =>
                  state().setReviewDraft({
                    mode: "dedicated",
                    provider: state().reviewProvider,
                    model: model.id,
                  }),
              })),
            },
          ],
        }),
      },
    ]);
  }, []);
  useOptionalRegisterCommands(agentCommands);

  return (
    <div className="grid gap-6">
      <SettingsCard title="Execution">
        <SettingPanel label="Automatic retries">
          <ChoiceButtons
            label="Automatic retries"
            value={draft.automaticRetries ? "on" : "off"}
            options={[
              { value: "on", label: "On" },
              { value: "off", label: "Off" },
            ]}
            disabled={setup.saving}
            onChange={(value) =>
              setDraft({ ...draft, automaticRetries: value === "on" })
            }
          />
        </SettingPanel>
        {draft.automaticRetries ? (
          <SettingPanel
            label="Retry attempts"
            detail="After the initial execution."
          >
            <SettingsNumberInput
              aria-label="Retry attempts"
              min={AGENT_LIMIT_BOUNDS.retryAttempts.min}
              max={AGENT_LIMIT_BOUNDS.retryAttempts.max}
              step="1"
              value={draft.retryAttempts}
              disabled={setup.saving}
              onValueChange={(retryAttempts) =>
                setDraft({ ...draft, retryAttempts })
              }
              className="h-10 max-w-32 rounded-lg border-slate-800 bg-slate-950 text-slate-100"
            />
          </SettingPanel>
        ) : null}
        <SettingPanel label="Stop queue on failure">
          <ChoiceButtons
            label="Stop queue on failure"
            value={draft.stopQueueOnFailure ? "on" : "off"}
            options={[
              { value: "on", label: "On" },
              { value: "off", label: "Off" },
            ]}
            disabled={setup.saving}
            onChange={(value) =>
              setDraft({ ...draft, stopQueueOnFailure: value === "on" })
            }
          />
        </SettingPanel>
        <SettingPanel
          label="Question timeout minutes"
          detail="0 waits until you answer."
        >
          <SettingsNumberInput
            aria-label="Question timeout minutes"
            min={AGENT_LIMIT_BOUNDS.questionTimeoutMinutes.min}
            max={AGENT_LIMIT_BOUNDS.questionTimeoutMinutes.max}
            step="1"
            value={draft.questionTimeoutMinutes}
            disabled={setup.saving}
            onValueChange={(questionTimeoutMinutes) =>
              setDraft({ ...draft, questionTimeoutMinutes })
            }
            className="h-10 max-w-32 rounded-lg border-slate-800 bg-slate-950 text-slate-100"
          />
        </SettingPanel>
      </SettingsCard>

      <SettingsCard title="Limits">
        <SettingPanel
          label="Limit mode"
          detail="The inactivity safety timeout still applies."
        >
          <ChoiceButtons
            label="Agent limit mode"
            value={draft.infinite ? "infinite" : "finite"}
            options={[
              { value: "finite", label: "Finite" },
              { value: "infinite", label: "Infinite" },
            ]}
            disabled={setup.saving}
            onChange={(value) => {
              setDraft({
                ...draft,
                infinite: value === "infinite",
              });
            }}
          />
        </SettingPanel>

        <SettingPanel
          label="Executor turns"
          detail="Model/tool turns inside one executor cycle."
          advanced
        >
          <SettingsNumberInput
            aria-label="Executor turn limit"
            min={AGENT_LIMIT_BOUNDS.executorTurns.min}
            max={AGENT_LIMIT_BOUNDS.executorTurns.max}
            step="1"
            value={draft.executorTurns}
            disabled={setup.saving || draft.infinite}
            onValueChange={(value) => {
              setDraft({
                ...draft,
                executorTurns: value,
              });
            }}
            className="h-10 max-w-32 rounded-lg border-slate-800 bg-slate-950 text-slate-100 disabled:opacity-50"
          />
        </SettingPanel>

        <SettingPanel
          label="Machdoch continuations"
          detail="Executor cycles allowed after review feedback or a Claude CLI turn-limit stop."
          advanced
        >
          <SettingsNumberInput
            aria-label="Machdoch continuation limit"
            min={AGENT_LIMIT_BOUNDS.autopilotExecutorIterations.min}
            max={AGENT_LIMIT_BOUNDS.autopilotExecutorIterations.max}
            step="1"
            value={draft.autopilotExecutorIterations}
            disabled={setup.saving || draft.infinite}
            onValueChange={(value) => {
              setDraft({
                ...draft,
                autopilotExecutorIterations: value,
              });
            }}
            className="h-10 max-w-32 rounded-lg border-slate-800 bg-slate-950 text-slate-100 disabled:opacity-50"
          />
        </SettingPanel>

        {GOAL_LIMIT_FIELDS.map(([key, label, detail]) => (
          <SettingPanel
            key={key}
            label={label}
            advanced={key !== "goalPasses"}
            {...(detail ? { detail } : {})}
          >
            <SettingsNumberInput
              aria-label={label}
              min={AGENT_LIMIT_BOUNDS[key].min}
              max={AGENT_LIMIT_BOUNDS[key].max}
              step="1"
              value={draft[key]}
              disabled={
                setup.saving || (key === "goalPasses" && draft.infinite)
              }
              onValueChange={(value) => setDraft({ ...draft, [key]: value })}
              className="h-10 max-w-32 rounded-lg border-slate-800 bg-slate-950 text-slate-100 disabled:opacity-50"
            />
          </SettingPanel>
        ))}
      </SettingsCard>

      <SettingsCard
        title="Review"
        advanced={normalizedReviewDraft.mode === "base"}
      >
        <SettingPanel
          label="Review model"
          detail="Applies to goal checks and validator passes."
        >
          <ChoiceButtons
            label="Review model mode"
            value={normalizedReviewDraft.mode}
            options={[
              { value: "base", label: "Base" },
              { value: "dedicated", label: "Dedicated" },
            ]}
            disabled={setup.saving}
            onChange={(value) => {
              if (value === "base") {
                setReviewDraft({ mode: "base" });
                return;
              }

              setReviewDraft(
                normalizeReviewModelDraft(
                  {
                    mode: "dedicated",
                    provider: reviewProvider,
                    model: reviewModel,
                  },
                  providerModelCatalog,
                ),
              );
            }}
          />
        </SettingPanel>

        {normalizedReviewDraft.mode === "dedicated" ? (
          <>
            <SettingPanel
              label="Review provider"
              detail={
                reviewProviderConfigured
                  ? "API key is configured."
                  : "Provider key is not configured yet."
              }
            >
              <ChoiceButtons
                label="Review provider"
                value={reviewProvider}
                options={SUPPORTED_PROVIDER_ORDER.map((provider) => ({
                  value: provider,
                  label: getProviderLabel(provider),
                  disabled:
                    !setup.providerAvailability.some(
                      (availability) =>
                        availability.provider === provider &&
                        availability.configured,
                    ) && provider !== reviewProvider,
                  title: setup.providerAvailability.some(
                    (availability) =>
                      availability.provider === provider &&
                      availability.configured,
                  )
                    ? undefined
                    : "Add this provider's API key before selecting it.",
                }))}
                disabled={setup.saving}
                onChange={(value) => {
                  if (!isRuntimeProvider(value)) {
                    return;
                  }

                  setReviewDraft({
                    mode: "dedicated",
                    provider: value,
                    model: getDefaultReviewModelForProvider(
                      value,
                      providerModelCatalog,
                    ),
                  });
                }}
              />
            </SettingPanel>

            <SettingPanel
              label="Review LLM"
              detail="Choose a lower-cost model that still supports tool calls."
            >
              <select
                aria-label="Review LLM"
                value={reviewModel}
                disabled={setup.saving || !reviewProviderConfigured}
                onChange={(event) => {
                  setReviewDraft({
                    mode: "dedicated",
                    provider: reviewProvider,
                    model: event.target.value,
                  });
                }}
                className="h-10 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 text-sm text-slate-100 outline-none transition-colors focus:border-sky-500/40 disabled:opacity-50"
              >
                {!reviewModelInCatalog ? (
                  <option value={reviewModel}>{reviewModel}</option>
                ) : null}
                {reviewProviderModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                  </option>
                ))}
              </select>
            </SettingPanel>

            <SettingPanel label="Review reasoning">
              <select
                aria-label="Review reasoning"
                value={reviewReasoning ?? ""}
                disabled={setup.saving || !reviewProviderConfigured}
                onChange={(event) => {
                  const reasoning = reviewReasoningModes.find(
                    (mode) => mode === event.target.value,
                  );
                  setReviewDraft({
                    mode: "dedicated",
                    provider: reviewProvider,
                    model: reviewModel,
                    ...(reasoning ? { reasoning } : {}),
                  });
                }}
                className="h-10 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 text-sm text-slate-100 outline-none transition-colors focus:border-sky-500/40 disabled:opacity-50"
              >
                <option value="">Same as chat</option>
                {reviewReasoning &&
                !reviewReasoningModes.includes(reviewReasoning) ? (
                  <option value={reviewReasoning}>
                    {REASONING_LABELS[reviewReasoning]}
                  </option>
                ) : null}
                {reviewReasoningModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {REASONING_LABELS[mode]}
                  </option>
                ))}
              </select>
            </SettingPanel>
          </>
        ) : null}
      </SettingsCard>

      <SettingsAutoSaveStatus
        dirty={settingsDirty}
        dirtyText={dirtyText}
        cleanText="Agent execution settings are up to date"
        saving={setup.saving}
        onSaveNow={reviewDraftValid ? saveDirtySettings : undefined}
      />

      <SettingsStatus
        message={
          modelCatalogError
            ? { tone: "error", text: modelCatalogError }
            : normalizedReviewDraft.mode === "dedicated" &&
                !reviewProviderConfigured
              ? {
                  tone: "error",
                  text: `${getProviderLabel(reviewProvider)} needs an API key before it can run review passes.`,
                }
              : null
        }
      />
      <SettingsStatus
        message={setup.message?.tone === "success" ? null : setup.message}
      />
    </div>
  );
};
