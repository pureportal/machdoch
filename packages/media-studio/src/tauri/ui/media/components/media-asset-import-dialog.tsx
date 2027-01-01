import { isRemoteMedia, pickedFileName } from "../media-platform";
import { MEDIA_MODEL_ARCHITECTURES } from "../../../../core/media/model-architectures.js";
import { openMediaModelProfile } from "../../../../core/media/open-model-profiles.js";
import { getCurrentWindow, type DragDropEvent } from "@tauri-apps/api/window";
import { open as openDialog } from "../media-platform";
import { Eye, FileUp, Import, LoaderCircle, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import {
  inferMediaAssetImportType,
  listCompatibleMediaAssetImportTypes,
  parseMediaAssetImportFilename,
  type MediaAssetImportProgress,
  type MediaAssetImportType,
} from "../../../../core/media/asset-import.js";
import {
  createEmptyMediaGenerationAssetMetadata,
  isMediaCivitaiSourceUrl,
  normalizeMediaExternalLink,
  normalizeMediaTriggerWords,
  parseMediaTriggerWords,
} from "../../../../core/media/asset-metadata.js";
import type {
  ImportMediaLocalModelRequest,
  ImportMediaModelAddonRequest,
  MediaAssetImportResult,
  MediaAssetCategory,
  MediaAssetRecord,
  MediaCivitaiModelAddonInspection,
  MediaGenerationAssetMetadata,
  MediaCivitaiSampleImage,
  MediaLocalModelArchitecture,
  MediaLocalModelImportInspection,
  MediaModelAddonImportInspection,
} from "../../../../core/media/contracts.js";
import { Button } from "../../components/ui/button";
import {
  SUBMIT_SHORTCUT_ACTION_PROPS,
  SubmitShortcut,
} from "../../components/ui/submit-shortcut";
import { ControlTooltip } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { MediaCategoryPicker } from "./media-category-picker";
import { MediaSampleImagesInput } from "./media-sample-images-input";
import { MediaStudentSetup } from "./media-student-setup";
import { MediaExternalLink } from "./media-external-link";

interface MediaAssetImportDialogProps {
  initialPath?: string;
  initialArchitecture?: MediaLocalModelArchitecture;
  initialType?: MediaAssetImportType;
  initialDisplayName?: string;
  configure?: boolean;
  assets: readonly MediaAssetRecord[];
  categories: readonly MediaAssetCategory[];
  loading: boolean;
  progress: MediaAssetImportProgress | null;
  modelInspection: MediaLocalModelImportInspection | null;
  addonInspection: MediaModelAddonImportInspection | null;
  civitaiInspection: MediaCivitaiModelAddonInspection | null;
  error: string | null;
  onInspectModel: (path: string) => void;
  onInspectAddon: (path: string) => void;
  onInspectCivitai: (source: string) => void;
  onImportMedia: (
    path: string,
    metadata: MediaGenerationAssetMetadata,
  ) => Promise<MediaAssetImportResult | null>;
  onImportModel: (
    request: ImportMediaLocalModelRequest,
    metadata: MediaGenerationAssetMetadata,
  ) => Promise<boolean>;
  onImportAddon: (
    request: ImportMediaModelAddonRequest,
    metadata: MediaGenerationAssetMetadata,
  ) => Promise<boolean>;
  onImportSampleUrl: (url: string) => Promise<MediaAssetImportResult | null>;
  onViewResource: (resourceId: string) => void;
  onDismissInspection: () => void;
  onManageCategories: () => void;
  onClose: () => void;
}

const IMPORT_TYPES: ReadonlyArray<{
  id: MediaAssetImportType;
  label: string;
}> = [
  { id: "model", label: "Model" },
  { id: "lora", label: "LoRA" },
  { id: "embedding", label: "Embedding" },
  { id: "image", label: "Image" },
  { id: "audio", label: "Audio" },
  { id: "video", label: "Video" },
  { id: "svg", label: "SVG" },
];

const IMPORT_EXTENSIONS = [
  "safetensors",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "webm",
  "wav",
  "svg",
];

const splitValues = (value: string): string[] =>
  [
    ...new Set(
      value
        .split(/[,\n]/u)
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ].slice(0, 32);

const IMPORT_PROGRESS_LABELS: Record<
  MediaAssetImportProgress["stage"],
  string
> = {
  inspect: "Inspecting file",
  hash: "Calculating SHA-256",
  "duplicate-check": "Checking library",
  copy: "Importing file",
  register: "Adding to library",
};

export const MediaAssetImportDialog = ({
  initialPath,
  initialArchitecture,
  initialType,
  initialDisplayName,
  configure = false,
  assets,
  categories,
  loading,
  progress,
  modelInspection,
  addonInspection,
  civitaiInspection,
  error,
  onInspectModel,
  onInspectAddon,
  onInspectCivitai,
  onImportMedia,
  onImportModel,
  onImportAddon,
  onImportSampleUrl,
  onViewResource,
  onDismissInspection,
  onManageCategories,
  onClose,
}: MediaAssetImportDialogProps): JSX.Element => {
  const [path, setPath] = useState("");
  const [modelFolder, setModelFolder] = useState(false);
  const [hostPath, setHostPath] = useState("");
  const [importType, setImportType] = useState<MediaAssetImportType | null>(
    null,
  );
  const [displayName, setDisplayName] = useState("");
  const [architecture, setArchitecture] =
    useState<MediaLocalModelArchitecture | null>(initialArchitecture ?? null);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [tags, setTags] = useState("");
  const [triggerWords, setTriggerWords] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [licenseName, setLicenseName] = useState("");
  const [licenseAccepted, setLicenseAccepted] = useState(false);
  const [commercialUse, setCommercialUse] = useState<
    "" | "allowed" | "review-required"
  >("");
  const [sampleAssetIds, setSampleAssetIds] = useState<string[]>([]);
  const [sampleImages, setSampleImages] = useState<MediaCivitaiSampleImage[]>(
    [],
  );
  const [fileError, setFileError] = useState<string | null>(null);
  const dirtyEnrichmentFields = useRef(
    new Set<"displayName" | "architecture" | "tags" | "triggerWords">(),
  );
  const importIsAddon = importType === "lora" || importType === "embedding";
  const studentProfile =
    !importIsAddon && openMediaModelProfile(architecture)?.distillation
      ? openMediaModelProfile(architecture)!
      : null;
  const requiresLicenseAcceptance =
    architecture === "qwen-image-2.1" && !importIsAddon;
  const availableArchitectures = modelInspection?.availableArchitectures ?? [];
  const studentMatchesFolder =
    availableArchitectures.length === 0 ||
    (architecture !== null && availableArchitectures.includes(architecture));
  const importIsGenerationAsset = importType === "model" || importIsAddon;
  const compatibleImportTypes: readonly MediaAssetImportType[] = modelFolder
    ? ["model"]
    : listCompatibleMediaAssetImportTypes(path);
  const requestedAddonKind =
    importType === "lora"
      ? "lora"
      : importType === "embedding"
        ? "textual-inversion"
        : null;
  const detectedAddonKind =
    addonInspection?.detectedKind ?? civitaiInspection?.kind ?? null;
  const inspection =
    importType === "model"
      ? modelInspection
      : importIsAddon
        ? addonInspection
        : null;
  const normalizedSourceUrl = sourceUrl.trim()
    ? normalizeMediaExternalLink(sourceUrl)
    : null;
  const sourceUrlValid =
    Boolean(studentProfile) ||
    !sourceUrl.trim() ||
    normalizedSourceUrl !== null;
  const localTypeMatches =
    !importIsAddon ||
    !addonInspection?.detectedKind ||
    addonInspection.detectedKind === requestedAddonKind;
  const civitaiTypeMatches =
    !importIsAddon ||
    !civitaiInspection?.canEnrich ||
    !civitaiInspection.kind ||
    civitaiInspection.kind === requestedAddonKind;
  const importTypeMatches =
    importType !== null &&
    compatibleImportTypes.includes(importType) &&
    localTypeMatches &&
    civitaiTypeMatches;
  const importActionLabel =
    inspection?.duplicate?.kind === "model"
      ? "View model"
      : inspection?.duplicate?.kind === "lora"
        ? "View LoRA"
        : inspection?.duplicate?.kind === "embedding"
          ? "View embedding"
          : importType === "model"
            ? configure
              ? "Configure model"
              : "Import model"
            : importType === "lora"
              ? configure
                ? "Configure LoRA"
                : "Import LoRA"
              : importType === "embedding"
                ? configure
                  ? "Configure embedding"
                  : "Import embedding"
                : "Import asset";

  const resetFields = useCallback((): void => {
    setDisplayName("");
    setArchitecture(initialArchitecture ?? null);
    setCategoryIds([]);
    setTags("");
    setTriggerWords("");
    setSourceUrl("");
    setLicenseName("");
    setCommercialUse("");
    setSampleAssetIds([]);
    setSampleImages([]);
    dirtyEnrichmentFields.current.clear();
    onDismissInspection();
  }, [initialArchitecture, onDismissInspection]);

  const chooseType = (type: MediaAssetImportType): void => {
    if (loading || !compatibleImportTypes.includes(type)) return;
    resetFields();
    const prefill = parseMediaAssetImportFilename(pickedFileName(path));
    setDisplayName(prefill.displayName);
    setArchitecture(prefill.architecture);
    setImportType(type);
    if (type === "model") onInspectModel(path);
    if (type === "lora" || type === "embedding") onInspectAddon(path);
  };

  const selectPath = useCallback(
    (selectedPath: string, folder = false): void => {
      resetFields();
      setModelFolder(folder);
      setPath(selectedPath);
      const prefill = parseMediaAssetImportFilename(
        pickedFileName(selectedPath),
      );
      setDisplayName(
        selectedPath === initialPath && initialDisplayName
          ? initialDisplayName
          : prefill.displayName,
      );
      if (selectedPath === initialPath && initialDisplayName)
        dirtyEnrichmentFields.current.add("displayName");
      setArchitecture(initialArchitecture ?? prefill.architecture);
      const inferredType =
        initialType ??
        (folder ? "model" : inferMediaAssetImportType(selectedPath));
      setImportType(inferredType);
      if (inferredType === "model") onInspectModel(selectedPath);
      if (inferredType === "lora" || inferredType === "embedding") {
        onInspectAddon(selectedPath);
      }
    },
    [
      initialArchitecture,
      initialType,
      initialDisplayName,
      initialPath,
      onInspectAddon,
      onInspectModel,
      resetFields,
    ],
  );

  const chooseFile = async (): Promise<void> => {
    setFileError(null);
    try {
      const selected = await openDialog({
        title: "Import asset",
        multiple: false,
        directory: false,
        filters: [
          {
            name: "Media and generation assets",
            extensions: IMPORT_EXTENSIONS,
          },
        ],
      });
      if (typeof selected !== "string") return;
      selectPath(selected);
    } catch {
      setFileError("The file picker could not be opened.");
    }
  };

  const chooseModelFolder = async (): Promise<void> => {
    setFileError(null);
    try {
      const selected = await openDialog({
        title: "Import model folder",
        multiple: false,
        directory: true,
      });
      if (typeof selected === "string") selectPath(selected, true);
    } catch {
      setFileError("The folder picker could not be opened. Try again.");
    }
  };

  const initialPathHandled = useRef(false);
  useEffect(() => {
    if (initialPath && !initialPathHandled.current) {
      initialPathHandled.current = true;
      selectPath(
        initialPath,
        listCompatibleMediaAssetImportTypes(initialPath).length === 0,
      );
    }
  }, [initialPath, selectPath]);

  const importSamplePaths = useCallback(
    async (paths: string[]): Promise<string[]> => {
      const importedAssetIds: string[] = [];
      for (const samplePath of paths.slice(0, 12)) {
        const result = await onImportMedia(
          samplePath,
          createEmptyMediaGenerationAssetMetadata(),
        );
        if (!result) throw new Error("The sample image could not be imported.");
        importedAssetIds.push(result.asset.id);
      }
      return [...new Set(importedAssetIds)];
    },
    [onImportMedia],
  );

  const addSamplePaths = useCallback(
    async (paths: string[]): Promise<void> => {
      const available = 12 - sampleAssetIds.length - sampleImages.length;
      if (available <= 0) return;
      setFileError(null);
      try {
        const importedAssetIds = await importSamplePaths(
          paths.slice(0, available),
        );
        setSampleAssetIds((current) =>
          [...new Set([...current, ...importedAssetIds])].slice(
            0,
            12 - sampleImages.length,
          ),
        );
      } catch (sampleError: unknown) {
        setFileError(
          sampleError instanceof Error
            ? sampleError.message
            : "The sample images could not be added.",
        );
      }
    },
    [importSamplePaths, sampleAssetIds.length, sampleImages.length],
  );

  const downloadSampleUrl = useCallback(
    async (url: string): Promise<string | null> =>
      (await onImportSampleUrl(url))?.asset.id ?? null,
    [onImportSampleUrl],
  );

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    if (isRemoteMedia()) return;
    void getCurrentWindow()
      .onDragDropEvent((event: { payload: DragDropEvent }) => {
        if (loading || event.payload.type !== "drop") return;
        const droppedPaths = event.payload.paths;
        const samplePaths = droppedPaths.filter((droppedPath) =>
          listCompatibleMediaAssetImportTypes(droppedPath).some((type) =>
            ["image", "svg"].includes(type),
          ),
        );
        if (
          path &&
          importIsGenerationAsset &&
          samplePaths.length === droppedPaths.length
        ) {
          void addSamplePaths(samplePaths);
          return;
        }
        const dropped = droppedPaths[0];
        if (!dropped) return;
        setFileError(null);
        selectPath(dropped);
      })
      .then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      })
      .catch(() =>
        setFileError("File drop is unavailable. Select a file instead."),
      );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [addSamplePaths, importIsGenerationAsset, loading, path, selectPath]);

  useEffect(() => {
    if (!inspection) return;
    setPath(inspection.sourcePath);
    const inspectedArchitecture =
      initialArchitecture &&
      modelInspection?.availableArchitectures.includes(initialArchitecture)
        ? initialArchitecture
        : inspection.detectedArchitecture;
    if (
      !dirtyEnrichmentFields.current.has("displayName") &&
      !dirtyEnrichmentFields.current.has("architecture")
    ) {
      const profile = openMediaModelProfile(inspectedArchitecture);
      setDisplayName(
        profile?.distillation
          ? profile.displayName
          : inspection.suggestedDisplayName,
      );
    }
    if (
      inspection.detectedArchitecture &&
      !dirtyEnrichmentFields.current.has("architecture")
    ) {
      setArchitecture(inspectedArchitecture);
    }
    if (
      "suggestedTriggerWords" in inspection &&
      Array.isArray(inspection.suggestedTriggerWords) &&
      !dirtyEnrichmentFields.current.has("triggerWords")
    ) {
      setTriggerWords(
        normalizeMediaTriggerWords(
          (importType === "embedding" &&
          "suggestedToken" in inspection &&
          typeof inspection.suggestedToken === "string"
            ? [inspection.suggestedToken]
            : inspection.suggestedTriggerWords
          ).filter((value): value is string => typeof value === "string"),
        ),
      );
    }
  }, [inspection, importType, initialArchitecture, modelInspection]);

  useEffect(() => {
    if (!civitaiInspection?.canEnrich) return;
    if (
      civitaiInspection.modelName &&
      !dirtyEnrichmentFields.current.has("displayName")
    ) {
      setDisplayName(civitaiInspection.modelName);
    }
    if (
      civitaiInspection.suggestedArchitecture &&
      !dirtyEnrichmentFields.current.has("architecture")
    ) {
      setArchitecture(civitaiInspection.suggestedArchitecture);
    }
    if (!dirtyEnrichmentFields.current.has("triggerWords")) {
      setTriggerWords(
        normalizeMediaTriggerWords(civitaiInspection.trainedWords),
      );
    }
    if (!dirtyEnrichmentFields.current.has("tags")) {
      setTags(civitaiInspection.tags.join(", "));
    }
    setSampleImages(civitaiInspection.sampleImages.slice(0, 12));
  }, [civitaiInspection]);

  useEffect(() => {
    const validCategoryIds = new Set(categories.map((category) => category.id));
    setCategoryIds((current) =>
      current.filter((categoryId) => validCategoryIds.has(categoryId)),
    );
  }, [categories]);

  const generationMetadata = (): MediaGenerationAssetMetadata => ({
    ...createEmptyMediaGenerationAssetMetadata(),
    categoryIds,
    tags: splitValues(tags),
    triggerWords: normalizeMediaTriggerWords(triggerWords),
    sourceUrl: studentProfile
      ? `https://huggingface.co/${studentProfile.repository}`
      : normalizedSourceUrl,
    sampleAssetIds,
    sampleImages,
  });

  const submitImport = async (): Promise<void> => {
    if (inspection?.duplicate) {
      onViewResource(inspection.duplicate.resourceId);
      onClose();
      return;
    }
    if (
      !path ||
      !importType ||
      !sourceUrlValid ||
      !importTypeMatches ||
      !studentMatchesFolder
    )
      return;
    if (!importIsGenerationAsset) {
      const result = await onImportMedia(path, generationMetadata());
      if (result) onClose();
      return;
    }
    if (
      !inspection ||
      !inspection.canImport ||
      !displayName.trim() ||
      (importType === "embedding" &&
        parseMediaTriggerWords(triggerWords).length !== 1) ||
      !architecture ||
      (requiresLicenseAcceptance && !licenseAccepted)
    ) {
      return;
    }
    if (importType === "model") {
      const imported = await onImportModel(
        {
          sourcePath: inspection.sourcePath,
          reviewToken: inspection.reviewToken,
          displayName: displayName.trim(),
          architecture,
          sourceUrl: studentProfile
            ? `https://huggingface.co/${studentProfile.repository}`
            : normalizedSourceUrl,
          licenseName:
            studentProfile?.license.name ?? (licenseName.trim() || null),
          commercialUse:
            studentProfile?.license.commercialUse ?? (commercialUse || null),
          acceptLicense: requiresLicenseAcceptance && licenseAccepted,
        },
        generationMetadata(),
      );
      if (imported) onClose();
      return;
    }
    const addonImportInspection = inspection as MediaModelAddonImportInspection;
    const words = parseMediaTriggerWords(triggerWords);
    const imported = await onImportAddon(
      {
        sourcePath: addonImportInspection.sourcePath,
        reviewToken: addonImportInspection.reviewToken,
        displayName: displayName.trim(),
        kind: importType === "lora" ? "lora" : "textual-inversion",
        architecture,
        triggerWords: words,
        token:
          importType === "embedding"
            ? (words[0] ?? addonImportInspection.suggestedToken)
            : null,
        sourceUrl: normalizedSourceUrl,
        licenseName: licenseName.trim() || null,
        commercialUse: commercialUse || null,
      },
      generationMetadata(),
    );
    if (imported) onClose();
  };

  return (
    <div className="fixed inset-0 z-70 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <SubmitShortcut asChild>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="media-import-title"
          className="flex max-h-[calc(100dvh-2rem)] min-w-0 w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 shadow-2xl"
        >
          <header className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
            <h1
              id="media-import-title"
              className="text-base font-semibold text-slate-100"
            >
              {studentProfile?.displayName ??
                (configure ? "Configure" : "Import")}
            </h1>
            <ControlTooltip content="Close">
              <button
                type="button"
                aria-label="Close import"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </ControlTooltip>
          </header>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            {studentProfile ? (
              <>
                {!path || error ? (
                  <MediaStudentSetup
                    architecture={studentProfile.architecture}
                  />
                ) : null}
              </>
            ) : null}
            {!studentProfile ? (
              <button
                type="button"
                disabled={loading}
                onClick={() => void chooseFile()}
                className="flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-700 bg-slate-900/35 px-5 text-slate-400 hover:border-sky-500 hover:text-sky-200 disabled:cursor-wait"
              >
                {loading ? (
                  <LoaderCircle className="h-6 w-6 animate-spin" />
                ) : path ? (
                  <FileUp className="h-6 w-6 text-slate-300" />
                ) : (
                  <Upload className="h-6 w-6" />
                )}
                <span className="max-w-full truncate text-sm">
                  {path ? pickedFileName(path) : "Drop or select a file"}
                </span>
                {loading && progress ? (
                  <div className="w-full max-w-sm space-y-1.5 px-4">
                    <div className="flex items-center justify-between text-xs">
                      <span>{IMPORT_PROGRESS_LABELS[progress.stage]}</span>
                      <span>{Math.round(progress.progress * 100)}%</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-sky-400 transition-[width]"
                        style={{
                          width: `${Math.round(progress.progress * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : null}
              </button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => void chooseModelFolder()}
            >
              Model folder
            </Button>
            {studentProfile && path ? (
              <p role="status" className="break-all text-xs text-slate-400">
                {loading
                  ? progress
                    ? `${IMPORT_PROGRESS_LABELS[progress.stage]} ${Math.round(progress.progress * 100)}%`
                    : "Checking model folder…"
                  : path}
              </p>
            ) : null}

            {isRemoteMedia() ? (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const selectedPath = hostPath.trim();
                  if (selectedPath)
                    selectPath(
                      selectedPath,
                      Boolean(studentProfile) ||
                        listCompatibleMediaAssetImportTypes(selectedPath)
                          .length === 0,
                    );
                }}
              >
                <input
                  aria-label="Connected client file path"
                  value={hostPath}
                  disabled={loading}
                  onChange={(event) => setHostPath(event.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
                <button
                  type="submit"
                  disabled={loading || !hostPath.trim()}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 disabled:opacity-50"
                >
                  {studentProfile ? "Use folder" : "Use file"}
                </button>
              </form>
            ) : null}

            {path && compatibleImportTypes.length > 1 ? (
              <fieldset>
                <legend className="mb-2 text-sm font-medium text-slate-200">
                  Type
                </legend>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {IMPORT_TYPES.filter((item) =>
                    compatibleImportTypes.includes(item.id),
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={loading}
                      aria-pressed={importType === item.id}
                      onClick={() => chooseType(item.id)}
                      className={cn(
                        "rounded-xl border px-2 py-2.5 text-xs font-medium",
                        importType === item.id
                          ? "border-sky-400 bg-sky-500/10 text-sky-100"
                          : "border-slate-800 text-slate-400 hover:border-slate-600",
                        "disabled:cursor-wait disabled:opacity-60",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            ) : null}

            {path && importType ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {importIsGenerationAsset ? (
                  <label className="space-y-1 text-xs text-slate-400">
                    <span>Name</span>
                    <input
                      value={displayName}
                      onChange={(event) => {
                        dirtyEnrichmentFields.current.add("displayName");
                        setDisplayName(event.target.value);
                      }}
                      className="h-10 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-slate-100 outline-none focus:border-sky-500"
                    />
                  </label>
                ) : null}
                <div className="space-y-1 text-xs text-slate-400">
                  <span>Categories</span>
                  <MediaCategoryPicker
                    categories={categories}
                    selectedIds={categoryIds}
                    onChange={setCategoryIds}
                    onManage={onManageCategories}
                    compact
                  />
                </div>
                <label className="space-y-1 text-xs text-slate-400 sm:col-span-2">
                  <span>Tags</span>
                  <input
                    value={tags}
                    onChange={(event) => {
                      dirtyEnrichmentFields.current.add("tags");
                      setTags(event.target.value);
                    }}
                    className="h-10 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-slate-100 outline-none focus:border-sky-500"
                  />
                </label>
                {importIsGenerationAsset ? (
                  <>
                    <label className="space-y-1 text-xs text-slate-400 sm:col-span-2">
                      <span>Base model</span>
                      <select
                        value={architecture ?? ""}
                        onChange={(event) => {
                          dirtyEnrichmentFields.current.add("architecture");
                          const profile = openMediaModelProfile(
                            event.target.value,
                          );
                          if (
                            profile?.distillation &&
                            !dirtyEnrichmentFields.current.has("displayName")
                          ) {
                            setDisplayName(profile.displayName);
                          }
                          setArchitecture(
                            (event.target.value ||
                              null) as MediaLocalModelArchitecture | null,
                          );
                        }}
                        className="h-10 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-slate-100 outline-none focus:border-sky-500"
                      >
                        <option value="">Select base model</option>
                        {MEDIA_MODEL_ARCHITECTURES.filter((item) =>
                          availableArchitectures.length > 0
                            ? availableArchitectures.includes(item.value)
                            : importIsAddon
                              ? item.value !== "qwen-image-2.1"
                              : ![
                                  "ltx-video",
                                  "framepack-i2v",
                                  "hunyuan-video-1.5-i2v",
                                ].includes(item.value),
                        ).map((item) => (
                          <option key={item.value} value={item.value}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    {studentProfile ? (
                      <MediaExternalLink
                        href={studentProfile.license.sourceUrl!}
                        className="text-xs text-sky-300 underline sm:col-span-2"
                      >
                        {studentProfile.license.name}
                      </MediaExternalLink>
                    ) : requiresLicenseAcceptance ? (
                      <label className="flex items-center gap-2 text-xs text-slate-300 sm:col-span-2">
                        <input
                          type="checkbox"
                          checked={licenseAccepted}
                          onChange={(event) =>
                            setLicenseAccepted(event.target.checked)
                          }
                        />
                        <span>
                          I accept the{" "}
                          <a
                            href="https://huggingface.co/Qwen/Qwen-Image-2.1/blob/main/LICENSE"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sky-300 underline"
                          >
                            Qwen Research License
                          </a>{" "}
                          · Commercial use requires a separate license
                        </span>
                      </label>
                    ) : (
                      <>
                        <label className="space-y-1 text-xs text-slate-400">
                          <span>License</span>
                          <input
                            value={licenseName}
                            onChange={(event) =>
                              setLicenseName(event.target.value)
                            }
                            className="h-10 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-slate-100 outline-none focus:border-sky-500"
                          />
                        </label>
                        <label className="space-y-1 text-xs text-slate-400">
                          <span>Commercial use</span>
                          <select
                            value={commercialUse}
                            onChange={(event) =>
                              setCommercialUse(
                                event.target.value as
                                  | ""
                                  | "allowed"
                                  | "review-required",
                              )
                            }
                            className="h-10 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-slate-100 outline-none focus:border-sky-500"
                          >
                            <option value="">Not set</option>
                            <option value="allowed">Allowed</option>
                            <option value="review-required">
                              Review required
                            </option>
                          </select>
                        </label>
                      </>
                    )}
                  </>
                ) : null}
                {!studentProfile ? (
                  <label className="space-y-1 text-xs text-slate-400 sm:col-span-2">
                    <span>Source URL</span>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        value={sourceUrl}
                        onChange={(event) => setSourceUrl(event.target.value)}
                        className="h-10 min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 text-slate-100 outline-none focus:border-sky-500"
                      />
                      {importIsGenerationAsset ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            onInspectCivitai(normalizedSourceUrl ?? "")
                          }
                          disabled={
                            loading ||
                            !normalizedSourceUrl ||
                            !isMediaCivitaiSourceUrl(normalizedSourceUrl)
                          }
                        >
                          Enrich
                        </Button>
                      ) : null}
                    </div>
                    {!sourceUrlValid ? (
                      <span className="text-rose-300">Enter an HTTPS URL</span>
                    ) : null}
                  </label>
                ) : null}
                {importIsAddon ? (
                  <label className="space-y-1 text-xs text-slate-400 sm:col-span-2">
                    <span>
                      {importType === "embedding" ? "Token" : "Trigger words"}
                    </span>
                    <input
                      required={importType === "embedding"}
                      value={triggerWords}
                      onChange={(event) => {
                        dirtyEnrichmentFields.current.add("triggerWords");
                        setTriggerWords(event.target.value);
                      }}
                      onBlur={() =>
                        setTriggerWords(
                          normalizeMediaTriggerWords(triggerWords),
                        )
                      }
                      className="h-10 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-slate-100 outline-none focus:border-sky-500"
                    />
                  </label>
                ) : null}
                {importIsGenerationAsset ? (
                  <MediaSampleImagesInput
                    assets={assets}
                    sampleAssetIds={sampleAssetIds}
                    sampleImages={sampleImages}
                    disabled={loading}
                    onChange={(nextAssetIds, nextImages) => {
                      setSampleAssetIds(nextAssetIds);
                      setSampleImages(nextImages);
                    }}
                    onImportPaths={importSamplePaths}
                    onDownloadUrl={downloadSampleUrl}
                  />
                ) : null}
              </div>
            ) : null}
            {civitaiInspection && !civitaiInspection.canEnrich ? (
              <p className="text-sm text-rose-300">
                {civitaiInspection.blockingReason}
              </p>
            ) : null}
            {importType === "model" &&
            architecture === "krea-2" &&
            !inspection?.duplicate ? (
              <p className="text-sm text-slate-400">
                Required components: up to 8.6 GB.
              </p>
            ) : null}
            {inspection?.duplicate ? (
              <p className="text-sm text-amber-300">
                Already imported as {inspection.duplicate.displayName}.
              </p>
            ) : null}
            {inspection?.blockingReason ? (
              <p className="text-sm text-rose-300">
                {inspection.blockingReason}
              </p>
            ) : null}
            {!studentMatchesFolder ? (
              <p role="alert" className="text-sm text-rose-300">
                Choose a student included in this folder.
              </p>
            ) : null}
            {importType && !importTypeMatches ? (
              <p className="text-sm text-rose-300">
                {detectedAddonKind === "lora"
                  ? "This file is a LoRA."
                  : "This file is an embedding."}
              </p>
            ) : null}
            {fileError ? (
              <p className="text-sm text-rose-300">{fileError}</p>
            ) : null}
            {error ? <p className="text-sm text-rose-300">{error}</p> : null}
          </div>
          <footer className="flex justify-end gap-2 border-t border-slate-800 px-5 py-4">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void submitImport()}
              disabled={
                loading ||
                (!inspection?.duplicate &&
                  (!path ||
                    !importType ||
                    !sourceUrlValid ||
                    !importTypeMatches ||
                    !studentMatchesFolder ||
                    (importIsGenerationAsset &&
                      (!inspection ||
                        !inspection.canImport ||
                        !displayName.trim() ||
                        (importType === "embedding" &&
                          parseMediaTriggerWords(triggerWords).length !== 1) ||
                        !architecture ||
                        (requiresLicenseAcceptance && !licenseAccepted)))))
              }
              {...SUBMIT_SHORTCUT_ACTION_PROPS}
            >
              {loading ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : inspection?.duplicate ? (
                <Eye className="h-4 w-4" />
              ) : (
                <Import className="h-4 w-4" />
              )}
              {importActionLabel}
            </Button>
          </footer>
        </div>
      </SubmitShortcut>
    </div>
  );
};
