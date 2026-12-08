import type {
  MediaImageReferenceRole,
  MediaModelDescriptor,
} from "./contracts.js";
import { openMediaModelProfile } from "./open-model-profiles.js";

export interface MediaReferenceConditioningCapabilities {
  roles: readonly Exclude<MediaImageReferenceRole, "base" | "pose">[];
  maximumReferenceImages: number;
  adjustableInfluence: boolean;
  promptless: boolean;
}

const NONE: MediaReferenceConditioningCapabilities = {
  roles: [],
  maximumReferenceImages: 0,
  adjustableInfluence: false,
  promptless: false,
};

export const getMediaReferenceConditioningCapabilities = (
  model: MediaModelDescriptor | null,
): MediaReferenceConditioningCapabilities => {
  if (!model) return NONE;
  const profile = openMediaModelProfile(model.architecture);
  if (profile && profile.capabilities.includes("image-to-image")) {
    return {
      roles: ["subject", "style", "composition", "palette", "detail"],
      maximumReferenceImages: profile.maxReferences ?? 1,
      adjustableInfluence: false,
      promptless: false,
    };
  }
  if (model.providerId !== "local-diffusers") {
    return model.capabilities.includes("image-to-image")
      ? {
          roles: ["subject", "style", "composition", "palette", "detail"],
          maximumReferenceImages: model.capabilities.includes(
            "multi-reference-edit",
          )
            ? 8
            : 1,
          adjustableInfluence: false,
          promptless: false,
        }
      : NONE;
  }
  switch (model.architecture) {
    case "krea-2":
      return {
        roles: ["subject", "style", "composition", "palette", "detail"],
        maximumReferenceImages: 3,
        adjustableInfluence: false,
        promptless: true,
      };
    case "flux-2":
      return {
        roles: ["subject", "style", "composition", "palette", "detail"],
        maximumReferenceImages: 7,
        adjustableInfluence: false,
        promptless: true,
      };
    case "qwen-image-2.1":
      return {
        roles: ["subject", "style", "composition", "palette", "detail"],
        maximumReferenceImages: 7,
        adjustableInfluence: false,
        promptless: false,
      };
    case "stable-diffusion-1":
      return {
        roles: ["subject"],
        maximumReferenceImages: 3,
        adjustableInfluence: true,
        promptless: true,
      };
    case "stable-diffusion-xl":
    case "pony":
      return {
        roles: ["subject", "style", "composition"],
        maximumReferenceImages: 3,
        adjustableInfluence: true,
        promptless: true,
      };
    case "stable-diffusion-2":
    case "flux-1":
      return {
        roles: ["composition"],
        maximumReferenceImages: 1,
        adjustableInfluence: false,
        promptless: true,
      };
    default:
      return NONE;
  }
};

export const getMediaModelReferenceImageLimit = (
  model: MediaModelDescriptor | null,
  occupiedSourceImages = 0,
): number => {
  const sourceLimit = model?.capabilities.includes("multi-reference-edit")
    ? 8
    : 1;
  return Math.min(
    getMediaReferenceConditioningCapabilities(model).maximumReferenceImages,
    Math.max(0, sourceLimit - occupiedSourceImages),
  );
};

const POSE_ARCHITECTURES: readonly string[] = [
  "stable-diffusion-1",
  "stable-diffusion-2",
  "stable-diffusion-xl",
  "pony",
];

export const mediaModelSupportsPose = (
  model: MediaModelDescriptor | null,
): boolean =>
  model?.target === "local" &&
  POSE_ARCHITECTURES.includes(model.architecture ?? "");

export const mediaModelSupportsReferenceRole = (
  model: MediaModelDescriptor | null,
  role: MediaImageReferenceRole,
): boolean => {
  if (!model) return false;
  if (role === "base") return model.capabilities.includes("image-to-image");
  if (role === "pose") return false;
  return getMediaReferenceConditioningCapabilities(model).roles.includes(role);
};

export const mediaModelSupportsPromptlessConditioning = (
  model: MediaModelDescriptor | null,
  hasConditioning: boolean,
): boolean =>
  hasConditioning &&
  getMediaReferenceConditioningCapabilities(model).promptless;
