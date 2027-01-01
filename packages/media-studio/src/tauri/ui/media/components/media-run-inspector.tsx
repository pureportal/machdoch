import { CopyContextMenu } from "../../components/ui/copy-context-menu";
import { RotateCw, Workflow } from "lucide-react";
import { useState, type JSX } from "react";
import type {
  MediaErrorAction,
  MediaRunDetail,
} from "../../../../core/media/contracts.js";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import {
  canCancelMediaRun,
  formatRunDateTime,
} from "../media-run-presentation";
import { formatMediaImageRecipeOutput } from "../media-generation-recipe";
import { MediaGenerationEstimate } from "./media-generation-estimate";
import { MediaRunFailure } from "./media-run-failure";
import { MediaRunState } from "./media-run-state";
import { MediaRunResults } from "./media-run-results";
import { MediaRunHumanReview } from "./media-run-human-review";
import { MediaRunExecutionDetails } from "./media-run-execution-details";
import type { MediaRunsViewProps } from "./media-runs-view";

const EXECUTOR_LABELS: Record<MediaRunDetail["executor"], string> = {
  "deterministic-fixture": "Fixture",
  "openai-image-api": "OpenAI image generation",
  "codex-cli-image": "Codex CLI image generation",
  "local-import": "Local import",
  "local-transform": "Local transform",
  "local-image-flow": "Local image generation",
  "media-workflow": "Workflow",
  "local-analysis": "Local analysis",
  "local-video": "Local video generation",
  "local-audio": "Local audio generation",
  "local-splat": "Local 3D generation",
  "local-mesh": "Local 3D mesh generation",
  "local-wan-video": "Local WAN video generation",
  "mock-remote-provider": "Remote adapter",
  "svg-ai-pipeline": "SVG generation",
};

const RECOVERY_ACTIONS: ReadonlySet<MediaErrorAction["id"]> = new Set([
  "open-models",
  "open-provider-settings",
  "free-space",
]);

export const MediaRunInspector = ({
  run,
  selectedRecipe: recipe,
  onCancel,
  onRetry,
  onErrorAction,
  onResolveHumanReview,
  humanReviewPending,
  onInspectInFlow,
  onReuseSettings,
  onOpenAsset,
}: Pick<
  MediaRunsViewProps,
  | "selectedRecipe"
  | "onCancel"
  | "onRetry"
  | "onErrorAction"
  | "onResolveHumanReview"
  | "humanReviewPending"
  | "onInspectInFlow"
  | "onReuseSettings"
  | "onOpenAsset"
> & { run: MediaRunDetail }): JSX.Element => {
  const canRetry =
    run.executor === "deterministic-fixture" &&
    ["failed", "canceled"].includes(run.status) &&
    run.humanReviews.length === 0;
  const active = ["queued", "running", "canceling"].includes(run.status);
  const [reservesProgress, setReservesProgress] = useState(active);
  if (active && !reservesProgress) setReservesProgress(true);
  return (
    <div aria-label="Run inspector" className="min-w-0 px-5 py-5 sm:px-6">
      <div
        className={cn(
          "flex items-start justify-between gap-4",
          reservesProgress && "min-h-16",
        )}
      >
        <div className={cn("min-w-0 flex-1", active && "max-w-sm")}>
          <MediaRunState run={run} />
          <MediaRunFailure run={run} />
          {active ? (
            <div className="mt-4">
              <MediaGenerationEstimate run={run} />
            </div>
          ) : null}
        </div>
        <time
          dateTime={run.createdAt}
          className="shrink-0 text-xs tabular-nums text-slate-400"
        >
          {formatRunDateTime(run.createdAt)}
        </time>
      </div>
      {run.prompt && run.prompt !== run.flowName ? (
        <CopyContextMenu values={[{ label: "Copy prompt", value: run.prompt }]}>
          <p className="mt-5 whitespace-pre-wrap break-words text-sm leading-6 text-slate-200">
            {run.prompt}
          </p>
        </CopyContextMenu>
      ) : null}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onReuseSettings(run.id)}
        >
          {run.flowRevisionId &&
          ["failed", "canceled", "blocked"].includes(run.status)
            ? "Edit and rerun"
            : "Reuse settings"}
        </Button>
        {run.flowRevisionId ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onInspectInFlow(run)}
          >
            <Workflow className="size-4" />
            Inspect flow
          </Button>
        ) : null}
        {canCancelMediaRun(run) ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onCancel(run.id)}
          >
            Cancel run
          </Button>
        ) : null}
        {canRetry ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onRetry(run.id)}
          >
            <RotateCw className="size-4" />
            Retry and reuse published outputs
          </Button>
        ) : null}
        {run.failure?.suggestedActions
          .filter((action) => RECOVERY_ACTIONS.has(action.id))
          .map((action) => (
            <Button
              key={action.id}
              type="button"
              variant="outline"
              size="sm"
              tooltip={action.description}
              onClick={() => onErrorAction(action.id)}
            >
              {action.label}
            </Button>
          ))}
      </div>
      <MediaRunHumanReview
        run={run}
        onResolveHumanReview={onResolveHumanReview}
        humanReviewPending={humanReviewPending}
      />
      <MediaRunExecutionDetails run={run} />
      <MediaRunResults run={run} onOpenAsset={onOpenAsset} />
      <details className="mt-5 border-t border-slate-800 pt-4">
        <summary className="cursor-pointer text-sm font-medium text-slate-200">
          Settings
        </summary>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
          <div>
            <dt className="text-slate-400">Executor</dt>
            <dd className="text-slate-300">{EXECUTOR_LABELS[run.executor]}</dd>
          </div>
          {run.target ? (
            <div>
              <dt className="text-slate-400">Location</dt>
              <dd className="capitalize text-slate-300">{run.target}</dd>
            </div>
          ) : null}
          <div className="col-span-2">
            <dt className="text-slate-400">Flow</dt>
            <dd className="break-words text-slate-300">
              {recipe
                ? `${recipe.flowName} · revision ${recipe.flowRevisionNumber}`
                : run.flowName}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-slate-400">Model</dt>
            <dd className="break-words text-slate-300">
              {recipe?.modelLabel ?? run.modelLabel}
            </dd>
          </div>
          {recipe?.imageSettings && recipe.target !== "video" ? (
            <div className="col-span-2">
              <dt className="text-slate-400">Output</dt>
              <dd className="text-slate-300">
                {formatMediaImageRecipeOutput(
                  recipe.imageSettings,
                  recipe.outputBranches,
                )}
              </dd>
            </div>
          ) : null}
          {recipe?.videoSettings ? (
            <div className="col-span-2">
              <dt className="text-slate-400">Video</dt>
              <dd className="text-slate-300">
                WebM · {recipe.videoSettings.numFrames} frames ·{" "}
                {recipe.videoSettings.fps} fps
              </dd>
            </div>
          ) : null}
          {recipe?.audioSettings ? (
            <div className="col-span-2">
              <dt className="text-slate-400">Audio</dt>
              <dd className="text-slate-300">
                WAV · {recipe.audioSettings.durationSeconds} s · Seed{" "}
                {recipe.audioSettings.seed}
              </dd>
            </div>
          ) : null}
          {recipe?.splatSettings ? (
            <div className="col-span-2">
              <dt className="text-slate-400">3D</dt>
              <dd className="text-slate-300">
                {recipe.splatSettings.gaussianCount.toLocaleString()} Gaussians
                ·{" "}
                {recipe.splatSettings.inputKind === "real" ? "Photo" : "Render"}{" "}
                · {recipe.splatSettings.numInferenceSteps} steps · Seed{" "}
                {recipe.splatSettings.seed}
              </dd>
            </div>
          ) : null}
          {recipe && recipe.modelAddons.length > 0 ? (
            <div className="col-span-2">
              <dt className="text-slate-400">Add-ons</dt>
              <dd className="text-slate-300">
                {recipe.modelAddons.map((addon) => addon.addonId).join(", ")}
              </dd>
            </div>
          ) : null}
        </dl>
      </details>

      {run.events.length > 0 ? (
        <details className="mt-5 border-t border-slate-800 pt-4">
          <summary className="cursor-pointer text-sm font-medium text-slate-200">
            Events ({run.events.length})
          </summary>
          <ol className="mt-4 space-y-4" aria-label="Run events">
            {run.events.map((event) => (
              <li key={event.id} className="flex items-start gap-4 text-xs">
                <time
                  dateTime={event.createdAt}
                  className="shrink-0 tabular-nums text-slate-400"
                >
                  {new Intl.DateTimeFormat(undefined, {
                    timeStyle: "medium",
                  }).format(new Date(event.createdAt))}
                </time>
                <div className="min-w-0">
                  <p className="font-medium capitalize text-slate-300">
                    {event.kind.replaceAll("_", " ")}
                  </p>
                  <p className="mt-1 break-words leading-5 text-slate-400">
                    {event.message}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
};
