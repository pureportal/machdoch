import type { MediaModelDescriptor } from "./contracts.js";
import { getMediaModelAddonCapabilities } from "./model-addons.js";
import { createOpenMediaModels } from "./open-model-profiles.js";
import { VIDEO_CUTOUT_MODEL_ID, VIDEO_EDIT_MODEL_ID } from "./video-tool-models.js";

export const createManagedGenerationModels = (
  catalogRevision: string,
): MediaModelDescriptor[] => [
  ...(
    [
      {
        id: "local:wan2.2-ti2v-5b",
        providerId: "local-diffusers",
        displayName: "Wan2.2 TI2V 5B",
        family: "Wan2.2",
        architecture: "wan-2.2-ti2v",
        packageType: "diffusers",
        capabilities: [
          "text-to-video",
          "image-to-video",
          "start-end-to-video",
          "transparent-output",
          "alpha-video",
          "video-composite",
        ],
        minVramGb: 24,
        expectedDownloadGb: 31.85,
        speedScore: 45,
        qualityScore: 88,
        source: "https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B-Diffusers",
        license: { name: "Apache License 2.0", spdxId: "Apache-2.0" },
      },
      {
        id: "local-svg:Unlimited-SVG",
        providerId: "local-onnx",
        displayName: "Unlimited SVG",
        family: "Unlimited SVG",
        architecture: "unlimited-svg",
        packageType: "gguf",
        capabilities: ["text-to-svg", "image-to-svg"],
        minVramGb: 8,
        expectedDownloadGb: 3.72,
        speedScore: 80,
        qualityScore: 94,
        source: "https://huggingface.co/baidu/Unlimited-SVG",
        license: { name: "MIT License", spdxId: "MIT" },
      },
    ] satisfies Array<
      Pick<
        MediaModelDescriptor,
        | "id"
        | "providerId"
        | "displayName"
        | "family"
        | "architecture"
        | "packageType"
        | "capabilities"
        | "minVramGb"
        | "expectedDownloadGb"
        | "speedScore"
        | "qualityScore"
      > & {
        source: string;
        license: Pick<MediaModelDescriptor["license"], "name" | "spdxId">;
      }
    >
  ).map(
    ({ source, license, ...model }): MediaModelDescriptor => ({
      ...model,
      target: "local",
      lifecycle: "active",
      lifecycleCheckedAt: "2026-09-20T00:00:00.000Z",
      lifecycleStaleAfterSeconds: 10 * 365 * 24 * 60 * 60,
      lifecycleSourceUrl: source,
      catalogRevision,
      configured: true,
      installed: false,
      bundled: false,
      installationStatus: "not-installed",
      addonCapabilities: getMediaModelAddonCapabilities(
        model.providerId,
        model.architecture,
      ),
      management: {
        acquisition: "managed-install",
      },
      runtimeReadiness: "unverified",
      license: {
        ...license,
        sourceUrl: source,
        commercialUse: "allowed",
        requiresAcceptance: false,
      },
      recommended: true,
      privacySummary: "Prompts and references remain on this device.",
      userImported: false,
    }),
  ),
  {
    id: "local:idol",
    displayName: "Idol",
    family: "Idol",
    architecture: "idol",
    packageType: "idol",
    capabilities: ["image-to-3d"],
    minVramGb: 10,
    expectedDownloadGb: 6.16,
    speedScore: 70,
    qualityScore: 86,
    providerId: "local-diffusers",
    target: "local",
    lifecycle: "active",
    lifecycleCheckedAt: "2026-11-03T00:00:00.000Z",
    lifecycleStaleAfterSeconds: 10 * 365 * 24 * 60 * 60,
    lifecycleSourceUrl: "https://speridlabs.com/research/idol",
    catalogRevision,
    configured: true,
    installed: false,
    bundled: false,
    installationStatus: "not-installed",
    addonCapabilities: getMediaModelAddonCapabilities("local-diffusers", "idol"),
    management: { acquisition: "managed-install" },
    runtimeReadiness: "unverified",
    license: {
      name: "Apache License 2.0 and DINOv3 License",
      spdxId: null,
      sourceUrl: "https://ai.meta.com/resources/models-and-libraries/dinov3-license",
      commercialUse: "review-required",
      requiresAcceptance: true,
    },
    recommended: true,
    privacySummary: "Images and generated objects remain on this device.",
    userImported: false,
  },
  ...(
    [
      {
        id: "local:hunyuan3d-2mv",
        displayName: "Hunyuan3D-2mv",
        architecture: "hunyuan3d-2mv",
        expectedDownloadGb: 4.93,
        speedScore: 52,
        qualityScore: 90,
      },
      {
        id: "local:hunyuan3d-2mv-turbo",
        displayName: "Hunyuan3D-2mv Turbo",
        architecture: "hunyuan3d-2mv-turbo",
        expectedDownloadGb: 5.34,
        speedScore: 88,
        qualityScore: 84,
      },
    ] as const
  ).map(
    (model): MediaModelDescriptor => ({
      ...model,
      family: "Hunyuan3D",
      packageType: "hunyuan3d",
      capabilities: ["multiview-to-3d"],
      minVramGb: 8,
      providerId: "local-diffusers",
      target: "local",
      lifecycle: "active",
      lifecycleCheckedAt: "2026-11-24T00:00:00.000Z",
      lifecycleStaleAfterSeconds: 10 * 365 * 24 * 60 * 60,
      lifecycleSourceUrl: "https://huggingface.co/tencent/Hunyuan3D-2mv",
      catalogRevision,
      configured: true,
      installed: false,
      bundled: false,
      installationStatus: "not-installed",
      addonCapabilities: getMediaModelAddonCapabilities(
        "local-diffusers",
        model.architecture,
      ),
      management: { acquisition: "managed-install" },
      runtimeReadiness: "unverified",
      license: {
        name: "Tencent Hunyuan 3D 2.0 Community License",
        spdxId: null,
        sourceUrl: "https://huggingface.co/tencent/Hunyuan3D-2mv/blob/main/LICENSE",
        commercialUse: "review-required",
        requiresAcceptance: true,
      },
      recommended: true,
      privacySummary: "Images and generated objects remain on this device.",
      userImported: false,
    }),
  ),
  ...(
    [
      {
        id: VIDEO_CUTOUT_MODEL_ID,
        providerId: "local-onnx",
        displayName: "BEN3",
        family: "BEN",
        architecture: null,
        packageType: "onnx",
        capabilities: ["video-background-remove"],
        expectedDownloadGb: 0.43,
        speedScore: 60,
        qualityScore: 82,
        lifecycleSourceUrl: "https://huggingface.co/PramaLLC/BEN3",
        licenseName: "MIT License and DINOv3 License",
        licenseUrl:
          "https://ai.meta.com/resources/models-and-libraries/dinov3-license",
      },
      {
        id: VIDEO_EDIT_MODEL_ID,
        providerId: "local-diffusers",
        displayName: "Kiwi-Edit 5B",
        family: "Kiwi-Edit",
        architecture: "kiwi-edit",
        packageType: "diffusers",
        capabilities: ["video-edit"],
        minVramGb: 16,
        expectedDownloadGb: 20.42,
        speedScore: 30,
        qualityScore: 75,
        lifecycleSourceUrl:
          "https://huggingface.co/linyq/kiwi-edit-5b-instruct-reference-diffusers",
        licenseName: "MIT License and Qwen Research License",
        licenseUrl:
          "https://huggingface.co/Qwen/Qwen2.5-VL-3B-Instruct/blob/main/LICENSE",
      },
    ] satisfies Array<
      Pick<
        MediaModelDescriptor,
        | "id"
        | "providerId"
        | "displayName"
        | "family"
        | "architecture"
        | "packageType"
        | "capabilities"
        | "minVramGb"
        | "expectedDownloadGb"
        | "speedScore"
        | "qualityScore"
        | "lifecycleSourceUrl"
      > & { licenseName: string; licenseUrl: string }
    >
  ).map(
    ({ licenseName, licenseUrl, ...model }): MediaModelDescriptor => ({
      ...model,
      target: "local",
      lifecycle: "active",
      lifecycleCheckedAt: "2026-12-26T00:00:00.000Z",
      lifecycleStaleAfterSeconds: 10 * 365 * 24 * 60 * 60,
      catalogRevision,
      configured: true,
      installed: false,
      bundled: false,
      installationStatus: "not-installed",
      addonCapabilities: [],
      management: { acquisition: "managed-install" },
      runtimeReadiness: "unverified",
      license: {
        name: licenseName,
        spdxId: null,
        sourceUrl: licenseUrl,
        commercialUse: "review-required",
        requiresAcceptance: true,
      },
      recommended: true,
      privacySummary: "Videos remain on this device.",
      userImported: false,
    }),
  ),
  ...createOpenMediaModels(catalogRevision),
];
