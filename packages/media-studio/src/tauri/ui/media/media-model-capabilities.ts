import type {
  MediaCapability,
  MediaGenerationTarget,
  MediaModelAddonKind,
  MediaModelDescriptor,
} from "../../../core/media/contracts.js";
import { mediaModelSupportsGenerationTarget } from "../../../core/media/model-library.js";
import { isMediaModelReady } from "../../../core/media/model-readiness.js";
import {
  getMediaModelReferenceImageLimit,
  mediaModelSupportsPose,
} from "../../../core/media/reference-conditioning.js";

export type MediaModelCapabilityValue = boolean | number;

export interface MediaModelCapabilityColumn {
  id: string;
  label: string;
  read: (model: MediaModelDescriptor) => MediaModelCapabilityValue;
}

export interface MediaModelCapabilitySheet {
  id: string;
  label: string;
  columns: readonly MediaModelCapabilityColumn[];
  models: readonly MediaModelDescriptor[];
}

const capability = (
  id: MediaCapability,
  label: string,
): MediaModelCapabilityColumn => ({
  id,
  label,
  read: (model) => model.capabilities.includes(id),
});

const addon = (
  kind: MediaModelAddonKind,
  label: string,
): MediaModelCapabilityColumn => ({
  id: kind,
  label,
  read: (model) =>
    model.addonCapabilities.some((entry) => entry.kind === kind),
});

const SHEETS: ReadonlyArray<{
  id: string;
  label: string;
  targets: readonly MediaGenerationTarget[];
  columns: readonly MediaModelCapabilityColumn[];
}> = [
  {
    id: "image",
    label: "Image",
    targets: ["image"],
    columns: [
      capability("text-to-image", "Text to image"),
      capability("image-to-image", "Image edit"),
      {
        id: "reference-images",
        label: "Reference images",
        read: (model) => getMediaModelReferenceImageLimit(model),
      },
      capability("masked-image-edit", "Inpainting"),
      { id: "pose", label: "Pose", read: mediaModelSupportsPose },
      capability("transparent-output", "Transparency"),
      addon("lora", "LoRA"),
      addon("textual-inversion", "Embeddings"),
    ],
  },
  {
    id: "video",
    label: "Video",
    targets: ["video"],
    columns: [
      capability("text-to-video", "Text to video"),
      capability("image-to-video", "Image to video"),
      capability("start-end-to-video", "Start and end frame"),
      capability("alpha-video", "Transparency"),
      addon("lora", "LoRA"),
    ],
  },
  {
    id: "svg",
    label: "SVG",
    targets: ["svg"],
    columns: [
      capability("text-to-svg", "Text to SVG"),
      capability("image-to-svg", "Image to SVG"),
    ],
  },
  {
    id: "audio",
    label: "Audio",
    targets: ["audio"],
    columns: [
      capability("text-to-audio", "Text to audio"),
      capability("audio-to-audio", "Audio to audio"),
    ],
  },
  {
    id: "3d",
    label: "3D",
    targets: ["splat", "mesh"],
    columns: [
      capability("image-to-3d", "Gaussian splat"),
      capability("multiview-to-3d", "Mesh"),
    ],
  },
];

const isSupported = (value: MediaModelCapabilityValue): boolean =>
  value === true || (typeof value === "number" && value > 0);

export const createMediaModelCapabilitySheets = (
  models: readonly MediaModelDescriptor[],
): MediaModelCapabilitySheet[] => {
  const listed = models
    .filter((model) => model.lifecycle !== "removed")
    .sort(
      (left, right) =>
        Number(isMediaModelReady(right)) - Number(isMediaModelReady(left)) ||
        left.displayName.localeCompare(right.displayName, undefined, {
          numeric: true,
          sensitivity: "base",
        }),
    );
  return SHEETS.flatMap(({ targets, columns, ...sheet }) => {
    const sheetModels = listed.filter((model) =>
      targets.some((target) =>
        mediaModelSupportsGenerationTarget(model, target),
      ),
    );
    const sheetColumns = columns.filter((column) =>
      sheetModels.some((model) => isSupported(column.read(model))),
    );
    return sheetModels.length > 0
      ? [{ ...sheet, columns: sheetColumns, models: sheetModels }]
      : [];
  });
};
