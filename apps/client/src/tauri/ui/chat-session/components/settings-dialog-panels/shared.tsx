import {
  ArrowUpRight,
  Check,
  Eye,
  EyeOff,
  LoaderCircle,
  Undo2,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { Input } from "@machdoch/media-studio/tauri/ui/components/ui/input.js";
import { FloatingNotification } from "@machdoch/media-studio/tauri/ui/components/ui/notification.js";
import { ControlTooltip } from "@machdoch/media-studio/tauri/ui/components/ui/tooltip.js";
import { SubmitShortcut } from "@machdoch/media-studio/tauri/ui/components/ui/submit-shortcut.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import { useSettingsNavigationGuard } from "./navigation-guard";
import type { SettingsStatusMessage } from "./types";

export const SETTINGS_AUTO_SAVE_DEBOUNCE_MS = 650;
const SETTINGS_AUTO_SAVE_MAX_ATTEMPTS = 3;

export const rebaseDirtySettingsDraft = <TSettings extends object>(
  currentDraft: TSettings,
  previousSettings: TSettings,
  nextSettings: TSettings,
): TSettings => {
  const rebasedDraft = { ...nextSettings };

  for (const key of Object.keys(currentDraft) as Array<keyof TSettings>) {
    if (currentDraft[key] !== previousSettings[key]) {
      rebasedDraft[key] = currentDraft[key];
    }
  }

  return rebasedDraft;
};

export interface UseDebouncedAutoSaveParams {
  dirty: boolean;
  saving: boolean;
  signature: string;
  delayMs?: number;
  onSave: () => Promise<void> | void;
  suppressUnmountFlushRef?: RefObject<boolean>;
}

export const useDebouncedAutoSave = ({
  dirty,
  saving,
  signature,
  delayMs = SETTINGS_AUTO_SAVE_DEBOUNCE_MS,
  onSave,
  suppressUnmountFlushRef,
}: UseDebouncedAutoSaveParams): void => {
  const onSaveRef = useRef(onSave);
  const lastAttemptedSignatureRef = useRef<string | null>(null);
  const attemptCountRef = useRef(0);
  const activeSignatureRef = useRef(signature);
  const latestStateRef = useRef({ dirty, saving, signature });
  const previousSavingRef = useRef(saving);
  const [retrySequence, setRetrySequence] = useState(0);

  latestStateRef.current = { dirty, saving, signature };

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    const saveFinished = previousSavingRef.current && !saving;
    previousSavingRef.current = saving;

    if (!dirty) {
      lastAttemptedSignatureRef.current = null;
      attemptCountRef.current = 0;
      activeSignatureRef.current = signature;
      return;
    }

    if (activeSignatureRef.current !== signature) {
      activeSignatureRef.current = signature;
      attemptCountRef.current = 0;
      lastAttemptedSignatureRef.current = null;
    }

    if (saveFinished && lastAttemptedSignatureRef.current === signature) {
      // A completed save that left the same draft dirty failed or was
      // superseded. Allow it to be retried instead of suppressing that
      // signature forever.
      lastAttemptedSignatureRef.current = null;
    }

    if (
      saving ||
      lastAttemptedSignatureRef.current === signature ||
      attemptCountRef.current >= SETTINGS_AUTO_SAVE_MAX_ATTEMPTS
    ) {
      return;
    }

    const timeoutId = window.setTimeout(
      () => {
        lastAttemptedSignatureRef.current = signature;
        attemptCountRef.current += 1;
        void Promise.resolve(onSaveRef.current()).catch((error: unknown) => {
          console.error("Failed to auto-save settings", error);

          if (lastAttemptedSignatureRef.current === signature) {
            lastAttemptedSignatureRef.current = null;
            setRetrySequence((current) => current + 1);
          }
        });
      },
      delayMs * 2 ** attemptCountRef.current,
    );

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [delayMs, dirty, retrySequence, saving, signature]);

  useEffect(() => {
    return () => {
      const latest = latestStateRef.current;

      if (
        latest.dirty &&
        !latest.saving &&
        !suppressUnmountFlushRef?.current &&
        lastAttemptedSignatureRef.current !== latest.signature
      ) {
        lastAttemptedSignatureRef.current = latest.signature;
        void Promise.resolve(onSaveRef.current()).catch((error: unknown) => {
          console.error("Failed to flush settings during unmount", error);
        });
      }
    };
  }, [suppressUnmountFlushRef]);
};

const SettingsSectionTitleContext = createContext<string | null>(null);
const SettingsAdvancedVisibleContext = createContext(true);

export const SettingsAdvancedVisibilityProvider =
  SettingsAdvancedVisibleContext.Provider;

export const SettingsSectionTitleProvider =
  SettingsSectionTitleContext.Provider;

export interface SettingsCardProps {
  title: string;
  description?: string;
  advanced?: boolean;
  children: ReactNode;
  className?: string;
}

export const SettingsCard = ({
  title,
  description,
  advanced = false,
  children,
  className,
}: SettingsCardProps): JSX.Element | null => {
  const titleId = useId();
  const titleRepeatsSection = useContext(SettingsSectionTitleContext) === title;
  const advancedVisible = useContext(SettingsAdvancedVisibleContext);

  if (advanced && !advancedVisible) {
    return null;
  }

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "@container/settings-card grid min-w-0 content-start gap-2.5",
        className,
      )}
    >
      <div
        className={cn(
          "grid gap-0.5 px-1",
          titleRepeatsSection && !description && "sr-only",
        )}
      >
        <h3
          id={titleId}
          className={cn(
            "text-sm font-semibold text-slate-200",
            titleRepeatsSection && "sr-only",
          )}
        >
          {title}
        </h3>
        {description ? (
          <p className="text-xs leading-5 text-slate-400">{description}</p>
        ) : null}
      </div>
      <div className="grid min-w-0 rounded-xl border border-slate-800/80 bg-slate-900/40 px-4 shadow-sm shadow-black/10 sm:px-5 [&>[data-setting-panel]:not(:has(~[data-setting-panel]))]:border-b-0">
        {children}
      </div>
    </section>
  );
};

export interface SettingPanelProps {
  label: string;
  detail?: string;
  advanced?: boolean;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}

export const SettingPanel = ({
  label,
  detail,
  advanced = false,
  children,
  className,
  contentClassName,
}: SettingPanelProps): JSX.Element | null => {
  const advancedVisible = useContext(SettingsAdvancedVisibleContext);

  if (advanced && !advancedVisible) {
    return null;
  }

  return (
    <div
      data-setting-panel
      data-setting-label={label}
      className={cn(
        "grid min-w-0 gap-2.5 border-b border-slate-800/70 py-3.5 last:border-b-0 @min-[36rem]/settings-card:grid-cols-[minmax(12rem,0.85fr)_minmax(0,1.5fr)] @min-[36rem]/settings-card:items-center @min-[36rem]/settings-card:gap-8",
        className,
      )}
    >
      <div className="grid gap-1">
        <p className="text-[13px] font-medium text-slate-200">{label}</p>
        {detail ? (
          <p className="text-xs leading-5 text-slate-400">{detail}</p>
        ) : null}
      </div>
      <div className={cn("relative min-w-0", contentClassName)}>{children}</div>
    </div>
  );
};

export const SettingFieldMessage = ({
  id,
  tone = "error",
  children,
}: {
  id?: string;
  tone?: "error" | "warning" | "hint";
  children: string;
}): JSX.Element => (
  <p
    id={id}
    role={tone === "error" ? "alert" : "note"}
    title={children}
    className={cn(
      "absolute left-0 top-full w-max max-w-full truncate text-[11px] leading-3.5",
      {
        error: "text-rose-300",
        warning: "text-amber-200",
        hint: "text-slate-400",
      }[tone],
    )}
  >
    {children}
  </p>
);

export interface ChoiceOption<TValue extends string> {
  value: TValue;
  label: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
}

export interface ChoiceButtonsProps<TValue extends string> {
  value: TValue;
  options: ReadonlyArray<ChoiceOption<TValue>>;
  label?: string;
  disabled?: boolean;
  onChange: (value: TValue) => void;
}

export function ChoiceButtons<TValue extends string>({
  value,
  options,
  label,
  disabled = false,
  onChange,
}: ChoiceButtonsProps<TValue>): JSX.Element {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex max-w-full flex-wrap rounded-lg border border-slate-800 bg-slate-950/90 p-0.5"
    >
      {options.map((option) => {
        const selected = value === option.value;
        const optionDisabled = disabled || option.disabled;
        const button = (
          <Button
            key={option.value}
            type="button"
            variant="outline"
            aria-label={option.ariaLabel}
            tooltip={optionDisabled ? undefined : option.title}
            aria-pressed={selected}
            disabled={optionDisabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-8 shrink-0 rounded-md border-transparent bg-transparent px-3 text-[13px] font-medium text-slate-400 shadow-none hover:bg-slate-900 hover:text-slate-100 disabled:opacity-40",
              selected &&
                "border-[var(--app-border-strong)] bg-[var(--app-surface-raised)] text-[var(--app-text)] hover:bg-[var(--app-surface-raised)]",
            )}
          >
            {option.label}
          </Button>
        );

        return optionDisabled && option.title ? (
          <ControlTooltip key={option.value} content={option.title}>
            <span className="inline-flex">{button}</span>
          </ControlTooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}

export interface SettingsProviderChoiceProps<TValue extends string> {
  label: string;
  detail?: string;
  warning?: string | undefined;
  value: TValue;
  options: ReadonlyArray<ChoiceOption<TValue>>;
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
  onChange: (value: TValue) => Promise<void> | void;
}

export function SettingsProviderChoice<TValue extends string>({
  label,
  detail,
  warning,
  value,
  options,
  disabled,
  className,
  contentClassName,
  onChange,
}: SettingsProviderChoiceProps<TValue>): JSX.Element {
  return (
    <SettingPanel
      label={label}
      detail={detail}
      className={className}
      contentClassName={contentClassName}
    >
      <ChoiceButtons
        value={value}
        options={options}
        label={label}
        disabled={disabled}
        onChange={(nextValue) => {
          void onChange(nextValue);
        }}
      />
      {warning ? (
        <SettingFieldMessage tone="warning">{warning}</SettingFieldMessage>
      ) : null}
    </SettingPanel>
  );
}

export const SettingsStatus = ({
  message,
}: {
  message: SettingsStatusMessage | null;
}): JSX.Element | null => {
  const messageKey = message && `${message.tone}:${message.text}`;
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  if (messageKey === null && dismissedKey !== null) {
    setDismissedKey(null);
  }

  if (!message || messageKey === dismissedKey) {
    return null;
  }

  return (
    <FloatingNotification
      tone={message.tone}
      onDismiss={() => setDismissedKey(messageKey)}
    >
      {message.text}
    </FloatingNotification>
  );
};

const getApiKeyValidationMessage = (
  providerLabel: string,
  draftKey: string,
  showValidation: boolean,
): SettingsStatusMessage | null => {
  if (!showValidation || draftKey.trim().length > 0) {
    return null;
  }

  return {
    tone: "error",
    text: `Enter a valid ${providerLabel} API key.`,
  };
};

export interface SettingsAutoSaveStatusProps {
  dirty: boolean;
  dirtyText: string;
  cleanText: string;
  saving: boolean;
  savingText?: string;
  message?: SettingsStatusMessage | null;
  onSaveNow?: () => Promise<void> | void;
  saveLabel?: string;
}

export const SettingsAutoSaveStatus = ({
  dirty,
  dirtyText,
  cleanText,
  saving,
  savingText = "Saving changes…",
  message = null,
  onSaveNow,
  saveLabel = "Save now",
}: SettingsAutoSaveStatusProps): JSX.Element => {
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    if (dirty || saving) {
      setChanged(true);
      return;
    }
    const timeout = window.setTimeout(() => setChanged(false), 3000);
    return () => window.clearTimeout(timeout);
  }, [dirty, saving]);

  const visible = dirty || saving || (changed && Boolean(cleanText));
  const shownMessage = saving ? null : message;
  return (
    <div className="flex h-11 items-center justify-between gap-2">
      <p
        role={shownMessage?.tone === "error" ? "alert" : "status"}
        aria-live={shownMessage?.tone === "error" ? "assertive" : "polite"}
        className={cn(
          "flex min-w-0 items-center gap-2 text-sm leading-5 text-slate-400",
          shownMessage?.tone === "error" && "text-rose-300",
        )}
      >
        {shownMessage ? (
          <span className="line-clamp-2" title={shownMessage.text}>
            {shownMessage.text}
          </span>
        ) : visible ? (
          <>
            {saving ? (
              <LoaderCircle
                aria-hidden="true"
                className="size-4 shrink-0 animate-spin"
              />
            ) : !dirty ? (
              <Check aria-hidden="true" className="size-4 shrink-0" />
            ) : null}
            <span className="line-clamp-2">
              {saving ? savingText : dirty ? dirtyText : cleanText}
            </span>
          </>
        ) : null}
      </p>
      {dirty && onSaveNow ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={() => {
            void onSaveNow();
          }}
          className="shrink-0 border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 hover:text-white"
        >
          {saveLabel}
        </Button>
      ) : null}
    </div>
  );
};

export const SettingsStickySaveStatus = (
  props: Omit<SettingsAutoSaveStatusProps, "cleanText">,
): JSX.Element => (
  <div
    className={cn(
      "sticky bottom-0 z-10 rounded-xl border px-4",
      props.dirty || props.saving || props.message
        ? "border-slate-800 bg-slate-950/95 shadow-lg shadow-black/20"
        : "pointer-events-none border-transparent",
    )}
  >
    <SettingsAutoSaveStatus {...props} cleanText="" />
  </div>
);

export interface CredentialPortalAction {
  label: string;
  title?: string;
  onClick: () => Promise<void> | void;
}

export interface SettingsCredentialFormProps {
  resetKey: string;
  providerLabel: string;
  keyValue: string;
  loading?: boolean;
  saving: boolean;
  message: SettingsStatusMessage | null;
  dirtyText: string;
  cleanText: string;
  keyLabel?: string;
  placeholder?: string;
  portalAction?: CredentialPortalAction;
  onDirtyChange?: (dirty: boolean) => void;
  onSave: (keyValue: string) => Promise<boolean> | boolean;
}

export const SettingsCredentialForm = ({
  resetKey,
  providerLabel,
  keyValue,
  loading = false,
  saving,
  message,
  dirtyText,
  cleanText,
  keyLabel,
  placeholder,
  portalAction,
  onDirtyChange,
  onSave,
}: SettingsCredentialFormProps): JSX.Element => {
  const [draftKey, setDraftKey] = useState(keyValue);
  const [savedKey, setSavedKey] = useState(keyValue.trim());
  const [lastExternalKey, setLastExternalKey] = useState(keyValue);
  const [keyVisible, setKeyVisible] = useState(false);
  const lastResetKeyRef = useRef(resetKey);
  const draftKeyRef = useRef(draftKey);
  const editRevisionRef = useRef(0);
  const suppressUnmountFlushRef = useRef(false);
  const normalizedDraftKey = draftKey.trim();
  const keyDirty = normalizedDraftKey !== savedKey;
  const validationMessage = getApiKeyValidationMessage(
    providerLabel,
    draftKey,
    keyDirty,
  );

  useSettingsNavigationGuard({
    dirty: keyDirty || saving,
    title: saving
      ? `Saving ${providerLabel} API key`
      : `Unsaved ${providerLabel} API key`,
    description: saving
      ? "Wait for the current credential save to finish before leaving this section."
      : "The edited credential has not been saved. Discard it to leave this section.",
    canDiscard: !saving,
    onDiscard: () => {
      suppressUnmountFlushRef.current = true;
      editRevisionRef.current += 1;
      draftKeyRef.current = savedKey;
      setDraftKey(savedKey);
      setKeyVisible(false);
    },
  });

  useEffect(() => {
    onDirtyChange?.(keyDirty);
  }, [keyDirty, onDirtyChange]);

  useEffect(() => {
    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      setDraftKey(keyValue);
      setSavedKey(keyValue.trim());
      setLastExternalKey(keyValue);
      setKeyVisible(false);
      draftKeyRef.current = keyValue;
      editRevisionRef.current += 1;
      return;
    }

    if (keyValue === lastExternalKey) {
      return;
    }

    setDraftKey((currentDraft) => {
      const nextDraft =
        currentDraft.trim() === savedKey ? keyValue : currentDraft;
      draftKeyRef.current = nextDraft;
      return nextDraft;
    });
    setSavedKey(keyValue.trim());
    setLastExternalKey(keyValue);
  }, [keyValue, lastExternalKey, resetKey, savedKey]);

  const updateDraftKey = (value: string): void => {
    editRevisionRef.current += 1;
    draftKeyRef.current = value;
    setDraftKey(value);
  };

  const persistDraftKey = async (): Promise<void> => {
    if (loading || normalizedDraftKey.length === 0) {
      return;
    }

    const submittedKey = normalizedDraftKey;
    const submittedRevision = editRevisionRef.current;
    const saved = await onSave(submittedKey);

    if (saved) {
      setSavedKey(submittedKey);

      if (
        editRevisionRef.current === submittedRevision &&
        draftKeyRef.current.trim() === submittedKey
      ) {
        draftKeyRef.current = submittedKey;
        setDraftKey(submittedKey);
      }
    }
  };

  useDebouncedAutoSave({
    dirty: keyDirty && normalizedDraftKey.length > 0 && !validationMessage,
    saving: saving || loading,
    signature: `${resetKey}:${normalizedDraftKey}`,
    onSave: persistDraftKey,
    suppressUnmountFlushRef,
  });

  return (
    <>
      <SettingPanel label={keyLabel ?? `${providerLabel} API key`}>
        <SubmitShortcut
          asChild
          onSubmitShortcut={() => {
            if (keyDirty && !saving) void persistDraftKey();
          }}
        >
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Input
                type={keyVisible ? "text" : "password"}
                value={draftKey}
                onChange={(event) => {
                  updateDraftKey(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.ctrlKey &&
                    !event.metaKey
                  ) {
                    event.preventDefault();
                    void persistDraftKey();
                  }
                }}
                placeholder={
                  placeholder ?? `Paste your ${providerLabel} API key`
                }
                autoComplete="off"
                spellCheck={false}
                aria-label={keyLabel ?? `${providerLabel} API key`}
                aria-invalid={validationMessage ? true : undefined}
                className="h-10 rounded-lg border-slate-800 bg-slate-950 pr-10 text-slate-100 placeholder:text-slate-500"
              />
              {keyDirty ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Restore saved key"
                  tooltip="Restore saved key"
                  disabled={saving || loading}
                  onClick={() => {
                    editRevisionRef.current += 1;
                    draftKeyRef.current = savedKey;
                    setDraftKey(savedKey);
                    setKeyVisible(false);
                  }}
                  className="absolute inset-y-1 right-1 text-slate-400 hover:bg-slate-900 hover:text-slate-100"
                >
                  <Undo2 className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={`${keyVisible ? "Hide" : "Show"} ${providerLabel} API key`}
              tooltip={`${keyVisible ? "Hide" : "Show"} ${providerLabel} API key`}
              onClick={() => setKeyVisible((visible) => !visible)}
              disabled={draftKey.trim().length === 0}
              className="h-10 w-10 rounded-lg border-slate-800 bg-slate-950 text-slate-300 hover:bg-slate-900 hover:text-slate-100 disabled:opacity-40"
            >
              {keyVisible ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </Button>
            {portalAction ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={portalAction.label}
                tooltip={portalAction.title ?? portalAction.label}
                onClick={() => {
                  void portalAction.onClick();
                }}
                className="h-10 w-10 rounded-lg border border-slate-800 bg-slate-950 text-slate-400 hover:bg-slate-900 hover:text-slate-100"
              >
                <ArrowUpRight className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
        </SubmitShortcut>
      </SettingPanel>

      <SettingsAutoSaveStatus
        dirty={keyDirty}
        dirtyText={dirtyText}
        cleanText={savedKey ? cleanText : ""}
        saving={saving || loading}
        savingText={loading ? "Loading saved key…" : undefined}
        message={
          validationMessage ?? (message?.tone === "success" ? null : message)
        }
        saveLabel="Save key"
        onSaveNow={normalizedDraftKey.length > 0 ? persistDraftKey : undefined}
      />
    </>
  );
};
