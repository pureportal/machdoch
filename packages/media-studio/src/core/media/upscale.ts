import type {
  MediaAssetRecord,
  MediaFlow,
  MediaFlowNode,
} from "./contracts.js";
import {
  createDefaultMediaNodeConfig,
  getMediaNodeDefinition,
} from "./node-registry.js";
import {
  serializeUpscaleSettings,
  type MediaUpscaleSettings,
} from "./upscale-settings.js";

export const MEDIA_UPSCALERS = [
  { id: "upscale-span", name: "SPAN", size: "9 MB" },
  { id: "upscale", name: "Real-ESRGAN", size: "67 MB" },
  { id: "upscale-swinir", name: "SwinIR", size: "17 MB" },
  { id: "upscale-steppe", name: "Steppe FLUX.2", size: "553 MB" },
  { id: "upscale-steppe-wan", name: "Steppe Wan", size: "1.2 GB" },
  { id: "upscale-kandinsky-sr", name: "Kandinsky ImageSR 2.0", size: "8.1 GB" },
  { id: "upscale-kandinsky-vsr", name: "Kandinsky VSR 2.0", size: "17.5 GB" },
] as const;

const STEPPE_FLUX_SOURCES = /flux[-.]?2|moss/i;
const STEPPE_WAN_SOURCES = /wan|qwen[-_]?image|krea/i;

function generationModel(asset: Pick<MediaAssetRecord, "operation">) {
  const operation = asset.operation as Record<string, unknown> | null;
  const details = (operation?.details ?? {}) as Record<string, unknown>;
  return [operation?.modelId, details.modelId, details.model]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
}

export function matchingSteppeUpscaler(
  asset: Pick<MediaAssetRecord, "kind" | "operation">,
): "upscale-steppe" | "upscale-steppe-wan" | null {
  const model = generationModel(asset);
  if (asset.kind === "video")
    return STEPPE_WAN_SOURCES.test(model) ? "upscale-steppe-wan" : null;
  if (STEPPE_FLUX_SOURCES.test(model)) return "upscale-steppe";
  if (STEPPE_WAN_SOURCES.test(model)) return "upscale-steppe-wan";
  return null;
}

export function validateUpscaleModel(
  modelId: string,
  settings: MediaUpscaleSettings,
  source: Pick<MediaAssetRecord, "kind"> | undefined,
): string | null {
  const video = source?.kind === "video";
  const scale = settings.sizeMode === "scale" ? settings.scale : null;
  if (modelId === "upscale-steppe-wan" && video) {
    if (scale !== 1 && scale !== 2)
      return "Steppe Wan upscales videos by exactly 2×.";
    return scale === 1 && settings.frameRate !== 2
      ? "Choose 2× or double the frame rate."
      : null;
  }
  if (settings.frameRate === 2)
    return "Only Steppe Wan doubles the frame rate of videos.";
  if (modelId === "upscale-kandinsky-vsr")
    return !video
      ? "Kandinsky VSR upscales videos."
      : scale === 2 || scale === 2.25 || scale === 4
        ? null
        : "Kandinsky VSR upscales by exactly 2×, 2.25× or 4×.";
  if (modelId === "upscale-kandinsky-sr")
    return video
      ? "Kandinsky ImageSR upscales images."
      : scale === 1 || scale === 2 || scale === 4
        ? null
        : "Kandinsky ImageSR upscales by exactly 1×, 2× or 4×.";
  if (modelId === "upscale-steppe" && video)
    return "Steppe FLUX.2 upscales images.";
  if (modelId !== "upscale-steppe" && modelId !== "upscale-steppe-wan")
    return null;
  return scale === 2 || scale === 4
    ? null
    : "Steppe upscales by exactly 2× or 4×.";
}

export function isNativeUpscaler(modelId: string): boolean {
  return [
    "upscale-steppe",
    "upscale-steppe-wan",
    "upscale-kandinsky-sr",
    "upscale-kandinsky-vsr",
  ].includes(modelId);
}

function upscaleConfig(settings: MediaUpscaleSettings, video: boolean) {
  const { frameRate, creativity, ...config } =
    serializeUpscaleSettings(settings);
  return video ? { ...config, frameRate } : { ...config, creativity };
}

export function createMediaUpscaleFlow(input: {
  asset: Pick<MediaAssetRecord, "id" | "kind">;
  modelPath: string;
  settings: MediaUpscaleSettings;
  id: string;
  createdAt: string;
}): MediaFlow {
  if (!["image", "video"].includes(input.asset.kind))
    throw new Error("Choose an image or video.");
  const video = input.asset.kind === "video";
  const port = video ? "video" : "image";
  const node = (
    id: string,
    type: MediaFlowNode["type"],
    config: Record<string, unknown>,
  ): MediaFlowNode => ({
    id,
    type,
    version: 1,
    label: getMediaNodeDefinition(type)!.displayName,
    layer: getMediaNodeDefinition(type)!.layer,
    config: { ...createDefaultMediaNodeConfig(type), ...config },
  });
  return {
    schemaVersion: 1,
    id: input.id,
    name: video ? "Upscale video" : "Upscale image",
    description: "",
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes: [
      node("source", video ? "source.video" : "source.image", {
        assetId: input.asset.id,
      }),
      node("upscale", video ? "operation.upscale-video" : "operation.upscale", {
        modelPath: input.modelPath,
        ...upscaleConfig(input.settings, video),
      }),
      node("output", video ? "output.video" : "output.asset", {}),
    ],
    edges: [
      ["source", "upscale"],
      ["upscale", "output"],
    ].map(([fromNodeId, toNodeId]) => ({
      id: `${fromNodeId}-${toNodeId}`,
      fromNodeId: fromNodeId!,
      fromPortId: port,
      toNodeId: toNodeId!,
      toPortId: port,
    })),
  };
}
