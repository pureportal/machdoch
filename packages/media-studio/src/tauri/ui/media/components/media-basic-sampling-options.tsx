import { MessageRow } from "@machdoch/product-ui/message-row";
import { RotateCcw } from "lucide-react";
import { MediaParameterLabel } from "./media-parameter-controls";
import { MEDIA_PARAMETER_DESCRIPTIONS } from "../../../../core/media/parameter-descriptions.js";
import { MediaBasicVideoOptions } from "./media-basic-video-options";
import type { JSX } from "react";
import type {
  ImageRecipeSettings,
  MediaGenerationTarget,
  MediaModelDescriptor,
  MediaVideoRecipeSettings,
} from "../../../../core/media/contracts.js";
import {
  defaultMediaImageSteps,
  mediaImageSamplingError,
  compatibleMediaImageSamplers,
  mediaImageSamplingProfile,
  type MediaImageSampler,
} from "../../../../core/media/image-sampling.js";
import { mediaVideoDimensionsError } from "../../../../core/media/video-quality.js";
import { openMediaModelProfile } from "../../../../core/media/open-model-profiles.js";
import { mediaSvgCandidateLimit } from "../../../../core/media/svg-generation.js";
import { MediaSamplingRange } from "./media-sampling-range";

const control =
  "h-10 w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-200 transition-colors hover:border-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60 disabled:cursor-not-allowed disabled:opacity-50";
const field = "flex min-w-0 flex-col gap-2 text-xs text-slate-400";

export const MediaBasicSamplingOptions = ({
  target,
  settings,
  videoSettings,
  model,
  onChange,
  onVideoChange,
}: {
  target: MediaGenerationTarget;
  settings: ImageRecipeSettings;
  videoSettings: MediaVideoRecipeSettings;
  model: MediaModelDescriptor | null;
  onChange: (settings: ImageRecipeSettings) => void;
  onVideoChange: (settings: MediaVideoRecipeSettings) => void;
}): JSX.Element | null => {
  const local = model?.target === "local";
  const architecture = model?.architecture;
  const profile = openMediaModelProfile(architecture);
  const sampling = settings.sampling ?? {};
  const updateSampling = (patch: Partial<typeof sampling>): void =>
    onChange({ ...settings, sampling: { ...sampling, ...patch } });
  const imageError =
    target === "image"
      ? mediaImageSamplingError(sampling, architecture)
      : target === "video"
        ? mediaVideoDimensionsError(videoSettings, architecture)
        : null;
  const customSampling = Object.values(sampling).some((value) => value != null);
  if (
    target === "image" &&
    !local &&
    !customSampling &&
    settings.seed == null &&
    (settings.memoryProfile ?? "auto") === "auto"
  )
    return null;
  return (
    <section
      data-sampling-options
      aria-label={target === "image" ? "Sampling" : undefined}
      className={
        target === "image"
          ? "min-w-0 space-y-4 border-t border-slate-800 pt-5 @min-[42rem]/options:border-t-0 @min-[42rem]/options:border-l @min-[42rem]/options:pl-6 @min-[42rem]/options:pt-0"
          : "border-t border-slate-800 pt-4"
      }
    >
      {target === "image" ? (
        <div className="flex min-h-8 items-center justify-between gap-3">
          <h3 className="text-xs font-semibold text-slate-200">Sampling</h3>
          {customSampling ? (
            <button
              type="button"
              aria-label="Reset custom sampling"
              className="flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs text-slate-400 transition-colors hover:bg-slate-800 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60"
              onClick={() => onChange({ ...settings, sampling: {} })}
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" /> Reset
            </button>
          ) : null}
        </div>
      ) : null}
      <div
        className={
          target === "image"
            ? "grid grid-cols-2 gap-x-3 gap-y-4"
            : "grid gap-3 sm:grid-cols-2"
        }
      >
        {target === "svg" ? (
          <div className={field}>
            <MediaParameterLabel
              label="Quality"
              description={MEDIA_PARAMETER_DESCRIPTIONS.quality}
            />
            <select
              aria-label="Quality"
              className={control}
              value={settings.modelPolicy}
              onChange={(event) =>
                onChange({
                  ...settings,
                  modelPolicy: event.target
                    .value as ImageRecipeSettings["modelPolicy"],
                })
              }
            >
              <option value="fast">Draft</option>
              <option value="balanced">Balanced</option>
              <option value="quality">High</option>
            </select>
          </div>
        ) : null}
        {target === "image" && local ? (
          <>
            <div className={`${field} col-span-full`}>
              <MediaParameterLabel
                label="Sampler"
                description={MEDIA_PARAMETER_DESCRIPTIONS.sampler}
              />
              <select
                aria-label="Sampler"
                className={control}
                value={sampling.sampler ?? ""}
                onChange={(event) =>
                  updateSampling({
                    sampler:
                      event.target.value === ""
                        ? null
                        : (event.target.value as MediaImageSampler),
                  })
                }
              >
                <option value="">Automatic</option>
                {compatibleMediaImageSamplers(architecture).map((sampler) => (
                  <option key={sampler.value} value={sampler.value}>
                    {sampler.label}
                    {sampler.recommended ? " · Recommended" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className={`${field} col-span-full`}>
              <MediaParameterLabel
                label={settings.editMask ? "Edit resolution" : "Resolution"}
                description={MEDIA_PARAMETER_DESCRIPTIONS.resolution}
              />
              <select
                aria-label={
                  settings.editMask ? "Edit resolution" : "Resolution"
                }
                className={control}
                value={
                  sampling.width != null || sampling.height != null
                    ? "custom"
                    : "auto"
                }
                onChange={(event) =>
                  updateSampling(
                    event.target.value === "custom"
                      ? {
                          width: 1024,
                          height:
                            settings.aspectRatio === "1:1"
                              ? 1024
                              : settings.aspectRatio === "4:5"
                                ? 1280
                                : settings.aspectRatio === "16:9"
                                  ? 576
                                  : 1824,
                        }
                      : { width: null, height: null },
                  )
                }
              >
                <option value="auto">Automatic</option>
                <option value="custom">Custom</option>
              </select>
            </div>
            {sampling.width != null || sampling.height != null ? (
              <div className="grid grid-cols-2 gap-2 col-span-full">
                {(["width", "height"] as const).map((key) => (
                  <div key={key} className={field}>
                    <MediaParameterLabel
                      label={key === "width" ? "Width" : "Height"}
                      description={MEDIA_PARAMETER_DESCRIPTIONS[key]}
                    />
                    <input
                      aria-label={key === "width" ? "Width" : "Height"}
                      className={control}
                      type="number"
                      min={256}
                      max={2048}
                      step={32}
                      value={sampling[key] ?? ""}
                      onChange={(event) =>
                        updateSampling({
                          [key]:
                            event.target.value === ""
                              ? null
                              : Number(event.target.value),
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            ) : null}
            <div className={field}>
              <MediaParameterLabel
                label="Sampling steps"
                description={MEDIA_PARAMETER_DESCRIPTIONS.numInferenceSteps}
              />
              <input
                aria-label="Sampling steps"
                className={control}
                type="number"
                min={1}
                max={100}
                step={1}
                disabled={architecture === "flux-2" || profile?.fixedSteps}
                value={sampling.numInferenceSteps ?? ""}
                placeholder={String(
                  defaultMediaImageSteps(architecture, settings.modelPolicy),
                )}
                onChange={(event) =>
                  updateSampling({
                    numInferenceSteps:
                      event.target.value === ""
                        ? null
                        : Number(event.target.value),
                  })
                }
              />
              <MediaSamplingRange
                architecture={architecture}
                parameter="steps"
                value={
                  sampling.numInferenceSteps ??
                  defaultMediaImageSteps(architecture, settings.modelPolicy)
                }
              />
            </div>
            {architecture !== "flux-2" && !profile?.fixedGuidance ? (
              <div className={field}>
                <MediaParameterLabel
                  label="Guidance"
                  description={MEDIA_PARAMETER_DESCRIPTIONS.guidanceScale}
                />
                <input
                  aria-label="Guidance"
                  className={control}
                  type="number"
                  min={0}
                  max={20}
                  step={0.1}
                  value={sampling.guidanceScale ?? ""}
                  placeholder="Automatic"
                  onChange={(event) =>
                    updateSampling({
                      guidanceScale:
                        event.target.value === ""
                          ? null
                          : Number(event.target.value),
                    })
                  }
                />
                <MediaSamplingRange
                  architecture={architecture}
                  parameter="guidance"
                  value={
                    sampling.guidanceScale ??
                    mediaImageSamplingProfile(architecture)?.defaultGuidance ??
                    0
                  }
                />
              </div>
            ) : null}
          </>
        ) : null}

        {target === "video" ? (
          <MediaBasicVideoOptions
            videoSettings={videoSettings}
            model={model}
            onVideoChange={onVideoChange}
          />
        ) : null}
        {(target === "image" &&
          (local ||
            settings.seed != null ||
            (settings.memoryProfile ?? "auto") !== "auto")) ||
        target === "video" ? (
          <>
            {target === "image" ? (
              <>
                <div className={field}>
                  <MediaParameterLabel
                    label="Seed"
                    description={MEDIA_PARAMETER_DESCRIPTIONS.seed}
                  />
                  <select
                    aria-label="Seed"
                    className={control}
                    value={settings.seed == null ? "random" : "fixed"}
                    onChange={(event) =>
                      onChange({
                        ...settings,
                        seed: event.target.value === "random" ? null : 0,
                      })
                    }
                  >
                    <option value="random">Random</option>
                    <option value="fixed">Fixed</option>
                  </select>
                </div>
                {settings.seed != null ? (
                  <label className={field}>
                    <span>Value</span>
                    <input
                      className={control}
                      type="number"
                      min={0}
                      max={Number.MAX_SAFE_INTEGER}
                      step={1}
                      value={settings.seed}
                      onChange={(event) =>
                        onChange({
                          ...settings,
                          seed: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                ) : null}
              </>
            ) : (
              <div className={field}>
                <MediaParameterLabel
                  label="Seed"
                  description={MEDIA_PARAMETER_DESCRIPTIONS.seed}
                />
                <input
                  aria-label="Seed"
                  className={control}
                  type="number"
                  min={0}
                  max={Number.MAX_SAFE_INTEGER}
                  step={1}
                  placeholder="Random"
                  value={videoSettings.seed ?? ""}
                  onChange={(event) =>
                    onVideoChange({
                      ...videoSettings,
                      seed:
                        event.target.value === ""
                          ? null
                          : Number(event.target.value),
                    })
                  }
                />
              </div>
            )}
            {target === "video" ||
            architecture === "krea-2" ||
            (settings.memoryProfile ?? "auto") !== "auto" ? (
              <div className={`${field} col-span-full`}>
                <MediaParameterLabel
                  label="Memory"
                  description={MEDIA_PARAMETER_DESCRIPTIONS.memoryProfile}
                />
                <select
                  aria-label="Memory"
                  className={control}
                  value={
                    (target === "video"
                      ? videoSettings.memoryProfile
                      : settings.memoryProfile) ?? "auto"
                  }
                  onChange={(event) => {
                    const memoryProfile = event.target
                      .value as MediaVideoRecipeSettings["memoryProfile"];
                    if (target === "video")
                      onVideoChange({ ...videoSettings, memoryProfile });
                    else onChange({ ...settings, memoryProfile });
                  }}
                >
                  <option value="auto">Automatic</option>
                  <option value="memory-saver">Memory saver</option>
                  <option value="balanced">Balanced</option>
                  <option value="maximum-speed">Maximum speed</option>
                </select>
              </div>
            ) : null}
          </>
        ) : null}
        {target === "svg" ? (
          <>
            <div className={field}>
              <MediaParameterLabel
                label="Canvas size"
                description={MEDIA_PARAMETER_DESCRIPTIONS.canvasSize}
              />
              <input
                aria-label="Canvas size"
                className={control}
                type="number"
                min={128}
                max={4096}
                step={1}
                value={settings.svgTargetSize ?? 1024}
                onChange={(event) =>
                  onChange({
                    ...settings,
                    svgTargetSize: Number(event.target.value),
                  })
                }
              />
            </div>
            {settings.svgMode !== "vectorize" ? (
              <>
                <div className={field}>
                  <MediaParameterLabel
                    label="Candidates"
                    description={MEDIA_PARAMETER_DESCRIPTIONS.candidates}
                  />
                  <input
                    aria-label="Candidates"
                    className={control}
                    type="number"
                    min={settings.outputCount}
                    max={mediaSvgCandidateLimit(model?.id)}
                    step={1}
                    value={settings.svgCandidateCount ?? settings.outputCount}
                    onChange={(event) =>
                      onChange({
                        ...settings,
                        svgCandidateCount: Number(event.target.value),
                      })
                    }
                  />
                </div>
                <div className={field}>
                  <MediaParameterLabel
                    label="Outputs"
                    description={MEDIA_PARAMETER_DESCRIPTIONS.outputCount}
                  />
                  <input
                    aria-label="Outputs"
                    className={control}
                    type="number"
                    min={1}
                    max={6}
                    step={1}
                    value={settings.outputCount}
                    onChange={(event) =>
                      onChange({
                        ...settings,
                        outputCount: Number(event.target.value),
                        svgCandidateCount: Math.max(
                          settings.svgCandidateCount ?? 1,
                          Number(event.target.value),
                        ),
                      })
                    }
                  />
                </div>
              </>
            ) : null}
            <div className={field}>
              <MediaParameterLabel
                label="Text"
                description={MEDIA_PARAMETER_DESCRIPTIONS.svgTextPolicy}
              />
              <select
                aria-label="Text"
                className={control}
                value={settings.svgTextPolicy ?? "avoid"}
                onChange={(event) =>
                  onChange({
                    ...settings,
                    svgTextPolicy: event.target
                      .value as ImageRecipeSettings["svgTextPolicy"],
                  })
                }
              >
                <option value="avoid">Avoid text</option>
                <option value="editable">Editable</option>
                <option value="outlines">Outlines</option>
              </select>
            </div>
            {settings.svgMode === "vectorize" ? (
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.svgAutoCrop !== false}
                  onChange={(event) =>
                    onChange({ ...settings, svgAutoCrop: event.target.checked })
                  }
                />
                Crop to artwork
              </label>
            ) : null}
          </>
        ) : null}
        {target === "image" || target === "video" ? (
          <MessageRow lines={2} className="col-span-full">
            {imageError}
          </MessageRow>
        ) : null}
      </div>
    </section>
  );
};
