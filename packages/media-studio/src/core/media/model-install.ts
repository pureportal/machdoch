import type { MediaModelInstallPlan } from "./contracts.js";

export const LOCAL_FLUX_MODEL_ID = "local:flux-2-klein-4b";
export const LOCAL_BIREFNET_MODEL_ID = "local:birefnet-matting";

const PREVIEW_PLANS: Record<string, MediaModelInstallPlan> = {
  [LOCAL_FLUX_MODEL_ID]: {
    modelId: LOCAL_FLUX_MODEL_ID,
    displayName: "FLUX.2 klein 4B",
    componentId: "model-flux-2-klein-4b",
    downloadBytes: 15_980_141_329,
    diskBytes: 15_980_141_329,
    availableBytes: null,
    alreadyInstalled: false,
    licenseName: "Apache License 2.0",
    licenseRequiresAcceptance: true,
  },
  [LOCAL_BIREFNET_MODEL_ID]: {
    modelId: LOCAL_BIREFNET_MODEL_ID,
    displayName: "BiRefNet Matting",
    componentId: "model-birefnet-matting",
    downloadBytes: 972_668_808,
    diskBytes: 972_668_808,
    availableBytes: null,
    alreadyInstalled: false,
    licenseName: "MIT License",
    licenseRequiresAcceptance: true,
  },
};

export const createPreviewInstallPlan = (
  modelId: string,
  alreadyInstalled = false,
): MediaModelInstallPlan => {
  const plan = PREVIEW_PLANS[modelId];
  if (!plan) {
    throw new Error("This model has no managed download.");
  }
  return { ...plan, alreadyInstalled };
};
