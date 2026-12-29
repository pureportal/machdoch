import { Clapperboard, LoaderCircle, X } from "lucide-react";
import { useState } from "react";
import { mediaAssetLabel } from "../../../../core/media/asset-label.js";
import type {
  MediaAssetRecord,
  MediaFlow,
  MediaModelDescriptor,
} from "../../../../core/media/contracts.js";
import { isMediaModelReady } from "../../../../core/media/model-readiness.js";
import { createMediaVideoEditFlow } from "../../../../core/media/video-edit.js";
import {
  VIDEO_CUTOUT_MODEL_ID,
  VIDEO_EDIT_MODEL_ID,
} from "../../../../core/media/video-tool-models.js";
import { Button } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { AppNotification } from "../../components/ui/notification";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import type { MediaGenerationQueueJob } from "../media-generation-queue";
import { normalizeMediaError } from "../media-runtime";
import { MediaAssetBrowser } from "./media-asset-browser";
import {
  MediaResultPreview,
  MediaSourcePreview,
} from "./media-comparison-preview";
import { MediaGenerationJobs } from "./media-generation-jobs";
import { MediaModelDownload } from "./media-model-download";
import { MediaSourceField } from "./media-source-field";

const CHANGES = [
  { kind: "edit", label: "Edit", modelId: VIDEO_EDIT_MODEL_ID },
  {
    kind: "remove-background",
    label: "Remove background",
    modelId: VIDEO_CUTOUT_MODEL_ID,
  },
] as const;

type PickerTarget = "video" | "reference";

export function MediaVideoEditView({
  assets,
  models,
  selectedAssetId,
  onSelectAsset,
  runtimeReady,
  onRun,
  jobs,
  onCancel,
  onImport,
  onModelInstalled,
  onOpenActivity,
}: {
  assets: readonly MediaAssetRecord[];
  models: readonly MediaModelDescriptor[];
  selectedAssetId: string | null;
  onSelectAsset: (id: string) => void;
  runtimeReady: boolean;
  onRun: (flow: MediaFlow) => Promise<string>;
  jobs: readonly MediaGenerationQueueJob[];
  onCancel: (id: string) => void;
  onImport: (kind: "image" | "video") => Promise<MediaAssetRecord | null>;
  onModelInstalled: () => Promise<void>;
  onOpenActivity: (id: string) => void;
}) {
  const [kind, setKind] = useState<(typeof CHANGES)[number]["kind"]>("edit");
  const [prompt, setPrompt] = useState("");
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const [importing, setImporting] = useState<PickerTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);

  const videos = assets.filter((asset) => asset.kind === "video");
  const images = assets.filter((asset) => asset.kind === "image");
  const source = videos.find((asset) => asset.id === selectedAssetId);
  const reference = images.find((asset) => asset.id === referenceId);
  const modelId = CHANGES.find((change) => change.kind === kind)!.modelId;
  const model = models.find((item) => item.id === modelId);
  const job = jobs.find((item) => item.id === runId);
  const pending = Boolean(
    job && ["queued", "running", "canceling"].includes(job.status),
  );
  const locked = busy || importing !== null || pending;
  const editing = kind === "edit";
  const canRun = Boolean(source && !locked && (!editing || prompt.trim()));
  const pickerTarget =
    picker ?? (!source && videos.length > 0 ? "video" : null);
  const resultAssets =
    job?.status === "completed"
      ? job.assets.filter(
          (asset) =>
            asset.operation?.kind === "workflow" &&
            asset.operation.details.finalOutput === true,
        )
      : [];

  const selectVideo = (id: string) => {
    onSelectAsset(id);
    setPicker(null);
    setRunId(null);
    setError(null);
  };
  const selectReference = (id: string) => {
    setReferenceId(id);
    setPicker(null);
  };
  const importMedia = async (target: PickerTarget) => {
    setImporting(target);
    setError(null);
    try {
      const asset = await onImport(target === "video" ? "video" : "image");
      if (asset) (target === "video" ? selectVideo : selectReference)(asset.id);
    } catch (failure) {
      setError(normalizeMediaError(failure, "import_media").message);
    } finally {
      setImporting(null);
    }
  };
  const run = async () => {
    if (!source || !canRun) return;
    setBusy(true);
    setError(null);
    try {
      const flow = createMediaVideoEditFlow({
        asset: source,
        change: editing
          ? {
              kind: "edit",
              prompt: prompt.trim(),
              referenceAssetId: reference?.id ?? null,
              seed: crypto.getRandomValues(new Uint32Array(1))[0]!,
            }
          : { kind: "remove-background" },
        id: `video-edit-${crypto.randomUUID()}`,
        createdAt: new Date().toISOString(),
      });
      setRunId(await onRun(flow));
    } catch (failure) {
      setError(normalizeMediaError(failure, "edit_video").message);
    } finally {
      setBusy(false);
    }
  };

  const problem = error ?? job?.failure?.message ?? job?.error;
  const runnable = runtimeReady || !editing;
  return (
    <div className="@container/video-edit h-full min-w-0 overflow-y-auto bg-slate-950">
      <header className="border-b border-slate-800 px-5 py-4">
        <h1 className="text-lg font-semibold text-slate-100">Edit video</h1>
      </header>
      <div className="grid min-w-0 @min-[48rem]/video-edit:grid-cols-[20rem_minmax(0,1fr)]">
        <section
          aria-label="Edit video settings"
          className="min-w-0 border-b border-slate-800 @min-[48rem]/video-edit:border-r @min-[48rem]/video-edit:border-b-0"
        >
          <div className="space-y-6 p-5">
            <MediaSourceField
              label="Video"
              importLabel="Import video"
              changeLabel="Change video"
              source={source}
              importing={importing === "video"}
              disabled={locked}
              choosing={picker === "video"}
              pickerId="video-edit-picker"
              onImport={() => void importMedia("video")}
              onChoosingChange={(open) => setPicker(open ? "video" : null)}
            />
            <div
              role="radiogroup"
              aria-label="Change"
              className="grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-slate-900 p-1"
            >
              {CHANGES.map((change) => (
                <button
                  key={change.kind}
                  type="button"
                  role="radio"
                  aria-checked={change.kind === kind}
                  disabled={locked}
                  onClick={() => {
                    setKind(change.kind);
                    setPicker(null);
                  }}
                  className={cn(
                    "rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40 disabled:opacity-50",
                    change.kind === kind
                      ? "bg-slate-700 text-white shadow"
                      : "text-slate-400 hover:text-slate-200",
                  )}
                >
                  {change.label}
                </button>
              ))}
            </div>
            {editing ? (
              <>
                <label className="block space-y-3 text-sm font-medium text-slate-200">
                  Instruction
                  <Textarea
                    value={prompt}
                    maxLength={2_000}
                    disabled={locked}
                    placeholder="Replace the red car with a blue bicycle"
                    onChange={(event) => setPrompt(event.target.value)}
                    className="min-h-28 border-slate-700 bg-slate-900 text-sm font-normal text-slate-100"
                  />
                </label>
                <div className="flex min-w-0 items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-w-0 flex-1"
                    disabled={locked}
                    aria-expanded={picker === "reference"}
                    aria-controls={
                      picker === "reference" ? "video-edit-picker" : undefined
                    }
                    onClick={() =>
                      setPicker(picker === "reference" ? null : "reference")
                    }
                  >
                    <span className="truncate">
                      {reference
                        ? mediaAssetLabel(reference)
                        : "Choose reference image"}
                    </span>
                  </Button>
                  {reference ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={locked}
                      aria-label="Remove reference image"
                      onClick={() => setReferenceId(null)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
          <footer className="space-y-3 border-t border-slate-800 p-5">
            {model && !isMediaModelReady(model) ? (
              <MediaModelDownload
                key={model.id}
                model={model}
                onInstalled={onModelInstalled}
              >
                Download {model.displayName} · {model.expectedDownloadGb} GB
              </MediaModelDownload>
            ) : (
              <Button
                className="h-12 w-full bg-sky-600 text-base font-semibold text-white hover:bg-sky-700 disabled:bg-slate-800 disabled:text-slate-500"
                disabled={!runnable || !canRun}
                onClick={() => void run()}
              >
                {busy || pending ? (
                  <LoaderCircle aria-hidden="true" className="animate-spin" />
                ) : (
                  <Clapperboard aria-hidden="true" />
                )}
                {editing ? "Edit video" : "Remove background"}
              </Button>
            )}
            {!runnable ? (
              <p className="text-center text-xs text-slate-500">
                Set up the media runtime to edit videos.
              </p>
            ) : null}
            {job ? (
              <MediaGenerationJobs
                jobs={[job]}
                selectedJobId={job.id}
                onSelect={setRunId}
                onOpenActivity={onOpenActivity}
                onCancel={onCancel}
              />
            ) : null}
            {problem ? (
              <AppNotification
                tone="error"
                title={problem}
                dismissAfterMs={null}
              >
                {null}
              </AppNotification>
            ) : null}
          </footer>
        </section>
        <section
          aria-label="Edit video workspace"
          className="@container/previews min-w-0 space-y-5 p-5"
        >
          {pickerTarget ? (
            <div id="video-edit-picker" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-slate-200">
                  {pickerTarget === "video"
                    ? "Choose video"
                    : "Choose reference image"}
                </h2>
                {pickerTarget === "reference" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={locked}
                    onClick={() => void importMedia("reference")}
                  >
                    Import image
                  </Button>
                ) : null}
              </div>
              <MediaAssetBrowser
                key={pickerTarget}
                compact
                assets={pickerTarget === "video" ? videos : images}
                metadata={{}}
                categories={[]}
                selectedIds={[
                  pickerTarget === "video" ? source?.id : reference?.id,
                ].filter((id) => id !== undefined)}
                onSelect={(asset) =>
                  (pickerTarget === "video" ? selectVideo : selectReference)(
                    asset.id,
                  )
                }
                disabledReason={() =>
                  locked ? "Wait for the edit to finish." : undefined
                }
                label={pickerTarget === "video" ? "videos" : "images"}
              />
            </div>
          ) : source ? (
            <div
              className={cn(
                "grid items-start gap-4",
                resultAssets.length > 0 && "@min-[38rem]/previews:grid-cols-2",
              )}
            >
              <MediaSourcePreview asset={source} title="Source" />
              {resultAssets.map((asset) => (
                <MediaResultPreview
                  key={asset.id}
                  asset={asset}
                  actions={[
                    {
                      label: "Edit video",
                      onSelect: () => selectVideo(asset.id),
                    },
                  ]}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={Clapperboard}
              title="Import a video"
              size="large"
            />
          )}
        </section>
      </div>
    </div>
  );
}
