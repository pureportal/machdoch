import { FileText, LoaderCircle, Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
} from "react";
import type {
  InstructionMutationInput,
  InstructionProfileView,
  InstructionTagRule,
} from "@machdoch/fleet-protocol/instruction-contract";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { EmptyState } from "@machdoch/media-studio/tauri/ui/components/ui/empty-state.js";
import { FloatingNotification } from "@machdoch/media-studio/tauri/ui/components/ui/notification.js";
import { InstructionEditor } from "./instruction-editor";
import { InstructionFileList } from "./instruction-file-list";
import {
  createInstructionAiTask,
  extractInstructionAiBody,
} from "./instruction-ai";
import {
  isInstructionFormDirty,
  validateInstructionForm,
  type InstructionFormBaseline,
  type InstructionFormDraft,
} from "./instruction-form";
import {
  countInstructionFiles,
  filterInstructionFiles,
  instructionActivation,
  instructionWorkspaceReach,
  type InstructionActivation,
} from "./instruction-library-model";
import { createEmptyTagGroup } from "./tag-rule-editor";
import { useInstructionCommands } from "./use-instruction-commands";
import type {
  ContentMode,
  FileFilter,
  InstructionManagementControls,
  InstructionRuntime,
} from "./types";

export const InstructionManager = ({
  setup,
  runtime,
  onDirtyChange,
}: {
  setup: InstructionManagementControls;
  runtime: InstructionRuntime;
  onDirtyChange?: (dirty: boolean) => void;
}): JSX.Element => {
  const dirtyRef = useRef(false);
  const discardOnRefreshRef = useRef(false);
  const loadedProfileRef = useRef<InstructionProfileView | null>(null);
  const [baseline, setBaseline] = useState<InstructionFormBaseline | null>(
    null,
  );
  const [editingRevision, setEditingRevision] = useState<number | null>(null);
  const registry = setup.registry;
  const files = registry?.profiles ?? [];
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FileFilter>("all");
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [global, setGlobal] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraftPending, setTagDraftPending] = useState(false);
  const [match, setMatch] = useState<InstructionTagRule | null>(null);
  const [contentMode, setContentMode] = useState<ContentMode>("edit");
  const [aiRequest, setAiRequest] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiCancelling, setAiCancelling] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [dismissedMessage, setDismissedMessage] =
    useState<InstructionManagementControls["message"]>(null);
  const [dismissedProblem, setDismissedProblem] = useState<string | null>(null);
  const aiTaskIdRef = useRef<string | null>(null);
  const previousSelectionRef = useRef<string | null>(null);
  const validationErrorId = useId();
  const pendingTagMessageId = useId();

  useEffect(() => {
    void setup.onRefresh();
  }, [setup.onRefresh]);

  useEffect(() => {
    if (
      !creating &&
      (!dirtyRef.current || discardOnRefreshRef.current) &&
      (!selectedFileId || !files.some((file) => file.id === selectedFileId))
    ) {
      setSelectedFileId(files[0]?.id ?? null);
    }
  }, [creating, files, selectedFileId]);

  const selectedFile =
    files.find((file) => file.id === selectedFileId) ??
    (loadedProfileRef.current?.id === selectedFileId
      ? loadedProfileRef.current
      : null);

  const loadProfile = useCallback(
    (profile: InstructionProfileView, revision: number): void => {
      loadedProfileRef.current = profile;
      discardOnRefreshRef.current = false;
      setBaseline({
        id: profile.id,
        name: profile.name,
        description: profile.description ?? "",
        body: profile.body ?? "",
        enabled: profile.enabled,
        global: profile.global,
        tags: [...profile.tags],
        match: profile.match ? structuredClone(profile.match) : null,
      });
      setEditingRevision(revision);
      setName(profile.name);
      setDescription(profile.description ?? "");
      setBody(profile.body ?? "");
      setEnabled(profile.enabled);
      setGlobal(profile.global);
      setTags([...profile.tags]);
      setTagDraftPending(false);
      setMatch(profile.match ? structuredClone(profile.match) : null);
      setAiRequest("");
      setAiError(null);
    },
    [],
  );

  const draft: InstructionFormDraft = useMemo(
    () => ({ name, description, body, enabled, global, tags, match }),
    [body, description, enabled, global, match, name, tags],
  );
  const dirty =
    tagDraftPending ||
    isInstructionFormDirty(creating ? null : baseline, draft);

  dirtyRef.current = dirty;
  useEffect(() => {
    if (!selectedFile || creating || !registry) return;
    if (
      dirty &&
      baseline?.id === selectedFile.id &&
      !discardOnRefreshRef.current
    )
      return;
    loadProfile(selectedFile, registry.revision);
  }, [
    selectedFile,
    registry?.revision,
    creating,
    dirty,
    baseline?.id,
    loadProfile,
  ]);

  useEffect(() => {
    onDirtyChange?.(dirty || aiBusy);
  }, [aiBusy, dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useEffect(
    () => () => {
      const taskId = aiTaskIdRef.current;
      if (taskId)
        void runtime
          .cancelAiTask(taskId)
          .catch((error: unknown) =>
            console.error("Instruction assistance cancellation failed", error),
          );
    },
    [runtime],
  );

  const validationError = validateInstructionForm(draft);
  const nameInvalid = Boolean(
    dirty &&
    (validationError === "Enter a name." ||
      validationError?.startsWith("Name ")),
  );
  const descriptionInvalid = Boolean(
    dirty && validationError?.startsWith("Description "),
  );
  const bodyInvalid = Boolean(
    dirty &&
    (validationError?.startsWith("Instruction content") ||
      validationError?.startsWith("Enter instruction")),
  );
  const matchInvalid = Boolean(
    dirty &&
    match !== null &&
    validationError &&
    !nameInvalid &&
    !descriptionInvalid &&
    !bodyInvalid,
  );

  const mutate = async (input: InstructionMutationInput) =>
    await setup.onSave(input);

  const confirmDiscard = (): boolean =>
    !dirty || window.confirm("Discard unsaved instruction changes?");

  const startFile = (): void => {
    if (setup.saving || aiBusy || !confirmDiscard()) return;
    previousSelectionRef.current = selectedFileId;
    setCreating(true);
    setBaseline(null);
    setEditingRevision(registry?.revision ?? null);
    setSelectedFileId(null);
    setName("");
    setDescription("");
    setBody("");
    setEnabled(true);
    setGlobal(false);
    setTags([]);
    setTagDraftPending(false);
    setMatch(null);
    setContentMode("edit");
    setAiRequest("");
    setAiError(null);
  };

  const selectFile = (fileId: string): void => {
    if (
      setup.saving ||
      aiBusy ||
      (!creating && selectedFileId === fileId) ||
      !confirmDiscard()
    )
      return;
    setCreating(false);
    setSelectedFileId(fileId);
    setTagDraftPending(false);
  };

  const cancelCreate = (): void => {
    if (!confirmDiscard()) return;
    const previous = previousSelectionRef.current;
    setCreating(false);
    setTagDraftPending(false);
    setSelectedFileId(
      previous && files.some((file) => file.id === previous)
        ? previous
        : (files[0]?.id ?? null),
    );
  };

  const discardChanges = (): void => {
    if (creating) {
      cancelCreate();
      return;
    }
    if (!selectedFile || !confirmDiscard()) return;
    if (registry) loadProfile(selectedFile, registry.revision);
  };

  const refresh = (): void => {
    if (setup.saving || aiBusy || !confirmDiscard()) return;
    discardOnRefreshRef.current = true;
    void setup.onRefresh();
  };

  const filteredFiles = useMemo(
    () => filterInstructionFiles(files, filter, query),
    [files, filter, query],
  );
  const fileCounts = useMemo(() => countInstructionFiles(files), [files]);

  const saveFile = async (): Promise<void> => {
    if (
      !registry ||
      setup.saving ||
      aiBusy ||
      registry.libraryError ||
      registry.recovery?.primaryValid === false ||
      tagDraftPending ||
      validationError ||
      !dirty
    )
      return;
    const fileEnabled = global ? true : enabled;
    const ok = await mutate(
      selectedFile
        ? {
            operation: "profile-edit",
            profileId: selectedFile.id,
            name,
            description,
            body,
            enabled: fileEnabled,
            global,
            tags,
            match: global ? null : match,
            expectedRevision: editingRevision ?? registry.revision,
          }
        : {
            operation: "profile-create",
            name,
            description,
            body,
            enabled: fileEnabled,
            global,
            tags,
            ...(global || match === null ? {} : { match }),
            expectedRevision: editingRevision ?? registry.revision,
          },
    );
    if (ok !== false) {
      const savedId = ok?.profile?.id ?? selectedFile?.id;
      if (savedId) setBaseline({ id: savedId, ...draft });
      setEditingRevision(ok?.library?.revision ?? registry.revision);
      setCreating(false);
      setSelectedFileId(ok?.profile?.id ?? selectedFile?.id ?? null);
    }
  };

  const runAiAssist = async (): Promise<void> => {
    if (setup.saving || aiBusy || !name.trim() || !setup.workspaceRoot) return;
    const taskId = crypto.randomUUID();
    aiTaskIdRef.current = taskId;
    setAiBusy(true);
    setAiCancelling(false);
    setAiError(null);
    try {
      const response = await runtime.runAiTask(
        setup.workspaceRoot,
        createInstructionAiTask({
          mode: body.trim() ? "improve" : "create",
          name,
          ...(description.trim() ? { description } : {}),
          body,
          ...(aiRequest.trim() ? { request: aiRequest } : {}),
        }),
        taskId,
      );
      const nextBody = extractInstructionAiBody(response);
      if (!nextBody) {
        throw new Error("AI assistance did not return an instruction file.");
      }
      setBody(nextBody);
      setAiRequest("");
      setContentMode((mode) => (mode === "preview" ? "edit" : mode));
    } catch (error) {
      setAiError(error instanceof Error ? error.message : String(error));
    } finally {
      if (aiTaskIdRef.current === taskId) aiTaskIdRef.current = null;
      setAiBusy(false);
      setAiCancelling(false);
    }
  };

  const cancelAiAssist = async (): Promise<void> => {
    const taskId = aiTaskIdRef.current;
    if (!taskId || aiCancelling) return;
    setAiCancelling(true);
    try {
      await runtime.cancelAiTask(taskId);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : String(error));
      setAiCancelling(false);
    }
  };

  const editing = creating || selectedFile !== null;
  const recovery = registry?.recovery;
  const hasManualAssignments = Boolean(selectedFile?.manualAssignmentCount);
  const busy = setup.saving || aiBusy;
  const libraryUnavailable = Boolean(
    !registry || registry.libraryError || recovery?.primaryValid === false,
  );
  const formDisabled = setup.loading || busy || libraryUnavailable;

  const duplicateFile = async (): Promise<void> => {
    if (
      !registry ||
      !selectedFile ||
      dirty ||
      setup.saving ||
      aiBusy ||
      libraryUnavailable
    )
      return;
    const result = await mutate({
      operation: "profile-duplicate",
      profileId: selectedFile.id,
      expectedRevision: registry.revision,
    });
    if (result !== false && result?.profile?.id) {
      setSelectedFileId(result.profile.id);
    }
  };

  const deleteFile = async (): Promise<void> => {
    if (
      !registry ||
      !selectedFile ||
      dirty ||
      setup.saving ||
      aiBusy ||
      libraryUnavailable ||
      hasManualAssignments
    )
      return;
    if (
      !window.confirm(`Delete "${selectedFile.name}"? This cannot be undone.`)
    )
      return;
    const deletedId = selectedFile.id;
    const result = await mutate({
      operation: "profile-delete",
      profileId: deletedId,
      expectedRevision: registry.revision,
    });
    if (result !== false) {
      setSelectedFileId(null);
    }
  };

  const restoreRecovery = (): void => {
    if (!recovery?.backupValid || !recovery.backupDigest || busy) return;
    void mutate({
      operation: "recovery-restore",
      expectedDigest: recovery.backupDigest,
    });
  };

  const resetRecovery = (): void => {
    if (!recovery?.resetDigest || busy) return;
    if (
      !window.confirm(
        "Preserve the corrupt file and create an empty instruction library?",
      )
    )
      return;
    void mutate({
      operation: "recovery-reset",
      expectedDigest: recovery.resetDigest,
    });
  };

  const setGlobalMode = (nextGlobal: boolean): void => {
    if (formDisabled || hasManualAssignments) return;
    setGlobal(nextGlobal);
    if (nextGlobal) {
      setEnabled(true);
      setMatch(null);
    }
  };

  const setActivation = (next: InstructionActivation): void => {
    if (formDisabled || hasManualAssignments) return;
    if (next === "global") {
      setGlobalMode(true);
      return;
    }
    setGlobal(false);
    setMatch(next === "tag-match" ? (match ?? createEmptyTagGroup()) : null);
  };

  const enableBlockedReason = (file: InstructionProfileView): string | null => {
    if (file.global) return "Global files are always on.";
    if (dirty || creating) return "Save or discard changes first.";
    if (busy || setup.loading || libraryUnavailable) return "";
    return null;
  };

  const toggleFileEnabled = (
    file: InstructionProfileView,
    nextEnabled: boolean,
  ): void => {
    if (!registry || enableBlockedReason(file) !== null) return;
    void mutate({
      operation: "profile-edit",
      profileId: file.id,
      enabled: nextEnabled,
      expectedRevision: registry.revision,
    });
  };

  const activation = instructionActivation({ global, match });
  const selectedProfileId = creating ? null : (selectedFile?.id ?? null);
  const workspaces = registry?.workspaces;
  const reach = useMemo(
    () =>
      instructionWorkspaceReach(
        { id: selectedProfileId, global, match },
        workspaces ?? [],
      ),
    [global, match, selectedProfileId, workspaces],
  );

  useInstructionCommands({
    files,
    filteredFiles,
    selectedFileId,
    selectedFile,
    filter,
    contentMode,
    creating,
    dirty,
    enabled,
    global,
    match,
    name,
    body,
    aiBusy,
    aiCancelling,
    formDisabled,
    hasManualAssignments,
    validationError,
    tagDraftPending,
    libraryUnavailable,
    setup,
    recovery,
    startFile,
    selectFile,
    refresh,
    saveFile,
    discardChanges,
    duplicateFile,
    deleteFile,
    restoreRecovery,
    resetRecovery,
    setFilter,
    setContentMode,
    setEnabled,
    setGlobalMode,
    setMatch,
    runAiAssist,
    cancelAiAssist,
  });

  const retryLibrary = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={setup.loading || busy}
      onClick={refresh}
    >
      Retry
    </Button>
  );
  const libraryProblem =
    recovery && !recovery.primaryValid
      ? {
          message: recovery.errorMessage ?? "Instruction library unavailable.",
          actions: (
            <>
              {recovery.backupValid && recovery.backupDigest ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={restoreRecovery}
                >
                  Restore
                </Button>
              ) : null}
              {recovery.resetDigest ? (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy}
                  onClick={resetRecovery}
                >
                  Reset
                </Button>
              ) : null}
            </>
          ),
        }
      : registry?.libraryError
        ? { message: registry.libraryError, actions: retryLibrary }
        : recovery?.errorCode ===
            "INSTRUCTION_LIBRARY_RECOVERY_STATUS_UNAVAILABLE"
          ? {
              message:
                recovery.errorMessage ?? "Recovery status could not be loaded.",
              actions: retryLibrary,
            }
          : null;

  return (
    <main className="app-management-view flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
      {setup.message && setup.message !== dismissedMessage ? (
        <FloatingNotification
          tone={setup.message.tone}
          onDismiss={() => setDismissedMessage(setup.message)}
        >
          {setup.message.text}
        </FloatingNotification>
      ) : null}
      {libraryProblem &&
      (editing || !libraryUnavailable) &&
      libraryProblem.message !== dismissedProblem ? (
        <FloatingNotification
          tone="error"
          onDismiss={() => setDismissedProblem(libraryProblem.message)}
        >
          {libraryProblem.message}
          <span className="mt-2 flex gap-2">{libraryProblem.actions}</span>
        </FloatingNotification>
      ) : null}

      <div className="app-management-panes grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(12rem,32vh)_minmax(0,1fr)] lg:grid-cols-[20rem_minmax(0,1fr)] lg:grid-rows-1">
        <InstructionFileList
          files={files}
          filteredFiles={filteredFiles}
          counts={fileCounts}
          query={query}
          filter={filter}
          selectedFileId={creating ? null : selectedFileId}
          loading={setup.loading}
          busy={busy}
          libraryUnavailable={libraryUnavailable}
          enableBlockedReason={enableBlockedReason}
          onQueryChange={setQuery}
          onFilterChange={setFilter}
          onNew={startFile}
          onRefresh={refresh}
          onSelect={selectFile}
          onToggleEnabled={toggleFileEnabled}
        />

        <section className="flex min-h-0 min-w-0 flex-col">
          {editing ? (
            <InstructionEditor
              title={
                name.trim() ||
                (creating ? "New instruction file" : (selectedFile?.name ?? ""))
              }
              creating={creating}
              activation={activation}
              enabled={enabled}
              dirty={dirty}
              canSave={
                !formDisabled &&
                !tagDraftPending &&
                dirty &&
                validationError === null
              }
              formDisabled={formDisabled}
              canManageFile={Boolean(selectedFile && registry && !creating)}
              deleteBlocked={hasManualAssignments}
              validationError={validationError}
              validationErrorId={validationErrorId}
              pendingTagMessageId={pendingTagMessageId}
              tagDraftPending={tagDraftPending}
              bodyInvalid={bodyInvalid}
              body={body}
              contentMode={contentMode}
              aiRequest={aiRequest}
              aiBusy={aiBusy}
              aiCancelling={aiCancelling}
              aiError={aiError}
              aiUnavailableReason={
                !setup.workspaceRoot
                  ? "Select a workspace to use AI editing."
                  : !name.trim()
                    ? "Enter a name first."
                    : null
              }
              runtime={runtime}
              details={{
                name,
                description,
                activation,
                match,
                tags,
                reach,
                workspaceCount: workspaces?.length ?? 0,
                formDisabled,
                activationLocked: hasManualAssignments,
                nameInvalid,
                descriptionInvalid,
                matchInvalid,
                tagDraftPending,
                validationErrorId,
                pendingTagMessageId,
                onNameChange: setName,
                onDescriptionChange: setDescription,
                onActivationChange: setActivation,
                onMatchChange: setMatch,
                onTagsChange: setTags,
                onTagDraftPendingChange: setTagDraftPending,
              }}
              onEnabledChange={setEnabled}
              onSave={() => void saveFile()}
              onDiscard={discardChanges}
              onDuplicate={() => void duplicateFile()}
              onDelete={() => void deleteFile()}
              onBodyChange={setBody}
              onContentModeChange={setContentMode}
              onAiRequestChange={setAiRequest}
              onAiRun={() => void runAiAssist()}
              onAiCancel={() => void cancelAiAssist()}
              onAiErrorDismiss={() => setAiError(null)}
            />
          ) : (
            <div className="grid flex-1 place-items-center p-6">
              {setup.loading && !registry ? (
                <LoaderCircle className="size-5 animate-spin text-slate-500" />
              ) : (
                <EmptyState
                  icon={FileText}
                  role={libraryUnavailable ? "alert" : undefined}
                  description={
                    libraryUnavailable ? libraryProblem?.message : undefined
                  }
                  title={
                    libraryUnavailable
                      ? "Instruction library unavailable"
                      : "No instruction files"
                  }
                  action={
                    libraryUnavailable ? (
                      libraryProblem ? (
                        <div className="flex gap-2">
                          {libraryProblem.actions}
                        </div>
                      ) : undefined
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={formDisabled}
                        onClick={startFile}
                      >
                        <Plus className="size-4" />
                        New file
                      </Button>
                    )
                  }
                />
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
};
