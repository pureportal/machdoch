import type { ImageRecipeSettings, MediaModelDescriptor } from "./contracts.js";
import { listSelectableMediaModels } from "./model-library.js";

const UNLIMITED_SVG_MODEL_ID = "local-svg:Unlimited-SVG";

export const mediaSvgCandidateLimit = (
  modelId: string | null | undefined,
): number =>
  modelId === UNLIMITED_SVG_MODEL_ID || modelId?.startsWith("recraft:")
    ? 6
    : 16;

export const mediaSvgNeedsImageModel = (
  modelId: string | null | undefined,
  settings: Pick<ImageRecipeSettings, "outputFormat" | "svgMode">,
): boolean =>
  modelId === UNLIMITED_SVG_MODEL_ID &&
  settings.outputFormat === "svg" &&
  settings.svgMode !== "vectorize";

export const listMediaSvgImageModels = (
  models: readonly MediaModelDescriptor[],
  runnableModelIds: readonly string[] | null = null,
): MediaModelDescriptor[] =>
  listSelectableMediaModels(models, {
    target: "image",
    requiredCapabilities: ["text-to-image"],
    allowedModelIds: runnableModelIds,
  }).filter((model) => model.target === "local");

export const resolveMediaSvgImageModel = (
  imageModels: readonly MediaModelDescriptor[],
  svgImageModelId: string | null | undefined,
): MediaModelDescriptor | null =>
  svgImageModelId
    ? (imageModels.find((model) => model.id === svgImageModelId) ?? null)
    : (imageModels.find((model) => model.recommended) ??
      imageModels[0] ??
      null);

export const mediaSvgRequestImageModelId = (
  modelId: string,
  settings: Pick<
    ImageRecipeSettings,
    "outputFormat" | "svgMode" | "svgImageModelId"
  >,
  imageModels: readonly MediaModelDescriptor[],
): string | null =>
  mediaSvgNeedsImageModel(modelId, settings)
    ? (resolveMediaSvgImageModel(imageModels, settings.svgImageModelId)?.id ??
      null)
    : null;
