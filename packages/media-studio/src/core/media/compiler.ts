import {
  mediaVideoDimensionsError,
  isMediaVideoFrameCountValid,
} from "./video-quality.js";
import { openMediaModelProfile } from "./open-model-profiles.js";
import { attachMediaImageLayout, readMediaImageLayoutSettings } from "./image-layout-flow.js";
import { mediaImageLayoutCapabilityError } from "./image-layout-capabilities.js";
import {
  mediaImageSamplingError,
  readMediaImageSampling,
} from "./image-sampling.js";
import { createMediaFlowFingerprint } from "./canonicalize.js";
import {
  listMediaSvgImageModels,
  mediaSvgNeedsImageModel,
  resolveMediaSvgImageModel,
} from "./svg-generation.js";
import { compileAudioFlow } from "./audio-flow.js";
import { compileSplatFlow } from "./splat-flow.js";
import { compileMeshFlow } from "./mesh-flow.js";
import {
  compileConnectedMediaFlow,
  requiresWorkflowCompilation,
} from "./workflow-compiler.js";
import {
  getMediaNodeDefinition,
  orderMediaFlowNodes,
  validateMediaFlowDocument,
} from "./node-registry.js";
import { resolveMediaFlowVariables } from "./variables.js";
import { resolveMediaNodePrompt } from "./prompt-resolution.js";
import { inspectMediaModelAddonCompatibility } from "./model-addons.js";
import {
  getMediaReferenceConditioningCapabilities,
  mediaModelSupportsPromptlessConditioning,
  mediaModelSupportsReferenceRole,
} from "./reference-conditioning.js";
import {
  hasMediaImageMaskContent,
  normalizeMediaImageMask,
} from "./image-mask.js";
import {
  describeMediaModelReadiness,
  isMediaModelReady,
} from "./model-readiness.js";
import {
  DEFAULT_SUBJECT_CUTOUT_MODEL_PRIORITY,
  readSubjectCutoutModelPriority,
  subjectCutoutModelLabel,
} from "./subject-cutout-policy.js";
import type {
  ImageRecipeSettings,
  MediaImageTransformRequest,
  MediaCompiledPlan,
  MediaCapability,
  MediaCompilerDiagnostic,
  MediaExecutionStep,
  MediaFlow,
  MediaFlowEdge,
  MediaFlowGroupColor,
  MediaFlowLayout,
  MediaFlowLayoutComment,
  MediaFlowLayoutGroup,
  MediaFlowNode,
  MediaImageOutputBranch,
  MediaImagePostProcessingOperation,
  MediaModelDescriptor,
  MediaModelAddonDescriptor,
  MediaModelAddonSelection,
  MediaResolvedModelAddon,
  MediaImageReferenceRole,
  MediaProviderPolicy,
  MediaVideoRecipeSettings,
} from "./contracts.js";

interface CreateImageFlowInputBase {
  id: string;
  createdAt: string;
  settings: ImageRecipeSettings;
}

interface CreateImageRecipeFlowInput extends CreateImageFlowInputBase {
  review?: {
    instructions: string;
    maxSelections: number;
    requireComment: boolean;
  };
}

interface CreateImageEditFlowInput extends CreateImageFlowInputBase {
  sourceAssetId: string;
  sourceRole?: MediaImageReferenceRole;
  sourceInfluence?: number;
  editStrength?: number;
  referenceAssets?: readonly {
    assetId: string;
    role: Exclude<MediaImageReferenceRole, "base">;
    influence?: number;
  }[];
}

interface CreateImageToVideoFlowInput {
  id: string;
  createdAt: string;
  sourceAssetId?: string;
  lastFrameAssetId?: string;
  prompt?: string;
  settings?: Partial<MediaVideoRecipeSettings>;
}

interface CreateGeneratedLoopVideoFlowInput {
  id: string;
  createdAt: string;
  prompt?: string;
  imageModelId?: string | null;
  imageModelAddons?: readonly MediaModelAddonSelection[];
  settings?: MediaVideoRecipeSettings;
}

interface CompileMediaFlowInput {
  flow: MediaFlow;
  models: readonly MediaModelDescriptor[];
  addons?: readonly MediaModelAddonDescriptor[];
  compiledAt: string;
}

const createNode = (
  id: string,
  type: MediaFlowNode["type"],
  label: string,
  layer: MediaFlowNode["layer"],
  config: Record<string, unknown>,
): MediaFlowNode => ({ id, type, version: 1, label, layer, config });

const createEdge = (
  id: string,
  fromNodeId: string,
  fromPortId: string,
  toNodeId: string,
  toPortId: string,
): MediaFlowEdge => ({
  id,
  fromNodeId,
  fromPortId,
  toNodeId,
  toPortId,
});

export const createImageRecipeFlow = ({
  id,
  createdAt,
  settings,
  review,
}: CreateImageRecipeFlowInput): MediaFlow => {
  const isSvgVectorization =
    settings.outputFormat === "svg" && settings.svgMode === "vectorize";
  const prompt = createNode(
    "prompt",
    "source.prompt",
    "Creative brief",
    "source",
    {
      prompt: settings.prompt,
    },
  );
  const generate = createNode(
    "generate",
    "task.generate-image",
    settings.outputFormat === "svg" ? "Generate SVG" : "Generate image",
    "task",
    {
      providerPolicy: settings.providerPolicy,
      modelPolicy: settings.modelPolicy,
      modelId: settings.modelId,
      modelAddons: settings.modelAddons,
      ...settings.sampling,
      aspectRatio: settings.aspectRatio,
      outputCount: settings.outputCount,
      outputFormat: settings.outputFormat,
      transparentBackground: settings.transparentBackground,
      svgMode: settings.svgMode ?? "generate",
      svgAutoCrop: settings.svgAutoCrop !== false,
      svgTargetSize: settings.svgTargetSize ?? 1024,
      svgStyle: settings.svgStyle ?? "illustration",
      svgTextPolicy: settings.svgTextPolicy ?? "avoid",
      svgCandidateCount: settings.svgCandidateCount ?? settings.outputCount,
      svgCriticEnabled: settings.svgCriticEnabled === true,
      svgImageModelId: settings.svgImageModelId ?? null,
      poseStrength: settings.poseStrength,
      poseStart: settings.poseStart ?? 0,
      poseEnd: settings.poseEnd ?? 1,
      memoryProfile: settings.memoryProfile ?? "auto",
    },
  );
  const seed =
    typeof settings.seed === "number"
      ? createNode("seed", "source.seed", "Seed", "source", {
          seed: settings.seed,
        })
      : null;
  const nodes: MediaFlowNode[] = isSvgVectorization
    ? [...(seed ? [seed] : []), generate]
    : [prompt, ...(seed ? [seed] : []), generate];
  const edges: MediaFlowEdge[] = isSvgVectorization
    ? seed
      ? [createEdge("seed-to-generate", seed.id, "seed", generate.id, "seed")]
      : []
    : [
        createEdge(
          "prompt-to-generate",
          "prompt",
          "prompt",
          "generate",
          "prompt",
        ),
        ...(seed
          ? [
              createEdge(
                "seed-to-generate",
                seed.id,
                "seed",
                generate.id,
                "seed",
              ),
            ]
          : []),
      ];
  const generationReferences =
    settings.outputFormat === "svg" ? settings.referenceImages : [];
  generationReferences.forEach((reference, index) => {
    const source = createNode(
      `reference-${index + 1}`,
      "source.image",
      `Reference ${index + 1}`,
      "source",
      {
        assetId: reference.assetId,
        referenceRole: reference.role,
        influence: reference.influence,
      },
    );
    nodes.push(source);
    edges.push(
      createEdge(
        `reference-${index + 1}-to-generate`,
        source.id,
        "image",
        generate.id,
        "image",
      ),
    );
  });
  if (settings.poseImageAssetId) {
    const pose = createNode("pose-image", "source.image", "Pose", "source", {
      assetId: settings.poseImageAssetId,
      referenceRole: "pose",
      influence: 1,
    });
    nodes.push(pose);
    edges.push(
      createEdge("pose-to-generate", pose.id, "image", generate.id, "image"),
    );
  }
  attachMediaImageLayout(nodes, edges, generate.id, settings);
  let previousNodeId = generate.id;

  if (settings.transparentBackground && settings.outputFormat !== "svg") {
    const subjectCutout = createNode(
      "subject-cutout",
      "operation.subject-cutout",
      "Cut out subject",
      "operation",
      {
        modelPriority: [...DEFAULT_SUBJECT_CUTOUT_MODEL_PRIORITY],
        outputMatte: true,
      },
    );
    nodes.push(subjectCutout);
    edges.push(
      createEdge(
        "generate-to-subject-cutout",
        previousNodeId,
        "image",
        subjectCutout.id,
        "image",
      ),
    );
    previousNodeId = subjectCutout.id;
  }

  if (settings.qualityGateEnabled) {
    const analyze = createNode(
      "quality-analyze",
      "operation.quality-analyze",
      "Analyze quality",
      "operation",
      { profile: "technical-image-baseline" },
    );
    const gate = createNode(
      "quality-gate",
      "control.quality-gate",
      "Quality gate",
      "control",
      { onUnknown: "fail", profile: "technical-image-baseline" },
    );
    nodes.push(analyze, gate);
    edges.push(
      createEdge(
        "image-to-quality-analyze",
        previousNodeId,
        "image",
        analyze.id,
        "image",
      ),
      createEdge(
        "quality-analyze-to-gate",
        analyze.id,
        "report",
        gate.id,
        "report",
      ),
      createEdge(
        "image-to-quality-gate",
        previousNodeId,
        "image",
        gate.id,
        "image",
      ),
    );
    previousNodeId = gate.id;
  }

  if (review) {
    const humanReview = createNode(
      "human-review",
      "control.human-review",
      "Choose final images",
      "control",
      {
        instructions: review.instructions,
        maxSelections: review.maxSelections,
        requireComment: review.requireComment,
      },
    );
    nodes.push(humanReview);
    edges.push(
      createEdge(
        "image-to-human-review",
        previousNodeId,
        "image",
        humanReview.id,
        "image",
      ),
    );
    previousNodeId = humanReview.id;
  }

  const output = createNode(
    "asset-output",
    "output.asset",
    "Save assets",
    "output",
    {
      format: settings.outputFormat,
      outputCount: review
        ? Math.min(settings.outputCount, review.maxSelections)
        : settings.outputCount,
    },
  );
  nodes.push(output);
  edges.push(
    createEdge("result-to-output", previousNodeId, "image", output.id, "image"),
  );

  return {
    schemaVersion: 1,
    id,
    name: "Create image",
    description:
      "Prompt-to-image recipe with explicit quality and output steps.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes,
    edges,
  };
};

export const createImageEditFlow = ({
  id,
  createdAt,
  settings,
  sourceAssetId,
  sourceRole = "base",
  sourceInfluence = 1,
  editStrength = 0.65,
  referenceAssets = [],
}: CreateImageEditFlowInput): MediaFlow => {
  if (referenceAssets.length > 7) {
    throw new Error(
      "Image edits support at most eight references including the base image.",
    );
  }
  const prompt = createNode(
    "prompt",
    "source.prompt",
    "Edit instructions",
    "source",
    {
      prompt: settings.prompt,
    },
  );
  const source = createNode(
    "source-image",
    "source.image",
    "Source image",
    "source",
    {
      assetId: sourceAssetId,
      referenceRole: sourceRole,
      influence: sourceInfluence,
    },
  );
  const additionalSources = referenceAssets.map((reference, index) =>
    createNode(
      `reference-image-${index + 1}`,
      "source.image",
      `${reference.role[0]?.toUpperCase() ?? ""}${reference.role.slice(1)} reference`,
      "source",
      {
        assetId: reference.assetId,
        referenceRole: reference.role,
        influence: reference.influence ?? 1,
      },
    ),
  );
  const edit = createNode("edit", "task.edit-image", "Generate", "task", {
    providerPolicy: settings.providerPolicy,
    modelPolicy: settings.modelPolicy,
    modelId: settings.modelId,
    modelAddons: settings.modelAddons,
    ...settings.sampling,
    aspectRatio: settings.aspectRatio,
    outputCount: settings.outputCount,
    outputFormat: settings.outputFormat,
    editStrength: settings.editStrength ?? editStrength,
    editMask: settings.editMask ?? null,
    maskStrength: settings.maskStrength ?? 1,
    poseStrength: settings.poseStrength,
    poseStart: settings.poseStart ?? 0,
    poseEnd: settings.poseEnd ?? 1,
    requireChromaBackground: settings.requireChromaBackground === true,
    memoryProfile: settings.memoryProfile ?? "auto",
  });
  const poseSource = settings.poseImageAssetId
    ? createNode("pose-image", "source.image", "Pose", "source", {
        assetId: settings.poseImageAssetId,
        referenceRole: "pose",
        influence: 1,
      })
    : null;
  const seed =
    typeof settings.seed === "number"
      ? createNode("seed", "source.seed", "Seed", "source", {
          seed: settings.seed,
        })
      : null;
  const nodes: MediaFlowNode[] = [
    prompt,
    source,
    ...additionalSources,
    ...(poseSource ? [poseSource] : []),
    ...(seed ? [seed] : []),
    edit,
  ];
  const edges: MediaFlowEdge[] = [
    createEdge("prompt-to-edit", "prompt", "prompt", "edit", "prompt"),
    createEdge("source-to-edit", "source-image", "image", "edit", "image"),
    ...additionalSources.map((reference, index) =>
      createEdge(
        `reference-${index + 1}-to-edit`,
        reference.id,
        "image",
        "edit",
        "image",
      ),
    ),
    ...(poseSource
      ? [createEdge("pose-to-edit", poseSource.id, "image", edit.id, "image")]
      : []),
    ...(seed
      ? [createEdge("seed-to-edit", seed.id, "seed", edit.id, "seed")]
      : []),
  ];
  attachMediaImageLayout(nodes, edges, edit.id, settings);
  let previousNodeId = edit.id;

  if (settings.transparentBackground) {
    const subjectCutout = createNode(
      "subject-cutout",
      "operation.subject-cutout",
      "Cut out subject",
      "operation",
      {
        modelPriority: [...DEFAULT_SUBJECT_CUTOUT_MODEL_PRIORITY],
        outputMatte: true,
      },
    );
    nodes.push(subjectCutout);
    edges.push(
      createEdge(
        "edit-to-subject-cutout",
        previousNodeId,
        "image",
        subjectCutout.id,
        "image",
      ),
    );
    previousNodeId = subjectCutout.id;
  }

  if (settings.qualityGateEnabled) {
    const analyze = createNode(
      "quality-analyze",
      "operation.quality-analyze",
      "Analyze quality",
      "operation",
      { profile: "technical-image-baseline" },
    );
    const gate = createNode(
      "quality-gate",
      "control.quality-gate",
      "Quality gate",
      "control",
      { onUnknown: "fail", profile: "technical-image-baseline" },
    );
    nodes.push(analyze, gate);
    edges.push(
      createEdge(
        "edited-image-to-quality-analyze",
        previousNodeId,
        "image",
        analyze.id,
        "image",
      ),
      createEdge(
        "quality-analyze-to-gate",
        analyze.id,
        "report",
        gate.id,
        "report",
      ),
      createEdge(
        "edited-image-to-quality-gate",
        previousNodeId,
        "image",
        gate.id,
        "image",
      ),
    );
    previousNodeId = gate.id;
  }

  const output = createNode(
    "asset-output",
    "output.asset",
    "Save assets",
    "output",
    {
      format: settings.outputFormat,
      outputCount: settings.outputCount,
    },
  );
  nodes.push(output);
  edges.push(
    createEdge("result-to-output", previousNodeId, "image", output.id, "image"),
  );

  return {
    schemaVersion: 1,
    id,
    name: "Edit image",
    description:
      "Text-guided image edit with an explicit immutable source and output lineage.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes,
    edges,
  };
};

export const createImageToVideoFlow = ({
  id,
  createdAt,
  sourceAssetId,
  lastFrameAssetId,
  prompt: promptText = "",
  settings,
}: CreateImageToVideoFlowInput): MediaFlow => {
  if (lastFrameAssetId && !sourceAssetId) {
    throw new Error("A video last frame requires an explicit first frame.");
  }

  const aspectRatio = settings?.aspectRatio ?? "1:1";
  const loopMode = settings?.loopMode ?? "none";
  const transparentBackground = settings?.transparentBackground ?? false;
  const videoModelId =
    settings?.modelId ??
    (loopMode === "seamless"
      ? "local:wan2.2-ti2v-5b"
      : lastFrameAssetId && lastFrameAssetId !== sourceAssetId
        ? "local:framepack-i2v-hy-13b"
        : "local:hunyuan-video-1.5-i2v-step-distilled");
  const profile = openMediaModelProfile(videoModelId.replace(/^local:/u, ""));
  const prompt = createNode(
    "video-prompt",
    "source.prompt",
    "Motion brief",
    "source",
    { prompt: promptText },
  );
  const generate = createNode(
    "generate-video",
    "task.generate-video",
    sourceAssetId ? "Animate image" : "Generate video",
    "task",
    {
      providerPolicy: "local",
      modelPolicy: "quality",
      modelId: videoModelId,
      modelAddons: settings?.modelAddons ?? [],
      refMods: settings?.refMods ?? [],
      refModMaxTokens: settings?.refModMaxTokens ?? 65536,
      aspectRatio,
      resolution: settings?.resolution ?? "quality-640",
      width: settings?.width ?? null,
      height: settings?.height ?? null,
      generateAudio:
        videoModelId === "local:minimax-h3-ref2va" ||
        openMediaModelProfile(videoModelId.replace(/^local:/u, ""))?.audio ===
          true,
      transparentBackground,
      loopMode,
      fps:
        settings?.fps ??
        profile?.video?.fps ??
        (videoModelId === "local:minimax-h3-ref2va" ? 24 : 16),
      numFrames:
        settings?.numFrames ??
        profile?.video?.minimum ??
        (videoModelId === "local:minimax-h3-ref2va" ? 124 : 33),
      numInferenceSteps:
        settings?.numInferenceSteps ??
        profile?.steps ??
        (videoModelId === "local:minimax-h3-ref2va" ? 8 : 30),
      guidanceScale:
        settings?.guidanceScale ??
        profile?.guidance ??
        (loopMode === "seamless" ? 5 : 9),
      seed: settings?.seed ?? null,
      negativePrompt: "",
      matteQuality: settings?.matteQuality ?? "production",
      encodingQuality: settings?.encodingQuality ?? "lossless",
      memoryProfile: settings?.memoryProfile ?? "auto",
      experimentalLowMemory: true,
    },
  );
  const output = createNode(
    "video-output",
    "output.video",
    "Save video",
    "output",
    {
      format: "webm",
      role: transparentBackground ? "transparent" : "opaque",
    },
  );
  const nodes: MediaFlowNode[] = [prompt];
  const edges: MediaFlowEdge[] = [
    createEdge("prompt-to-video", prompt.id, "prompt", generate.id, "prompt"),
  ];
  let firstFrameNode: MediaFlowNode | null = null;

  if (sourceAssetId) {
    const firstFrame = createNode(
      "first-frame",
      "source.image",
      "First frame",
      "source",
      {
        assetId: sourceAssetId,
        referenceRole: "base",
        influence: 1,
      },
    );
    firstFrameNode = firstFrame;
    nodes.push(firstFrame);
    edges.push(
      createEdge(
        "first-frame-to-video",
        firstFrame.id,
        "image",
        generate.id,
        "first-frame",
      ),
    );
  }

  const effectiveLastFrameAssetId = lastFrameAssetId ?? sourceAssetId;
  if (
    effectiveLastFrameAssetId &&
    firstFrameNode &&
    effectiveLastFrameAssetId === sourceAssetId
  ) {
    edges.push(
      createEdge(
        "shared-frame-to-video-end",
        firstFrameNode.id,
        "image",
        generate.id,
        "last-frame",
      ),
    );
  } else if (effectiveLastFrameAssetId) {
    const lastFrame = createNode(
      "last-frame",
      "source.image",
      "Last frame",
      "source",
      {
        assetId: effectiveLastFrameAssetId,
        referenceRole: "composition",
        influence: 1,
      },
    );
    nodes.push(lastFrame);
    edges.push(
      createEdge(
        "last-frame-to-video",
        lastFrame.id,
        "image",
        generate.id,
        "last-frame",
      ),
    );
  }

  nodes.push(generate, output);
  edges.push(
    createEdge("video-to-output", generate.id, "video", output.id, "video"),
  );

  return {
    schemaVersion: 1,
    id,
    name: sourceAssetId ? "Animate image" : "Create video",
    description:
      "Typed video recipe with explicit prompt, keyframe, provider, and publication boundaries.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes,
    edges,
  };
};

export const createGeneratedLoopVideoFlow = ({
  id,
  createdAt,
  prompt: promptText = [
    "Full-body game-style fantasy heroine in a relaxed neutral idle pose",
    "facing the camera with arms naturally at her sides",
    "detailed adventurer outfit, centered and fully visible",
    "even studio lighting on a perfectly uniform chroma-green background",
    "one forward-time idle cycle: gently inhale, complete one soft blink, then exhale back to the opening pose only at the final instant",
    "hair tips and loose fabric trace one continuous clockwise sway while ambient particles keep rising",
    "fixed camera, matching first and last pose, never reverse playback or boomerang",
    "no shadows or background movement",
  ].join(", "),
  imageModelId = null,
  imageModelAddons = [],
  settings,
}: CreateGeneratedLoopVideoFlowInput): MediaFlow => {
  const prompt = createNode(
    "character-and-motion-brief",
    "source.prompt",
    "Character and motion brief",
    "source",
    { prompt: promptText },
  );
  const generateImage = createNode(
    "generate-character-frame",
    "task.generate-image",
    "Generate first frame",
    "task",
    {
      providerPolicy: "local",
      modelPolicy: "quality",
      modelId: imageModelId,
      modelAddons: [...imageModelAddons],
      aspectRatio: "1:1",
      outputCount: 1,
      outputFormat: "png",
      transparentBackground: true,
      svgMode: "generate",
      svgAutoCrop: true,
      svgTargetSize: 1024,
      svgStyle: "illustration",
      svgTextPolicy: "avoid",
      svgCandidateCount: 1,
      svgCriticEnabled: false,
      svgImageModelId: null,
      memoryProfile: "auto",
    },
  );
  const cutout = createNode(
    "cutout-character-frame",
    "operation.subject-cutout",
    "Remove image background",
    "operation",
    {
      modelPriority: [...DEFAULT_SUBJECT_CUTOUT_MODEL_PRIORITY],
      outputMatte: true,
    },
  );
  const generateVideo = createNode(
    "generate-idle-loop",
    "task.generate-video",
    "Animate same first and last frame",
    "task",
    {
      providerPolicy: "local",
      modelPolicy: "quality",
      modelId: settings?.modelId ?? "local:wan2.2-ti2v-5b",
      modelAddons: settings?.modelAddons ?? [],
      refMods: settings?.refMods ?? [],
      refModMaxTokens: settings?.refModMaxTokens ?? 65536,
      aspectRatio: settings?.aspectRatio ?? "1:1",
      resolution: settings?.resolution ?? "quality-640",
      width: settings?.width ?? null,
      height: settings?.height ?? null,
      generateAudio:
        settings?.modelId === "local:minimax-h3-ref2va" ||
        openMediaModelProfile(settings?.modelId?.replace(/^local:/u, ""))
          ?.audio === true,
      transparentBackground: settings?.transparentBackground ?? true,
      loopMode: settings?.loopMode ?? "seamless",
      fps: settings?.fps ?? 16,
      numFrames: settings?.numFrames ?? 33,
      numInferenceSteps: settings?.numInferenceSteps ?? 30,
      guidanceScale: settings?.guidanceScale ?? 5,
      seed: settings?.seed ?? null,
      negativePrompt: "",
      matteQuality: settings?.matteQuality ?? "production",
      encodingQuality: settings?.encodingQuality ?? "lossless",
      memoryProfile: settings?.memoryProfile ?? "auto",
      experimentalLowMemory: true,
    },
  );
  const animatedBackground = createNode(
    "animated-background",
    "source.animated-background",
    "Animated gradient background",
    "source",
    {
      style: "gradient-wave",
      direction: "diagonal",
      colorStart: "#172554",
      colorEnd: "#7c3aed",
      cycles: 1,
    },
  );
  const compositeVideo = createNode(
    "composite-idle-loop",
    "operation.video-composite",
    "Composite animated version",
    "operation",
    { alphaMode: "straight" },
  );
  const transparentOutput = createNode(
    "transparent-video-output",
    "output.video",
    "Save transparent master",
    "output",
    { format: "webm", role: "transparent" },
  );
  const compositeOutput = createNode(
    "composited-video-output",
    "output.video",
    "Save animated-background version",
    "output",
    { format: "webm", role: "composited" },
  );
  const nodes = [
    prompt,
    generateImage,
    cutout,
    generateVideo,
    animatedBackground,
    compositeVideo,
    transparentOutput,
    compositeOutput,
  ];
  const edges = [
    createEdge(
      "brief-to-image",
      prompt.id,
      "prompt",
      generateImage.id,
      "prompt",
    ),
    createEdge(
      "brief-to-video",
      prompt.id,
      "prompt",
      generateVideo.id,
      "prompt",
    ),
    createEdge(
      "image-to-cutout",
      generateImage.id,
      "image",
      cutout.id,
      "image",
    ),
    createEdge(
      "cutout-to-first-frame",
      cutout.id,
      "image",
      generateVideo.id,
      "first-frame",
    ),
    createEdge(
      "same-cutout-to-last-frame",
      cutout.id,
      "image",
      generateVideo.id,
      "last-frame",
    ),
    createEdge(
      "video-to-transparent-output",
      generateVideo.id,
      "video",
      transparentOutput.id,
      "video",
    ),
    createEdge(
      "video-alpha-to-composite",
      generateVideo.id,
      "video",
      compositeVideo.id,
      "foreground-video",
    ),
    createEdge(
      "background-to-composite",
      animatedBackground.id,
      "video",
      compositeVideo.id,
      "background-video",
    ),
    createEdge(
      "composite-to-output",
      compositeVideo.id,
      "video",
      compositeOutput.id,
      "video",
    ),
  ];
  return {
    schemaVersion: 1,
    id,
    name: "Generated character idle loop",
    description:
      "Generates one character frame, removes its background, reuses that exact frame at both video endpoints, and publishes transparent plus animated-background WebM loops.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes,
    edges,
  };
};

export const createImageTransformFlow = ({
  id,
  createdAt,
  request,
}: {
  id: string;
  createdAt: string;
  request: MediaImageTransformRequest;
}): MediaFlow => {
  const source = createNode(
    "source-image",
    "source.image",
    "Source image",
    "source",
    {
      assetId: request.sourceAssetId,
      referenceRole: "base",
      influence: 1,
    },
  );
  const transform =
    request.operation.kind === "crop"
      ? createNode("crop", "operation.crop", "Crop image", "operation", {
          x: request.operation.x,
          y: request.operation.y,
          width: request.operation.width,
          height: request.operation.height,
        })
      : request.operation.kind === "resize"
        ? createNode(
            "resize",
            "operation.resize",
            "Resize image",
            "operation",
            {
              width: request.operation.width,
              height: request.operation.height,
              fit: request.operation.fit,
            },
          )
        : null;
  const convert = createNode(
    "format-convert",
    "operation.format-convert",
    "Convert image format",
    "operation",
    {
      outputFormat: request.outputFormat,
      quality: request.quality ?? 90,
      jpegBackground: request.jpegBackground ?? "#ffffff",
    },
  );
  const output = createNode(
    "asset-output",
    "output.asset",
    "Save derived asset",
    "output",
    { format: request.outputFormat, outputCount: 1 },
  );
  const nodes = [source, ...(transform ? [transform] : []), convert, output];
  const edges = transform
    ? [
        createEdge(
          "source-to-transform",
          source.id,
          "image",
          transform.id,
          "image",
        ),
        createEdge(
          "transform-to-convert",
          transform.id,
          "image",
          convert.id,
          "image",
        ),
        createEdge(
          "convert-to-output",
          convert.id,
          "image",
          output.id,
          "image",
        ),
      ]
    : [
        createEdge(
          "source-to-convert",
          source.id,
          "image",
          convert.id,
          "image",
        ),
        createEdge(
          "convert-to-output",
          convert.id,
          "image",
          output.id,
          "image",
        ),
      ];

  return {
    schemaVersion: 1,
    id,
    name: "Transform image",
    description:
      "Model-free local image transformation with explicit encoding and immutable lineage.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes,
    edges,
  };
};

export const createSubjectCutoutFlow = ({
  id,
  createdAt,
  sourceAssetId,
  outputMatte = true,
  modelPriority = DEFAULT_SUBJECT_CUTOUT_MODEL_PRIORITY,
}: {
  id: string;
  createdAt: string;
  sourceAssetId: string;
  outputMatte?: boolean;
  modelPriority?: readonly string[];
}): MediaFlow => {
  const source = createNode(
    "source-image",
    "source.image",
    "Source image",
    "source",
    {
      assetId: sourceAssetId,
      referenceRole: "base",
      influence: 1,
    },
  );
  const subjectCutout = createNode(
    "subject-cutout",
    "operation.subject-cutout",
    "Cut out subject",
    "operation",
    { modelPriority: [...modelPriority], outputMatte },
  );
  const autoTag = createNode(
    "auto-tag",
    "operation.auto-tag",
    "Tag technical output",
    "operation",
    { profile: "technical-metadata-v1" },
  );
  const output = createNode(
    "asset-output",
    "output.asset",
    "Save transparent cutout",
    "output",
    { format: "png", outputCount: 1 },
  );

  return {
    schemaVersion: 1,
    id,
    name: "Cut out image subject",
    description:
      "Local subject matting with an explicit priority/fallback policy and optional immutable alpha-matte asset.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes: [source, subjectCutout, autoTag, output],
    edges: [
      createEdge(
        "source-to-subject-cutout",
        source.id,
        "image",
        subjectCutout.id,
        "image",
      ),
      createEdge(
        "subject-cutout-to-auto-tag",
        subjectCutout.id,
        "image",
        autoTag.id,
        "image",
      ),
      createEdge("auto-tag-to-output", autoTag.id, "image", output.id, "image"),
    ],
  };
};

export const createAlphaMatteFlow = ({
  id,
  createdAt,
  sourceAssetId,
  invert = false,
}: {
  id: string;
  createdAt: string;
  sourceAssetId: string;
  invert?: boolean;
}): MediaFlow => {
  const source = createNode(
    "source-image",
    "source.image",
    "Source image",
    "source",
    { assetId: sourceAssetId, referenceRole: "base", influence: 1 },
  );
  const extract = createNode(
    "extract-alpha-matte",
    "operation.alpha-matte",
    "Extract alpha matte",
    "operation",
    { invert },
  );
  const autoTag = createNode(
    "auto-tag",
    "operation.auto-tag",
    "Tag technical output",
    "operation",
    { profile: "technical-metadata-v1" },
  );
  const output = createNode(
    "asset-output",
    "output.asset",
    "Save exact alpha matte",
    "output",
    { format: "png", outputCount: 1 },
  );

  return {
    schemaVersion: 1,
    id,
    name: "Extract image alpha matte",
    description:
      "Model-free extraction of the exact 8-bit image alpha channel as an immutable grayscale matte.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes: [source, extract, autoTag, output],
    edges: [
      createEdge(
        "source-to-alpha-matte",
        source.id,
        "image",
        extract.id,
        "image",
      ),
      createEdge(
        "alpha-matte-to-auto-tag",
        extract.id,
        "image",
        autoTag.id,
        "image",
      ),
      createEdge("auto-tag-to-output", autoTag.id, "image", output.id, "image"),
    ],
  };
};

export const createImageCompositeFlow = ({
  id,
  createdAt,
  foregroundAssetId,
  backgroundAssetId,
  fit = "contain",
  opacityPercent = 100,
}: {
  id: string;
  createdAt: string;
  foregroundAssetId: string;
  backgroundAssetId: string;
  fit?: "contain" | "cover" | "stretch";
  opacityPercent?: number;
}): MediaFlow => {
  const foreground = createNode(
    "foreground-image",
    "source.image",
    "Foreground image",
    "source",
    { assetId: foregroundAssetId, referenceRole: "base", influence: 1 },
  );
  const background = createNode(
    "background-image",
    "source.image",
    "Background image",
    "source",
    { assetId: backgroundAssetId, referenceRole: "style", influence: 1 },
  );
  const composite = createNode(
    "composite",
    "operation.composite",
    "Composite images",
    "operation",
    { fit, opacityPercent },
  );
  const autoTag = createNode(
    "auto-tag",
    "operation.auto-tag",
    "Tag technical output",
    "operation",
    { profile: "technical-metadata-v1" },
  );
  const output = createNode(
    "asset-output",
    "output.asset",
    "Save composite",
    "output",
    { format: "png", outputCount: 1 },
  );

  return {
    schemaVersion: 1,
    id,
    name: "Composite image over background",
    description:
      "Local alpha-aware foreground-over-background composition with explicit fit, opacity, and source lineage.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes: [foreground, background, composite, autoTag, output],
    edges: [
      createEdge(
        "foreground-to-composite",
        foreground.id,
        "image",
        composite.id,
        "foreground",
      ),
      createEdge(
        "background-to-composite",
        background.id,
        "image",
        composite.id,
        "background",
      ),
      createEdge(
        "composite-to-auto-tag",
        composite.id,
        "image",
        autoTag.id,
        "image",
      ),
      createEdge("auto-tag-to-output", autoTag.id, "image", output.id, "image"),
    ],
  };
};

export const createImageContactSheetFlow = ({
  id,
  createdAt,
  sourceAssetIds,
  columns = Math.min(
    4,
    Math.max(2, Math.ceil(Math.sqrt(sourceAssetIds.length))),
  ),
  cellWidth = 512,
  cellHeight = 512,
  gap = 16,
  background = "#0f172a",
  labelMode = "index",
}: {
  id: string;
  createdAt: string;
  sourceAssetIds: readonly string[];
  columns?: number;
  cellWidth?: number;
  cellHeight?: number;
  gap?: number;
  background?: string;
  labelMode?: "index" | "none";
}): MediaFlow => {
  if (
    sourceAssetIds.length < 2 ||
    sourceAssetIds.length > 8 ||
    sourceAssetIds.some((assetId) => assetId.trim().length === 0) ||
    new Set(sourceAssetIds).size !== sourceAssetIds.length
  ) {
    throw new Error(
      "Contact sheet flows require between two and eight unique image assets.",
    );
  }
  const sources = sourceAssetIds.map((assetId, index) =>
    createNode(
      `contact-image-${index + 1}`,
      "source.image",
      `Image ${index + 1}`,
      "source",
      { assetId, referenceRole: "base", influence: 1 },
    ),
  );
  const contactSheet = createNode(
    "contact-sheet",
    "operation.contact-sheet",
    "Compose comparison sheet",
    "operation",
    { columns, cellWidth, cellHeight, gap, background, labelMode },
  );
  const autoTag = createNode(
    "auto-tag",
    "operation.auto-tag",
    "Tag technical output",
    "operation",
    { profile: "technical-metadata-v1" },
  );
  const output = createNode(
    "asset-output",
    "output.asset",
    "Save contact sheet",
    "output",
    { format: "png", outputCount: 1 },
  );

  return {
    schemaVersion: 1,
    id,
    name: "Comparison contact sheet",
    description:
      "Local bounded comparison sheet with stable source ordering, optional index labels, and editable layout settings.",
    createdAt,
    updatedAt: createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes: [...sources, contactSheet, autoTag, output],
    edges: [
      ...sources.map((source, index) =>
        createEdge(
          `contact-image-${index + 1}-to-sheet`,
          source.id,
          "image",
          contactSheet.id,
          "image",
        ),
      ),
      createEdge(
        "contact-sheet-to-auto-tag",
        contactSheet.id,
        "image",
        autoTag.id,
        "image",
      ),
      createEdge("auto-tag-to-output", autoTag.id, "image", output.id, "image"),
    ],
  };
};

export const createMediaFlowLayout = (flow: MediaFlow): MediaFlowLayout => {
  const parentsByNode = new Map(
    flow.nodes.map((node) => [node.id, [] as string[]]),
  );
  for (const edge of flow.edges) {
    if (parentsByNode.has(edge.fromNodeId))
      parentsByNode.get(edge.toNodeId)?.push(edge.fromNodeId);
  }
  const columnsByNode = new Map<string, number>();
  for (const node of orderMediaFlowNodes(flow)) {
    const parentColumns = (parentsByNode.get(node.id) ?? []).map(
      (parentId) => (columnsByNode.get(parentId) ?? -1) + 1,
    );
    columnsByNode.set(node.id, Math.max(0, ...parentColumns));
  }
  const rowsByColumn = new Map<number, number>();

  return {
    schemaVersion: 1,
    flowId: flow.id,
    groups: [],
    comments: [],
    nodes: flow.nodes.map((node) => {
      const column = columnsByNode.get(node.id) ?? 0;
      const row = rowsByColumn.get(column) ?? 0;
      rowsByColumn.set(column, row + 1);

      return {
        nodeId: node.id,
        x: 52 + column * 360,
        y: 80 + row * 420,
      };
    }),
  };
};

export const reconcileMediaFlowLayout = (
  flow: MediaFlow,
  storedLayout: MediaFlowLayout | null,
): MediaFlowLayout => {
  const generatedLayout = createMediaFlowLayout(flow);
  if (!storedLayout || storedLayout.flowId !== flow.id) {
    return generatedLayout;
  }

  const storedPositions = new Map(
    storedLayout.nodes.map((entry) => [entry.nodeId, entry]),
  );

  return {
    ...generatedLayout,
    comments: storedLayout.comments,
    groups: storedLayout.groups.flatMap((group) => {
      const nodeIds = group.nodeIds.filter((nodeId) =>
        flow.nodes.some((node) => node.id === nodeId),
      );
      return nodeIds.length >= 2 ? [{ ...group, nodeIds }] : [];
    }),
    nodes: generatedLayout.nodes.map((entry) => {
      const stored = storedPositions.get(entry.nodeId);
      return stored
        ? { nodeId: entry.nodeId, x: stored.x, y: stored.y }
        : entry;
    }),
  };
};

export interface AddMediaFlowLayoutGroupResult {
  layout: MediaFlowLayout;
  groupId: string;
}

const createLayoutGroupId = (
  groups: readonly MediaFlowLayoutGroup[],
): string => {
  const existingIds = new Set(groups.map((group) => group.id));
  let index = 1;
  while (existingIds.has(`group-${index}`)) index += 1;
  return `group-${index}`;
};

export const addMediaFlowLayoutGroup = ({
  layout,
  nodeIds,
  label,
}: {
  layout: MediaFlowLayout;
  nodeIds: readonly string[];
  label?: string;
}): AddMediaFlowLayoutGroupResult => {
  const knownNodeIds = new Set(layout.nodes.map((node) => node.nodeId));
  const normalizedNodeIds = [...new Set(nodeIds)].filter((nodeId) =>
    knownNodeIds.has(nodeId),
  );
  if (normalizedNodeIds.length < 2) {
    throw new Error("Select at least two flow nodes to create a visual group.");
  }
  const groupedNodeIds = new Set(
    layout.groups.flatMap((group) => group.nodeIds),
  );
  const alreadyGrouped = normalizedNodeIds.find((nodeId) =>
    groupedNodeIds.has(nodeId),
  );
  if (alreadyGrouped) {
    throw new Error(
      `Media node ${alreadyGrouped} already belongs to a visual group.`,
    );
  }
  const groupId = createLayoutGroupId(layout.groups);
  return {
    groupId,
    layout: {
      ...layout,
      groups: [
        ...layout.groups,
        {
          id: groupId,
          label: (label?.trim() || `Group ${layout.groups.length + 1}`).slice(
            0,
            80,
          ),
          color: "cyan",
          collapsed: false,
          nodeIds: normalizedNodeIds,
        },
      ],
    },
  };
};

export const updateMediaFlowLayoutGroup = ({
  layout,
  groupId,
  label,
  color,
  collapsed,
}: {
  layout: MediaFlowLayout;
  groupId: string;
  label?: string;
  color?: MediaFlowGroupColor;
  collapsed?: boolean;
}): MediaFlowLayout => {
  const group = layout.groups.find((entry) => entry.id === groupId);
  if (!group) throw new Error(`Media flow group ${groupId} was not found.`);
  const nextLabel =
    label === undefined ? group.label : label.trim().slice(0, 80);
  if (!nextLabel) throw new Error("Visual group labels cannot be empty.");
  return {
    ...layout,
    groups: layout.groups.map((entry) =>
      entry.id === groupId
        ? {
            ...entry,
            label: nextLabel,
            color: color ?? entry.color,
            collapsed: collapsed ?? entry.collapsed,
          }
        : entry,
    ),
  };
};

export const removeMediaFlowLayoutGroup = (
  layout: MediaFlowLayout,
  groupId: string,
): MediaFlowLayout => ({
  ...layout,
  groups: layout.groups.filter((group) => group.id !== groupId),
});

export interface AddMediaFlowLayoutCommentResult {
  layout: MediaFlowLayout;
  commentId: string;
}

const clampCommentDimension = (value: number, minimum: number): number =>
  Math.max(minimum, Math.min(600, Math.round(value)));

const createLayoutCommentId = (
  comments: readonly MediaFlowLayoutComment[],
): string => {
  const existingIds = new Set(comments.map((comment) => comment.id));
  let index = 1;
  while (existingIds.has(`comment-${index}`)) index += 1;
  return `comment-${index}`;
};

export const addMediaFlowLayoutComment = ({
  layout,
  body = "Workflow note",
  x,
  y,
}: {
  layout: MediaFlowLayout;
  body?: string;
  x?: number;
  y?: number;
}): AddMediaFlowLayoutCommentResult => {
  if (layout.comments.length >= 64) {
    throw new Error("Media flow layouts support at most 64 comments.");
  }
  const normalizedBody = body.trim().slice(0, 1_000);
  if (!normalizedBody) throw new Error("Canvas comments cannot be empty.");
  const automaticX =
    layout.nodes.length > 0
      ? Math.min(...layout.nodes.map((node) => node.x))
      : 80;
  const automaticY =
    layout.nodes.length > 0
      ? Math.max(...layout.nodes.map((node) => node.y)) +
        220 +
        layout.comments.length * 36
      : 80;
  const nextX = x ?? automaticX;
  const nextY = y ?? automaticY;
  if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
    throw new Error("Canvas comments require finite positions.");
  }
  const commentId = createLayoutCommentId(layout.comments);
  return {
    commentId,
    layout: {
      ...layout,
      comments: [
        ...layout.comments,
        {
          id: commentId,
          body: normalizedBody,
          color: "amber",
          x: Math.max(-1_000_000, Math.min(1_000_000, nextX)),
          y: Math.max(-1_000_000, Math.min(1_000_000, nextY)),
          width: 240,
          height: 120,
        },
      ],
    },
  };
};

export const updateMediaFlowLayoutComment = ({
  layout,
  commentId,
  body,
  color,
  x,
  y,
  width,
  height,
}: {
  layout: MediaFlowLayout;
  commentId: string;
  body?: string;
  color?: MediaFlowGroupColor;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}): MediaFlowLayout => {
  const comment = layout.comments.find((entry) => entry.id === commentId);
  if (!comment)
    throw new Error(`Media flow comment ${commentId} was not found.`);
  const nextBody =
    body === undefined ? comment.body : body.trim().slice(0, 1_000);
  if (!nextBody) throw new Error("Canvas comments cannot be empty.");
  const nextX = x ?? comment.x;
  const nextY = y ?? comment.y;
  if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
    throw new Error("Canvas comments require finite positions.");
  }
  return {
    ...layout,
    comments: layout.comments.map((entry) =>
      entry.id === commentId
        ? {
            ...entry,
            body: nextBody,
            color: color ?? entry.color,
            x: Math.max(-1_000_000, Math.min(1_000_000, nextX)),
            y: Math.max(-1_000_000, Math.min(1_000_000, nextY)),
            width: clampCommentDimension(width ?? entry.width, 180),
            height: clampCommentDimension(height ?? entry.height, 80),
          }
        : entry,
    ),
  };
};

export const removeMediaFlowLayoutComment = (
  layout: MediaFlowLayout,
  commentId: string,
): MediaFlowLayout => ({
  ...layout,
  comments: layout.comments.filter((comment) => comment.id !== commentId),
});

const matchesProviderPolicy = (
  model: MediaModelDescriptor,
  policy: MediaProviderPolicy,
): boolean => {
  return policy === "auto" || model.target === policy;
};

const scoreModel = (
  model: MediaModelDescriptor,
  settings: ImageRecipeSettings,
): number => {
  const policyScore =
    settings.modelPolicy === "quality"
      ? model.qualityScore
      : settings.modelPolicy === "fast"
        ? model.speedScore
        : (model.qualityScore + model.speedScore) / 2;
  const recommendedBonus = model.recommended ? 20 : 0;

  return recommendedBonus + policyScore;
};

const selectImageModel = (
  settings: ImageRecipeSettings,
  models: readonly MediaModelDescriptor[],
  requiredCapabilities: readonly MediaCapability[] = ["text-to-image"],
): MediaModelDescriptor | null => {
  if (settings.imageLayout && !settings.modelId) return null;
  const candidates = models
    .filter((model) => isMediaModelReady(model))
    .filter((model) =>
      requiredCapabilities.every((capability) =>
        model.capabilities.includes(capability),
      ),
    )
    .filter((model) => matchesProviderPolicy(model, settings.providerPolicy));

  if (settings.modelId) {
    return candidates.find((model) => model.id === settings.modelId) ?? null;
  }

  candidates.sort(
    (left, right) => scoreModel(right, settings) - scoreModel(left, settings),
  );

  return candidates[0] ?? null;
};

interface MediaImageTaskSettings {
  settings: ImageRecipeSettings;
  taskType: "generate" | "edit";
  requiredCapabilities: readonly MediaCapability[];
  taskNode: MediaFlowNode;
  sourceAssets: readonly {
    nodeId: string;
    assetId: string;
    role: string;
    influence: number;
  }[];
}

const listUpstreamImageSources = (
  flow: MediaFlow,
  taskNodeId: string,
): readonly MediaFlowNode[] => {
  const incomingByTarget = new Map<string, string[]>();
  for (const edge of flow.edges) {
    if (edge.toNodeId === taskNodeId && edge.toPortId !== "image") continue;
    incomingByTarget.set(edge.toNodeId, [
      ...(incomingByTarget.get(edge.toNodeId) ?? []),
      edge.fromNodeId,
    ]);
  }
  const pending = [...(incomingByTarget.get(taskNodeId) ?? [])];
  const upstreamNodeIds = new Set<string>();
  while (pending.length > 0 && upstreamNodeIds.size <= 64) {
    const nodeId = pending.pop();
    if (!nodeId || upstreamNodeIds.has(nodeId)) continue;
    upstreamNodeIds.add(nodeId);
    pending.push(...(incomingByTarget.get(nodeId) ?? []));
  }
  return flow.nodes.filter(
    (node) => node.type === "source.image" && upstreamNodeIds.has(node.id),
  );
};

const readTaskSeed = (
  flow: MediaFlow,
  taskNode: MediaFlowNode,
): number | null | undefined => {
  const seedEdges = flow.edges.filter(
    (edge) => edge.toNodeId === taskNode.id && edge.toPortId === "seed",
  );
  if (seedEdges.length === 0) return null;
  if (seedEdges.length !== 1) return undefined;

  const seedEdge = seedEdges[0]!;
  const sourceNode = flow.nodes.find((node) => node.id === seedEdge.fromNodeId);
  const seed = sourceNode?.config.seed;
  if (sourceNode?.type !== "source.seed" || seedEdge.fromPortId !== "seed") {
    return undefined;
  }
  if (seed == null) return null;
  if (typeof seed !== "number" || !Number.isSafeInteger(seed) || seed < 0) {
    return undefined;
  }
  return seed;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readModelAddonSelections = (
  value: unknown,
): MediaModelAddonSelection[] | null => {
  if (!Array.isArray(value) || value.length > 24) return null;
  const selections: MediaModelAddonSelection[] = [];
  const seenAddonIds = new Set<string>();
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.addonId !== "string" ||
      entry.addonId.trim() !== entry.addonId ||
      entry.addonId.length === 0 ||
      entry.addonId.length > 160 ||
      typeof entry.enabled !== "boolean" ||
      seenAddonIds.has(entry.addonId)
    ) {
      return null;
    }
    seenAddonIds.add(entry.addonId);
    if (entry.kind === "lora") {
      const denoisingSchedule =
        entry.denoisingSchedule === undefined ||
        entry.denoisingSchedule === null
          ? null
          : isRecord(entry.denoisingSchedule) &&
              Object.keys(entry.denoisingSchedule).every((key) =>
                ["start", "end"].includes(key),
              ) &&
              typeof entry.denoisingSchedule.start === "number" &&
              Number.isFinite(entry.denoisingSchedule.start) &&
              typeof entry.denoisingSchedule.end === "number" &&
              Number.isFinite(entry.denoisingSchedule.end) &&
              entry.denoisingSchedule.start >= 0 &&
              entry.denoisingSchedule.start < entry.denoisingSchedule.end &&
              entry.denoisingSchedule.end <= 1
            ? {
                start: entry.denoisingSchedule.start,
                end: entry.denoisingSchedule.end,
              }
            : undefined;
      if (
        typeof entry.modelStrength !== "number" ||
        !Number.isFinite(entry.modelStrength) ||
        entry.modelStrength < -100 ||
        entry.modelStrength > 100 ||
        !(
          entry.textEncoderStrength === null ||
          (typeof entry.textEncoderStrength === "number" &&
            Number.isFinite(entry.textEncoderStrength) &&
            entry.textEncoderStrength >= -100 &&
            entry.textEncoderStrength <= 100)
        ) ||
        denoisingSchedule === undefined
      ) {
        return null;
      }
      selections.push({
        kind: "lora",
        addonId: entry.addonId,
        enabled: entry.enabled,
        modelStrength: entry.modelStrength,
        textEncoderStrength: entry.textEncoderStrength,
        denoisingSchedule,
      });
      continue;
    }
    if (
      entry.kind !== "textual-inversion" ||
      typeof entry.token !== "string" ||
      entry.token.trim() !== entry.token ||
      entry.token.length === 0 ||
      [...entry.token].length > 128 ||
      !["positive", "negative", "both"].includes(String(entry.placement)) ||
      [...entry.token].some(
        (character) =>
          !["\n", "\r", "\t"].includes(character) && /\p{Cc}/u.test(character),
      )
    ) {
      return null;
    }
    selections.push({
      kind: "textual-inversion",
      addonId: entry.addonId,
      enabled: entry.enabled,
      token: entry.token,
      placement: entry.placement as "positive" | "negative" | "both",
    });
  }
  return selections;
};

const readImageTaskNodeSettings = (
  flow: MediaFlow,
  taskNode: MediaFlowNode,
): ImageRecipeSettings | null => {
  const resolvedPrompt = resolveMediaNodePrompt(flow, taskNode.id);
  const providerPolicy = taskNode.config.providerPolicy;
  const modelPolicy = taskNode.config.modelPolicy;
  const aspectRatio = taskNode.config.aspectRatio;
  const outputCount = taskNode.config.outputCount;
  const outputFormat = taskNode.config.outputFormat;
  const svgMode = taskNode.config.svgMode;
  const isSvgVectorization = outputFormat === "svg" && svgMode === "vectorize";
  const prompt = resolvedPrompt.prompt;
  const modelId = taskNode.config.modelId;
  const modelAddons =
    taskNode.config.modelAddons === undefined
      ? []
      : readModelAddonSelections(taskNode.config.modelAddons);
  const seed = readTaskSeed(flow, taskNode);

  if (
    (typeof prompt !== "string" && !isSvgVectorization) ||
    !["auto", "local", "remote"].includes(String(providerPolicy)) ||
    !["balanced", "fast", "quality"].includes(String(modelPolicy)) ||
    !["1:1", "4:5", "16:9", "9:16"].includes(String(aspectRatio)) ||
    typeof outputCount !== "number" ||
    !["png", "jpeg", "webp", "svg"].includes(String(outputFormat)) ||
    modelAddons === null ||
    seed === undefined
  ) {
    return null;
  }

  return {
    prompt: typeof prompt === "string" ? prompt : "",
    ...readMediaImageLayoutSettings(flow, taskNode),
    providerPolicy: providerPolicy as ImageRecipeSettings["providerPolicy"],
    modelPolicy: modelPolicy as ImageRecipeSettings["modelPolicy"],
    modelId: typeof modelId === "string" ? modelId : null,
    modelAddons,
    sampling: readMediaImageSampling(taskNode.config),
    aspectRatio: aspectRatio as ImageRecipeSettings["aspectRatio"],
    outputCount,
    outputFormat: outputFormat as ImageRecipeSettings["outputFormat"],
    transparentBackground:
      outputFormat === "svg"
        ? taskNode.config.transparentBackground === true
        : flow.nodes.some((node) => node.type === "operation.subject-cutout"),
    qualityGateEnabled: flow.nodes.some(
      (node) => node.type === "control.quality-gate",
    ),
    referenceImages: [],
    baseImageAssetId: null,
    poseImageAssetId: null,
    poseStrength:
      typeof taskNode.config.poseStrength === "number"
        ? taskNode.config.poseStrength
        : 1,
    poseStart:
      typeof taskNode.config.poseStart === "number"
        ? taskNode.config.poseStart
        : 0,
    poseEnd:
      typeof taskNode.config.poseEnd === "number" ? taskNode.config.poseEnd : 1,
    editMask: normalizeMediaImageMask(taskNode.config.editMask),
    editStrength:
      typeof taskNode.config.editStrength === "number"
        ? taskNode.config.editStrength
        : 0.65,
    maskStrength:
      typeof taskNode.config.maskStrength === "number"
        ? taskNode.config.maskStrength
        : 1,
    seed,
    requireChromaBackground: taskNode.config.requireChromaBackground === true,
    memoryProfile: [
      "auto",
      "memory-saver",
      "balanced",
      "maximum-speed",
    ].includes(String(taskNode.config.memoryProfile))
      ? (taskNode.config.memoryProfile as NonNullable<
          ImageRecipeSettings["memoryProfile"]
        >)
      : "auto",
    svgMode: ["generate", "vectorize"].includes(String(taskNode.config.svgMode))
      ? (taskNode.config.svgMode as NonNullable<ImageRecipeSettings["svgMode"]>)
      : "generate",
    svgAutoCrop: taskNode.config.svgAutoCrop !== false,
    svgTargetSize:
      typeof taskNode.config.svgTargetSize === "number"
        ? taskNode.config.svgTargetSize
        : 1024,
    svgStyle: ["illustration", "icon", "logo", "diagram", "technical"].includes(
      String(taskNode.config.svgStyle),
    )
      ? (taskNode.config.svgStyle as NonNullable<
          ImageRecipeSettings["svgStyle"]
        >)
      : "illustration",
    svgTextPolicy: ["avoid", "editable", "outlines"].includes(
      String(taskNode.config.svgTextPolicy),
    )
      ? (taskNode.config.svgTextPolicy as NonNullable<
          ImageRecipeSettings["svgTextPolicy"]
        >)
      : "avoid",
    svgCandidateCount:
      typeof taskNode.config.svgCandidateCount === "number"
        ? taskNode.config.svgCandidateCount
        : outputCount,
    svgCriticEnabled: taskNode.config.svgCriticEnabled === true,
    svgImageModelId:
      typeof taskNode.config.svgImageModelId === "string"
        ? taskNode.config.svgImageModelId
        : null,
  };
};

const readMediaImageTaskSettings = (
  flow: MediaFlow,
): MediaImageTaskSettings | null => {
  const taskNodes = flow.nodes.filter(
    (node) =>
      node.type === "task.generate-image" || node.type === "task.edit-image",
  );
  const taskNode = taskNodes.length === 1 ? taskNodes[0] : undefined;
  if (!taskNode) return null;
  const settings = readImageTaskNodeSettings(flow, taskNode);
  if (!settings) return null;
  const taskType = taskNode.type === "task.edit-image" ? "edit" : "generate";
  const sourceAssets = listUpstreamImageSources(flow, taskNode.id).map(
    (node) => ({
      nodeId: node.id,
      assetId:
        typeof node.config.assetId === "string" ? node.config.assetId : "",
      role:
        typeof node.config.referenceRole === "string"
          ? node.config.referenceRole
          : "base",
      influence:
        typeof node.config.influence === "number" ? node.config.influence : 1,
    }),
  );
  const poseConditioned = sourceAssets.some((source) => source.role === "pose");
  const imageSourceCount = sourceAssets.filter(
    (source) => source.role !== "pose",
  ).length;
  const requiredCapabilities: MediaCapability[] = [];
  if (settings.outputFormat === "svg") {
    requiredCapabilities.push(
      settings.svgMode === "vectorize"
        ? "image-to-svg"
        : sourceAssets.length > 0
          ? "guided-svg-generation"
          : "text-to-svg",
    );
  } else if (settings.imageLayout && ["reference", "masked"].includes(settings.layoutMethod ?? "")) {
    requiredCapabilities.push("image-to-image");
  } else if (sourceAssets.length === 0) {
    requiredCapabilities.push("text-to-image");
  } else {
    if (poseConditioned) requiredCapabilities.push("pose-control");
    if (hasMediaImageMaskContent(settings.editMask)) {
      requiredCapabilities.push("masked-image-edit");
    }
    if (imageSourceCount > 1) {
      requiredCapabilities.push("multi-reference-edit");
    } else if (
      imageSourceCount === 1 &&
      !hasMediaImageMaskContent(settings.editMask)
    ) {
      requiredCapabilities.push("image-to-image");
    }
  }
  return {
    settings,
    taskType,
    requiredCapabilities,
    taskNode,
    sourceAssets,
  };
};

export const readImageRecipeSettings = (
  flow: MediaFlow,
): ImageRecipeSettings | null => {
  const taskNode = flow.nodes.find(
    (node) =>
      node.type === "task.generate-image" || node.type === "task.edit-image",
  );
  if (!taskNode) return null;
  const settings = readImageTaskNodeSettings(flow, taskNode);
  if (!settings) return settings;

  const references = listUpstreamImageSources(flow, taskNode.id)
    .flatMap((node) => {
      const assetId = node.config.assetId;
      const role = node.config.referenceRole;
      if (
        typeof assetId !== "string" ||
        ![
          "base",
          "subject",
          "style",
          "composition",
          "palette",
          "detail",
          "pose",
        ].includes(String(role))
      ) {
        return [];
      }
      return [
        {
          assetId,
          role: role as MediaImageReferenceRole,
          influence:
            typeof node.config.influence === "number"
              ? node.config.influence
              : 1,
        },
      ];
    })
    .sort((left, right) =>
      left.role === "base" ? -1 : right.role === "base" ? 1 : 0,
    );
  const baseReferences = references.filter(
    (reference) => reference.role === "base",
  );
  const poseReferences = references.filter(
    (reference) => reference.role === "pose",
  );
  if (
    baseReferences.length > 1 ||
    poseReferences.length > 1 ||
    new Set(references.map((reference) => reference.assetId)).size !==
      references.length
  ) {
    return null;
  }
  const base = references.find((reference) => reference.role === "base");
  const pose = references.find((reference) => reference.role === "pose");
  return {
    ...settings,
    referenceImages: references.filter(
      (reference) => reference.role !== "base" && reference.role !== "pose",
    ),
    baseImageAssetId: base?.assetId ?? null,
    poseImageAssetId: pose?.assetId ?? null,
  };
};

export interface MediaFlowCardinalityStage {
  nodeId: string;
  nodeType: MediaFlowNode["type"];
  inputBound: number | null;
  outputBound: number | null;
}

export interface MediaFlowCardinalityAnalysis {
  generatedCandidates: number;
  maxPublishedOutputs: number;
  requiresHumanReview: boolean;
  stages: readonly MediaFlowCardinalityStage[];
}

const readBoundedCardinality = (value: unknown): number | null =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= 8
    ? value
    : null;

export const analyzeMediaFlowCardinality = (
  flow: MediaFlow,
): MediaFlowCardinalityAnalysis => {
  const effectiveFlow = resolveMediaFlowVariables(flow).flow;
  const outputBounds = new Map<string, number | null>();
  const stages: MediaFlowCardinalityStage[] = [];
  let generatedCandidates = 0;
  let requiresHumanReview = false;

  for (const node of orderMediaFlowNodes(effectiveFlow)) {
    const incomingImageBounds = effectiveFlow.edges
      .filter(
        (edge) =>
          edge.toNodeId === node.id &&
          ["image", "video"].includes(edge.toPortId),
      )
      .map((edge) => outputBounds.get(edge.fromNodeId) ?? null)
      .filter((bound): bound is number => bound !== null);
    const inputBound =
      incomingImageBounds.length > 0 ? Math.max(...incomingImageBounds) : null;
    let outputBound = inputBound;

    if (node.type === "source.image") {
      outputBound = 1;
    } else if (node.type === "operation.contact-sheet") {
      outputBound = inputBound === null ? null : 1;
    } else if (
      node.type === "task.generate-image" ||
      node.type === "task.edit-image"
    ) {
      outputBound = readBoundedCardinality(node.config.outputCount);
      generatedCandidates = Math.max(generatedCandidates, outputBound ?? 0);
    } else if (node.type === "task.generate-video") {
      outputBound = 1;
      generatedCandidates = Math.max(generatedCandidates, 1);
    } else if (node.type === "control.human-review") {
      requiresHumanReview = true;
      const selectionBound = readBoundedCardinality(node.config.maxSelections);
      outputBound =
        inputBound === null || selectionBound === null
          ? null
          : Math.min(inputBound, selectionBound);
    }

    outputBounds.set(node.id, outputBound);
    stages.push({
      nodeId: node.id,
      nodeType: node.type,
      inputBound,
      outputBound,
    });
  }

  const publishedBounds = effectiveFlow.nodes
    .filter(
      (node) => node.type === "output.asset" || node.type === "output.video",
    )
    .map((node) => outputBounds.get(node.id) ?? null)
    .filter((bound): bound is number => bound !== null);

  return {
    generatedCandidates,
    maxPublishedOutputs:
      publishedBounds.length > 0
        ? publishedBounds.reduce((total, bound) => total + bound, 0)
        : generatedCandidates,
    requiresHumanReview,
    stages,
  };
};

export const compileMediaImageOutputBranches = (
  flow: MediaFlow,
): MediaImageOutputBranch[] => {
  const effectiveFlow = resolveMediaFlowVariables(flow).flow;
  const tasks = effectiveFlow.nodes.filter(
    (node) =>
      node.type === "task.generate-image" || node.type === "task.edit-image",
  );
  if (tasks.length !== 1) {
    throw new Error("Image output branches require exactly one image task.");
  }
  const task = tasks[0]!;
  const taskOutputCount = task.config.outputCount;
  if (
    typeof taskOutputCount !== "number" ||
    !Number.isInteger(taskOutputCount) ||
    taskOutputCount < 1 ||
    taskOutputCount > 8
  ) {
    throw new Error("The image task has an invalid output count.");
  }
  const outputs = effectiveFlow.nodes.filter(
    (node) => node.type === "output.asset",
  );
  if (outputs.length === 0 || outputs.length > 8) {
    throw new Error(
      "Image generation requires between one and eight output branches.",
    );
  }
  const nodesById = new Map(effectiveFlow.nodes.map((node) => [node.id, node]));
  return outputs.map((output) => {
    if (output.config.outputCount !== taskOutputCount) {
      throw new Error(
        `${output.label} must publish the image task output count.`,
      );
    }
    const branchNodes: MediaFlowNode[] = [];
    const visited = new Set<string>([output.id]);
    let current = output;
    while (current.id !== task.id) {
      const incoming = effectiveFlow.edges.filter(
        (edge) => edge.toNodeId === current.id && edge.toPortId === "image",
      );
      if (incoming.length !== 1) {
        throw new Error(`${current.label} requires exactly one image input.`);
      }
      const source = nodesById.get(incoming[0]!.fromNodeId);
      if (!source || visited.has(source.id)) {
        throw new Error(
          `${output.label} contains an invalid or cyclic image branch.`,
        );
      }
      visited.add(source.id);
      if (source.id !== task.id) branchNodes.push(source);
      current = source;
    }
    branchNodes.reverse();
    const outputFormat = output.config.format;
    let quality = 95;
    let jpegBackground = "#ffffff";
    if (
      outputFormat !== "png" &&
      outputFormat !== "jpeg" &&
      outputFormat !== "webp"
    ) {
      throw new Error(`${output.label} has an unsupported raster format.`);
    }
    let format: MediaImageOutputBranch["format"] = outputFormat;
    const operations: MediaImagePostProcessingOperation[] = [];
    for (const node of branchNodes) {
      switch (node.type) {
        case "operation.crop":
          operations.push({
            kind: "crop",
            nodeId: node.id,
            x: Number(node.config.x),
            y: Number(node.config.y),
            width: Number(node.config.width),
            height: Number(node.config.height),
          });
          break;
        case "operation.resize":
          operations.push({
            kind: "resize",
            nodeId: node.id,
            width: Number(node.config.width),
            height: Number(node.config.height),
            fit: node.config.fit as "contain" | "cover" | "stretch",
          });
          break;
        case "operation.text-overlay":
          operations.push({
            kind: "text-overlay",
            nodeId: node.id,
            text: String(node.config.text),
            position: node.config.position as
              | "top-left"
              | "top-right"
              | "bottom-left"
              | "bottom-right"
              | "center",
            margin: Number(node.config.margin),
            fontSize: Number(node.config.fontSize),
            color: String(node.config.color),
            backgroundColor: String(node.config.backgroundColor),
            backgroundOpacity: Number(node.config.backgroundOpacity),
          });
          break;
        case "operation.color-adjust":
          operations.push({
            kind: "color-adjust",
            nodeId: node.id,
            brightness: Number(node.config.brightness),
            contrast: Number(node.config.contrast),
            saturation: Number(node.config.saturation),
          });
          break;
        case "operation.sharpen":
          operations.push({
            kind: "sharpen",
            nodeId: node.id,
            sigma: Number(node.config.sigma),
            threshold: Number(node.config.threshold),
          });
          break;
        case "operation.metadata-strip":
          operations.push({
            kind: "metadata-strip",
            nodeId: node.id,
            preserveColorProfile: node.config.preserveColorProfile === true,
          });
          break;
        case "operation.format-convert": {
          const configuredFormat = node.config.outputFormat;
          if (
            configuredFormat !== "png" &&
            configuredFormat !== "jpeg" &&
            configuredFormat !== "webp"
          ) {
            throw new Error(`${node.label} has an unsupported raster format.`);
          }
          format = configuredFormat;
          quality = Number(node.config.quality);
          jpegBackground = String(node.config.jpegBackground ?? "#ffffff");
          break;
        }
        default:
          throw new Error(
            `${node.label} cannot run inside a diffusion output branch.`,
          );
      }
    }
    if (output.config.format !== format) {
      throw new Error(
        `${output.label} must match its branch format conversion.`,
      );
    }
    if (task.config.layoutMethod === "masked" && (task.config.outputFormat !== "png" || format !== "png" || operations.some(operation => operation.kind !== "metadata-strip"))) {
      throw new Error("Masked layouts require PNG output without pixel-changing operations. Export or transform the saved image separately.");
    }
    return {
      id: output.id,
      outputNodeId: output.id,
      format,
      quality,
      jpegBackground,
      operations,
    };
  });
};

const createModelDiagnostics = (
  model: MediaModelDescriptor | null,
  settings: ImageRecipeSettings,
  compiledAt: string,
  nodeId: string,
  requiredCapabilities: readonly MediaCapability[],
): MediaCompilerDiagnostic[] => {
  if (!model) {
    return [
      {
        code: settings.modelId ? "MODEL_NOT_READY" : "MODEL_NOT_FOUND",
        severity: "error",
        message: settings.modelId
          ? "The selected model is unavailable for this task."
          : "No ready compatible model is available for this task.",
        nodeId,
        action: settings.modelId
          ? "Choose an available compatible model."
          : "Import a compatible local model or configure a provider.",
      },
    ];
  }

  if (model.lifecycle === "removed") {
    return [
      {
        code: "MODEL_REMOVED",
        severity: "error",
        message: `${model.displayName} is no longer runnable.`,
        nodeId,
        action: "Select a supported replacement explicitly.",
      },
    ];
  }

  const diagnostics: MediaCompilerDiagnostic[] = [];
  for (const requiredCapability of requiredCapabilities.filter(
    (capability) => !model.capabilities.includes(capability),
  )) {
    diagnostics.push({
      code: "MODEL_CAPABILITY_UNSUPPORTED",
      severity: "error",
      message: `${model.displayName} cannot execute ${requiredCapability} tasks.`,
      nodeId,
      action: `Choose a model that declares the ${requiredCapability} capability.`,
    });
  }

  if (!matchesProviderPolicy(model, settings.providerPolicy)) {
    diagnostics.push({
      code: "PROVIDER_POLICY_UNSATISFIED",
      severity: "error",
      message: `${model.displayName} is pinned to ${model.target} execution, which conflicts with the ${settings.providerPolicy} execution boundary.`,
      nodeId,
      action:
        "Change the execution boundary or explicitly choose a compatible model. The pin was preserved for review.",
    });
  }

  if (
    model.lifecycle === "scheduled-shutdown" ||
    model.lifecycle === "deprecated"
  ) {
    diagnostics.push({
      code: "MODEL_LIFECYCLE_REVIEW_REQUIRED",
      severity: "warning",
      message: `${model.displayName} is marked ${model.lifecycle.replaceAll("-", " ")} in catalog ${model.catalogRevision}.`,
      nodeId,
      action:
        "Review the lifecycle source and explicitly confirm this model before enqueueing a paid or long-running job.",
    });
  }

  const compiledTimestamp = Date.parse(compiledAt);
  const checkedTimestamp = Date.parse(model.lifecycleCheckedAt);
  if (
    Number.isFinite(compiledTimestamp) &&
    Number.isFinite(checkedTimestamp) &&
    compiledTimestamp - checkedTimestamp >
      model.lifecycleStaleAfterSeconds * 1_000
  ) {
    diagnostics.push({
      code: "MODEL_LIFECYCLE_STALE",
      severity: "warning",
      message: `${model.displayName} lifecycle data is older than the catalog freshness window.`,
      nodeId,
      action: "Refresh provider capabilities before enqueueing a remote run.",
    });
  }

  const readinessGuidance = describeMediaModelReadiness(model);
  if (readinessGuidance) {
    diagnostics.push({
      code: "MODEL_NOT_READY",
      severity: "error",
      message: readinessGuidance.message,
      nodeId,
      action: readinessGuidance.action,
    });
  }

  return diagnostics;
};

interface ResolvedModelAddons {
  addons: MediaResolvedModelAddon[];
  diagnostics: MediaCompilerDiagnostic[];
}

const resolveModelAddons = (
  selections: readonly MediaModelAddonSelection[],
  descriptors: readonly MediaModelAddonDescriptor[],
  model: MediaModelDescriptor | null,
  nodeId: string,
): ResolvedModelAddons => {
  const enabledSelections = selections.filter((selection) => selection.enabled);
  if (enabledSelections.length === 0) return { addons: [], diagnostics: [] };

  const diagnostics: MediaCompilerDiagnostic[] = [];
  const resolved: MediaResolvedModelAddon[] = [];
  const seenAddonIds = new Set<string>();

  for (const kind of ["lora", "textual-inversion"] as const) {
    const count = enabledSelections.filter(
      (selection) => selection.kind === kind,
    ).length;
    const limit = model?.addonCapabilities.find(
      (capability) => capability.kind === kind,
    )?.maxActive;
    if (limit !== undefined && count > limit) {
      diagnostics.push({
        code: "ADDON_LIMIT_EXCEEDED",
        severity: "error",
        message: `${model?.displayName ?? "The selected model"} supports at most ${limit} active ${kind === "lora" ? "LoRA adapters" : "textual-inversion embeddings"}; this flow enables ${count}.`,
        nodeId,
        action:
          "Disable add-ons until the model's active-adapter limit is satisfied.",
      });
    }
  }

  for (const selection of enabledSelections) {
    if (seenAddonIds.has(selection.addonId)) {
      diagnostics.push({
        code: "ADDON_CONFIG_INVALID",
        severity: "error",
        message: `Model add-on ${selection.addonId} is selected more than once.`,
        nodeId,
        action: "Keep one selection per imported add-on.",
      });
      continue;
    }
    seenAddonIds.add(selection.addonId);
    const descriptor = descriptors.find(
      (candidate) => candidate.id === selection.addonId,
    );
    if (!descriptor) {
      diagnostics.push({
        code: "ADDON_NOT_FOUND",
        severity: "error",
        message: `The selected ${selection.kind === "lora" ? "LoRA" : "embedding"} (${selection.addonId}) is not present in the local add-on library.`,
        nodeId,
        action:
          "Import the original safetensors file again or remove it from this flow.",
      });
      continue;
    }
    if (descriptor.kind !== selection.kind) {
      diagnostics.push({
        code: "ADDON_KIND_MISMATCH",
        severity: "error",
        message: `${descriptor.displayName} is stored as ${descriptor.kind}, but the flow expects ${selection.kind}.`,
        nodeId,
        action: "Remove the stale selection and add the library item again.",
      });
      continue;
    }
    if (!model) continue;
    const capability = model.addonCapabilities.find(
      (candidate) => candidate.kind === descriptor.kind,
    );
    if (!capability) {
      diagnostics.push({
        code: "ADDON_PROVIDER_UNSUPPORTED",
        severity: "error",
        message: `${model.displayName} does not accept ${descriptor.kind === "lora" ? "LoRA adapters" : "textual-inversion embeddings"}.`,
        nodeId,
        action:
          model.providerId === "openai"
            ? "Choose a compatible local Stable Diffusion or FLUX model, or disable the add-on."
            : "Choose a model whose catalog entry advertises this add-on capability.",
      });
      continue;
    }
    if (
      selection.kind === "lora" &&
      selection.textEncoderStrength !== null &&
      !capability.supportsSeparateComponentStrengths
    ) {
      diagnostics.push({
        code: "ADDON_CONFIG_INVALID",
        severity: "error",
        message: `${model.displayName} does not expose a separate text-encoder strength for ${descriptor.displayName}.`,
        nodeId,
        action: "Use the model strength for all supported components.",
      });
      continue;
    }
    if (
      selection.kind === "lora" &&
      selection.denoisingSchedule !== null &&
      !capability.supportsDenoisingSchedules
    ) {
      diagnostics.push({
        code: "ADDON_CONFIG_INVALID",
        severity: "error",
        message: `${model.displayName} cannot change LoRA strength during denoising.`,
        nodeId,
        action:
          "Disable the denoising window or choose a compatible local model.",
      });
      continue;
    }
    if (
      selection.kind === "lora" &&
      selection.denoisingSchedule !== null &&
      (descriptor.targetComponents.length !== 1 ||
        descriptor.targetComponents[0] !== "denoiser")
    ) {
      diagnostics.push({
        code: "ADDON_CONFIG_INVALID",
        severity: "error",
        message: `${descriptor.displayName} cannot use a denoising window because it also targets text encoders.`,
        nodeId,
        action: "Use a denoiser-only LoRA or disable its denoising window.",
      });
      continue;
    }
    if (
      selection.kind === "lora" &&
      selection.textEncoderStrength !== null &&
      !descriptor.targetComponents.some(
        (component) =>
          component === "text-encoder" || component === "text-encoder-2",
      )
    ) {
      diagnostics.push({
        code: "ADDON_CONFIG_INVALID",
        severity: "error",
        message: `${descriptor.displayName} does not contain text-encoder weights.`,
        nodeId,
        action: "Disable separate text-encoder strength for this LoRA.",
      });
      continue;
    }
    if (
      selection.kind === "textual-inversion" &&
      model.architecture === "flux-1" &&
      selection.placement !== "positive"
    ) {
      diagnostics.push({
        code: "ADDON_CONFIG_INVALID",
        severity: "error",
        message: `${model.displayName} accepts textual-inversion tokens only in the positive prompt channel.`,
        nodeId,
        action: "Set the embedding prompt placement to Positive.",
      });
      continue;
    }
    const compatibility = inspectMediaModelAddonCompatibility(
      model,
      descriptor,
    );
    if (compatibility.status === "incompatible") {
      diagnostics.push({
        code: "ADDON_ARCHITECTURE_MISMATCH",
        severity: "error",
        message: compatibility.reason,
        nodeId,
        action: "Choose an add-on trained for the selected model architecture.",
      });
      continue;
    }
    if (compatibility.status === "unverified") {
      diagnostics.push({
        code: "ADDON_BASE_MODEL_UNVERIFIED",
        severity: "error",
        message: compatibility.reason,
        nodeId,
        action: "Choose an add-on whose tensors match the selected model.",
      });
      continue;
    }
    resolved.push({
      descriptor,
      selection,
      compatibility: compatibility.status,
    });
  }
  return { addons: resolved, diagnostics };
};

const createExecutionSteps = (
  flow: MediaFlow,
  imageModel: MediaModelDescriptor | null,
  videoModel: MediaModelDescriptor | null,
  models: readonly MediaModelDescriptor[],
  hasModelAddons: boolean,
): MediaExecutionStep[] => {
  const steps: MediaExecutionStep[] = [];
  const stepId = (node: MediaFlowNode, kind: string): string =>
    `${kind}:${node.id}`;

  for (const node of orderMediaFlowNodes(flow)) {
    switch (node.type) {
      case "source.image-layout":
        steps.push({ id: stepId(node, "resolve-layout"), sourceNodeId: node.id, kind: "resolve-layout", label: "Layout", target: "orchestrator", cacheable: true });
        break;
      case "source.prompt":
        steps.push({
          id: stepId(node, "normalize-prompt"),
          sourceNodeId: node.id,
          kind: "normalize-prompt",
          label: "Normalize prompt and recipe inputs",
          target: "orchestrator",
          cacheable: true,
        });
        break;
      case "source.image": {
        const referenceRole =
          typeof node.config.referenceRole === "string"
            ? node.config.referenceRole.replaceAll("-", " ")
            : "base";
        steps.push({
          id: stepId(node, "resolve-asset"),
          sourceNodeId: node.id,
          kind: "resolve-asset",
          label: `Resolve immutable ${referenceRole} reference and verify workspace access`,
          target: "orchestrator",
          cacheable: true,
        });
        break;
      }
      case "source.seed":
        steps.push({
          id: stepId(node, "resolve-seed"),
          sourceNodeId: node.id,
          kind: "resolve-seed",
          label: "Resolve generation seed",
          target: "orchestrator",
          cacheable: true,
        });
        break;
      case "source.animated-background":
        steps.push({
          id: `${node.id}:resolve-animated-background`,
          sourceNodeId: node.id,
          kind: "resolve-animated-background",
          label: "Render the seamless procedural background frame sequence",
          target: "local",
          cacheable: true,
        });
        break;
      case "task.generate-image": {
        const isSvg = node.config.outputFormat === "svg";
        steps.push({
          id: stepId(node, "resolve-model"),
          sourceNodeId: node.id,
          kind: "resolve-model",
          label: "Resolve provider, model, and capability constraints",
          target: "orchestrator",
          cacheable: false,
        });
        if (hasModelAddons) {
          steps.push({
            id: stepId(node, "resolve-model-addons"),
            sourceNodeId: node.id,
            kind: "resolve-model-addons",
            label: "Resolve and validate model add-on weights",
            target: "orchestrator",
            cacheable: true,
          });
        }
        if (imageModel) {
          const isVectorization = isSvg && node.config.svgMode === "vectorize";
          const generationStepKind = isVectorization
            ? "vectorize-svg"
            : isSvg
              ? "generate-svg"
              : "generate-image";
          steps.push({
            id: stepId(node, generationStepKind),
            sourceNodeId: node.id,
            kind: generationStepKind,
            label: isVectorization
              ? `Vectorize one source asset with ${imageModel.displayName}`
              : `${isSvg ? "Generate SVG candidates" : "Generate"} with ${imageModel.displayName}`,
            target: imageModel.target,
            cacheable: imageModel.target === "local",
            ...(imageModel.target === "remote"
              ? { sideEffect: "paid-request" }
              : {}),
          });
          if (isSvg) {
            steps.push(
              {
                id: stepId(node, "validate-svg"),
                sourceNodeId: node.id,
                kind: "validate-svg",
                label: "Validate SVG Secure Static structure",
                target: "local",
                cacheable: true,
              },
              {
                id: stepId(node, "render-svg"),
                sourceNodeId: node.id,
                kind: "render-svg",
                label: "Render candidates deterministically at multiple scales",
                target: "local",
                cacheable: true,
              },
              {
                id: stepId(node, "score-svg"),
                sourceNodeId: node.id,
                kind: "score-svg",
                label:
                  "Score canvas fit, visibility, and structural complexity",
                target: "local",
                cacheable: true,
              },
            );
            if (
              !isVectorization &&
              node.config.svgCriticEnabled === true &&
              node.config.modelPolicy === "quality" &&
              imageModel.target === "remote"
            ) {
              steps.push({
                id: stepId(node, "repair-svg"),
                sourceNodeId: node.id,
                kind: "repair-svg",
                label:
                  "Repair and independently verify shortlisted weak candidates with OpenAI",
                target: "remote",
                cacheable: false,
                sideEffect: "paid-request",
              });
            }
          }
        }
        break;
      }
      case "task.edit-image":
        steps.push({
          id: stepId(node, "resolve-model"),
          sourceNodeId: node.id,
          kind: "resolve-model",
          label: "Resolve edit provider, model, and capability constraints",
          target: "orchestrator",
          cacheable: false,
        });
        if (hasModelAddons) {
          steps.push({
            id: stepId(node, "resolve-model-addons"),
            sourceNodeId: node.id,
            kind: "resolve-model-addons",
            label: "Resolve and validate model add-on weights",
            target: "orchestrator",
            cacheable: true,
          });
        }
        if (imageModel) {
          steps.push({
            id: stepId(node, "edit-image"),
            sourceNodeId: node.id,
            kind: "edit-image",
            label: `Edit with ${imageModel.displayName}`,
            target: imageModel.target,
            cacheable: imageModel.target === "local",
            ...(imageModel.target === "remote"
              ? { sideEffect: "paid-request" }
              : {}),
          });
        }
        break;
      case "task.generate-video":
        steps.push({
          id: stepId(node, "resolve-video-model"),
          sourceNodeId: node.id,
          kind: "resolve-model",
          label:
            "Resolve video provider, model, keyframe, and audio capabilities",
          target: "orchestrator",
          cacheable: false,
        });
        if (videoModel) {
          const videoDelivery =
            node.config.transparentBackground === true
              ? "transparent"
              : "opaque";
          const videoAssembly =
            node.config.loopMode === "seamless"
              ? "seamless loop"
              : node.config.loopMode === "ping-pong"
                ? "reversed boomerang"
                : node.config.loopMode === "crossfade"
                  ? "crossfade loop"
                  : "one-way video";
          steps.push({
            id: stepId(node, "generate-video"),
            sourceNodeId: node.id,
            kind: "generate-video",
            label: `Generate ${videoDelivery} ${videoAssembly} with ${videoModel.displayName}`,
            target: videoModel.target,
            cacheable: videoModel.target === "local",
            ...(videoModel.target === "remote"
              ? { sideEffect: "paid-request" as const }
              : {}),
          });
        }
        break;
      case "operation.crop":
        steps.push({
          id: stepId(node, "crop-image"),
          sourceNodeId: node.id,
          kind: "crop-image",
          label: "Validate bounds and crop immutable source pixels",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.resize":
        steps.push({
          id: stepId(node, "resize-image"),
          sourceNodeId: node.id,
          kind: "resize-image",
          label: "Resize with the explicit target box and fit policy",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.text-overlay":
        steps.push({
          id: stepId(node, "overlay-text"),
          sourceNodeId: node.id,
          kind: "overlay-text",
          label: "Render text into image pixels",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.color-adjust":
        steps.push({
          id: stepId(node, "adjust-color"),
          sourceNodeId: node.id,
          kind: "adjust-color",
          label: "Apply color adjustment",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.sharpen":
        steps.push({
          id: stepId(node, "sharpen-image"),
          sourceNodeId: node.id,
          kind: "sharpen-image",
          label: "Apply unsharp mask",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.format-convert":
        steps.push({
          id: stepId(node, "convert-image"),
          sourceNodeId: node.id,
          kind: "convert-image",
          label: "Re-encode pixels and verify output metadata",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.metadata-strip":
        steps.push({
          id: stepId(node, "strip-metadata"),
          sourceNodeId: node.id,
          kind: "strip-metadata",
          label: "Apply orientation and remove private image metadata",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.auto-tag":
        steps.push({
          id: stepId(node, "auto-tag"),
          sourceNodeId: node.id,
          kind: "auto-tag",
          label:
            "Apply deterministic format, shape, resolution, and asset-role tags",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.contact-sheet":
        steps.push({
          id: stepId(node, "create-contact-sheet"),
          sourceNodeId: node.id,
          kind: "create-contact-sheet",
          label: "Compose the bounded image collection into a comparison sheet",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.subject-cutout": {
        const modelPriority = readSubjectCutoutModelPriority(node.config);
        const modelLabels = modelPriority.map(
          (modelId, index) =>
            `${index + 1} ${
              models.find((candidate) => candidate.id === modelId)
                ?.displayName ?? subjectCutoutModelLabel(modelId)
            }`,
        );
        steps.push({
          id: stepId(node, "cutout-subject"),
          sourceNodeId: node.id,
          kind: "cutout-subject",
          label: `Cut out subject · ${modelLabels.join(" → ")}`,
          target: "local",
          cacheable: true,
        });
        break;
      }
      case "operation.alpha-matte":
        steps.push({
          id: stepId(node, "extract-alpha-matte"),
          sourceNodeId: node.id,
          kind: "extract-alpha-matte",
          label: "Extract the exact 8-bit alpha channel as a grayscale matte",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.composite":
        steps.push({
          id: stepId(node, "composite-image"),
          sourceNodeId: node.id,
          kind: "composite-image",
          label: "Scale, center, and alpha-blend foreground over background",
          target: "local",
          cacheable: true,
        });
        break;
      case "operation.quality-analyze":
        steps.push({
          id: stepId(node, "analyze-quality"),
          sourceNodeId: node.id,
          kind: "analyze-quality",
          label: "Measure dimensions, alpha, blur, clipping, and artifacts",
          target: "local",
          cacheable: true,
        });
        break;
      case "control.quality-gate":
        steps.push({
          id: stepId(node, "evaluate-gate"),
          sourceNodeId: node.id,
          kind: "evaluate-gate",
          label: "Evaluate the versioned quality profile",
          target: "orchestrator",
          cacheable: true,
        });
        break;
      case "control.human-review": {
        const maxSelections =
          readBoundedCardinality(node.config.maxSelections) ?? 1;
        const instructions =
          typeof node.config.instructions === "string"
            ? node.config.instructions.trim()
            : "Review the generated candidates before publication.";
        steps.push({
          id: stepId(node, "wait-for-review"),
          sourceNodeId: node.id,
          kind: "wait-for-review",
          label: `Pause for human review · approve up to ${maxSelections}`,
          target: "orchestrator",
          cacheable: false,
          review: {
            instructions,
            maxSelections,
            requireComment: node.config.requireComment === true,
          },
        });
        break;
      }
      case "output.asset":
        steps.push({
          id: stepId(node, "ingest-asset"),
          sourceNodeId: node.id,
          kind: "ingest-asset",
          label: "Validate, hash, and publish immutable assets",
          target: "orchestrator",
          cacheable: false,
          sideEffect: "asset-write",
        });
        break;
      case "operation.video-composite":
        steps.push({
          id: `${node.id}:composite-video`,
          sourceNodeId: node.id,
          kind: "composite-video",
          label:
            "Decode straight alpha, composite every frame, and encode the opaque VP9 companion",
          target: "local",
          cacheable: true,
        });
        break;
      case "output.video": {
        const inputEdge = flow.edges.find(
          (edge) => edge.toNodeId === node.id && edge.toPortId === "video",
        );
        const sourceNode = inputEdge
          ? flow.nodes.find(
              (candidate) => candidate.id === inputEdge.fromNodeId,
            )
          : null;
        const inferredRole =
          sourceNode?.type === "operation.video-composite"
            ? "composited"
            : sourceNode?.type === "task.generate-video" &&
                sourceNode.config.transparentBackground !== true
              ? "opaque"
              : "transparent";
        const role =
          typeof node.config.role === "string"
            ? node.config.role
            : inferredRole;
        steps.push({
          id: stepId(node, "ingest-video"),
          sourceNodeId: node.id,
          kind: "ingest-asset",
          label:
            role === "composited"
              ? "Validate, hash, and publish the composited video"
              : role === "opaque"
                ? "Validate, hash, and publish the opaque video"
                : "Validate alpha, hash, and publish the transparent video",
          target: "orchestrator",
          cacheable: false,
          sideEffect: "asset-write",
        });
        break;
      }
    }
  }
  return steps;
};

export const compileMediaFlow = ({
  flow,
  models,
  addons = [],
  compiledAt,
}: CompileMediaFlowInput): MediaCompiledPlan => {
  if (requiresWorkflowCompilation(flow))
    return compileConnectedMediaFlow(
      { flow, models, addons, compiledAt },
      compileMediaFlow,
    );
  if (flow.nodes.some((node) => node.type === "task.generate-audio"))
    return compileAudioFlow({ flow, models, compiledAt });
  if (flow.nodes.some((node) => node.type === "task.generate-splat"))
    return compileSplatFlow({ flow, models, compiledAt });
  if (flow.nodes.some((node) => node.type === "task.generate-mesh"))
    return compileMeshFlow({ flow, models, compiledAt });
  const variableResolution = resolveMediaFlowVariables(flow);
  const effectiveFlow = variableResolution.flow;
  const imageTaskNodes = effectiveFlow.nodes.filter(
    (node) =>
      node.type === "task.generate-image" || node.type === "task.edit-image",
  );
  const videoTaskNodes = effectiveFlow.nodes.filter(
    (node) => node.type === "task.generate-video",
  );
  const videoTaskNode =
    videoTaskNodes.length === 1 ? (videoTaskNodes[0] ?? null) : null;
  const imageTask = readMediaImageTaskSettings(effectiveFlow);
  const isLocalUtilityFlow =
    imageTaskNodes.length === 0 &&
    videoTaskNodes.length === 0 &&
    effectiveFlow.nodes.some((node) => node.type === "source.image") &&
    effectiveFlow.nodes.some((node) => node.type === "output.asset");
  const settings = imageTask?.settings ?? null;
  const taskPrompt = imageTask?.taskNode ?? videoTaskNode;
  const resolvedPrompt = taskPrompt
    ? resolveMediaNodePrompt(effectiveFlow, taskPrompt.id)
    : null;
  const promptNode = effectiveFlow.nodes.find(
    (node) => node.id === resolvedPrompt?.sourceNodeId,
  );
  const imageTaskNode = imageTask?.taskNode ?? null;
  const subjectCutoutNode = effectiveFlow.nodes.find(
    (node) => node.type === "operation.subject-cutout",
  );
  const humanReviewNode = flow.nodes.find(
    (node) => node.type === "control.human-review",
  );
  const diagnostics: MediaCompilerDiagnostic[] = [];
  const cardinality = analyzeMediaFlowCardinality(effectiveFlow);
  const samplingError = settings
    ? mediaImageSamplingError(settings.sampling ?? {})
    : null;
  if (samplingError)
    diagnostics.push({
      code: "NODE_SCHEMA_INVALID",
      severity: "error",
      message: samplingError,
      ...(imageTaskNode ? { nodeId: imageTaskNode.id } : {}),
      action: "Update the sampling settings.",
    });

  diagnostics.push(
    ...variableResolution.issues.map((issue) => ({
      code: issue.code,
      severity: "error" as const,
      message: issue.message,
      ...(issue.nodeId ? { nodeId: issue.nodeId } : {}),
      action:
        issue.code === "VARIABLE_REFERENCE_UNKNOWN"
          ? "Declare the referenced variable or remove its token from the node configuration."
          : issue.code === "VARIABLE_REQUIRED"
            ? "Provide a binding, choose a preset, or define a safe default value."
            : "Review the typed variable declaration and its constraints.",
    })),
  );

  diagnostics.push(
    ...validateMediaFlowDocument(effectiveFlow).map((issue) => ({
      code: "NODE_SCHEMA_INVALID" as const,
      severity: issue.severity,
      message: issue.message,
      nodeId: issue.nodeId,
      action: issue.fieldId
        ? `Review ${issue.fieldId} in the schema-generated node inspector.`
        : issue.code === "UNKNOWN_NODE_DEFINITION" ||
            issue.code === "UNSUPPORTED_NODE_VERSION"
          ? "Install a supported node definition or recreate the node."
          : "Repair the typed graph connection before enqueueing this flow.",
    })),
  );

  if (!settings && !isLocalUtilityFlow && !videoTaskNode) {
    diagnostics.push({
      code: "MODEL_NOT_FOUND",
      severity: "error",
      message:
        "The current flow must contain exactly one supported image or video generation task.",
      action: "Recreate the recipe or repair the missing task node.",
    });
  }

  if (
    videoTaskNode &&
    openMediaModelProfile(
      models.find((model) => model.id === videoTaskNode.config.modelId)
        ?.architecture,
    )?.prompt !== false &&
    (typeof promptNode?.config.prompt !== "string" ||
      promptNode.config.prompt.trim().length === 0)
  ) {
    diagnostics.push({
      code: "PROMPT_REQUIRED",
      severity: "error",
      message:
        "Describe the shot, motion, camera behavior, or transition before compiling.",
      nodeId: promptNode?.id ?? videoTaskNode.id,
      action: "Add a concise motion brief for the video task.",
    });
  }

  const connectedSourceAssets =
    imageTask?.sourceAssets ??
    (isLocalUtilityFlow
      ? effectiveFlow.nodes
          .filter((node) => node.type === "source.image")
          .map((node) => ({
            nodeId: node.id,
            assetId:
              typeof node.config.assetId === "string"
                ? node.config.assetId
                : "",
            role:
              typeof node.config.referenceRole === "string"
                ? node.config.referenceRole
                : "source",
            influence:
              typeof node.config.influence === "number"
                ? node.config.influence
                : 1,
          }))
      : []);
  const normalizedSourceAssetIds = connectedSourceAssets
    .map((source) => source.assetId.trim())
    .filter(Boolean);
  const videoFrameSources = videoTaskNode
    ? effectiveFlow.edges
        .filter(
          (edge) =>
            edge.toNodeId === videoTaskNode.id &&
            (edge.toPortId === "first-frame" || edge.toPortId === "last-frame"),
        )
        .flatMap((edge) => {
          const source = effectiveFlow.nodes.find(
            (node) => node.id === edge.fromNodeId,
          );
          const sourcePort = source
            ? getMediaNodeDefinition(source.type)?.outputs.find(
                (port) =>
                  port.id === edge.fromPortId && port.dataType === "image",
              )
            : null;
          return source && sourcePort
            ? [
                {
                  nodeId: source.id,
                  portId: edge.toPortId,
                  generated: source.type !== "source.image",
                  assetId:
                    source.type === "source.image" &&
                    typeof source.config.assetId === "string"
                      ? source.config.assetId
                      : "",
                },
              ]
            : [];
        })
    : [];
  const normalizedVideoFrameAssetIds = videoFrameSources
    .map((source) => source.assetId.trim())
    .filter(Boolean);
  const isSvgVectorization =
    imageTask?.taskType === "generate" &&
    settings?.outputFormat === "svg" &&
    settings.svgMode === "vectorize";
  if (
    imageTask?.taskType === "edit" ||
    isLocalUtilityFlow ||
    isSvgVectorization
  ) {
    if (connectedSourceAssets.length === 0 && !settings?.imageLayout) {
      diagnostics.push({
        code: "SOURCE_ASSET_REQUIRED",
        severity: "error",
        message: isLocalUtilityFlow
          ? "Local image operations require at least one connected Media Studio source asset."
          : "Image editing requires at least one connected Media Studio source asset.",
        nodeId: imageTaskNode?.id ?? "edit",
        action: "Connect an immutable image asset before compiling this flow.",
      });
    }
    for (const source of connectedSourceAssets.filter(
      (entry) => entry.assetId.trim().length === 0,
    )) {
      diagnostics.push({
        code: "SOURCE_ASSET_REQUIRED",
        severity: "error",
        message: `The connected ${source.role.replaceAll("-", " ")} reference does not identify a stable Media Studio asset.`,
        nodeId: source.nodeId,
        action: "Choose an immutable image asset or disconnect this reference.",
      });
    }
  }
  if (isSvgVectorization && connectedSourceAssets.length !== 1) {
    diagnostics.push({
      code: "SOURCE_ASSET_REQUIRED",
      severity: "error",
      message: "SVG vectorization requires exactly one connected source asset.",
      nodeId: imageTaskNode?.id ?? "generate",
      action:
        "Connect one raster image or existing vector asset to the SVG task.",
    });
  }
  if (
    imageTask?.taskType === "edit" &&
    hasMediaImageMaskContent(settings?.editMask)
  ) {
    const baseSource = connectedSourceAssets.find(
      (source) => source.role === "base",
    );
    if (baseSource?.assetId !== settings.editMask.sourceAssetId) {
      diagnostics.push({
        code: "NODE_SCHEMA_INVALID",
        severity: "error",
        message: "The mask does not match the connected base image.",
        nodeId: imageTaskNode?.id ?? "edit",
        action: "Clear the mask or paint it again on the current base image.",
      });
    }
    if (settings.outputFormat !== "png") {
      diagnostics.push({
        code: "NODE_SCHEMA_INVALID",
        severity: "error",
        message: "Masked image edits require lossless PNG output.",
        nodeId: imageTaskNode?.id ?? "edit",
        action: "Set the output format to PNG.",
      });
    }
    if (settings.transparentBackground) {
      diagnostics.push({
        code: "NODE_SCHEMA_INVALID",
        severity: "error",
        message: "Masked image edits cannot also remove the background.",
        nodeId: imageTaskNode?.id ?? "edit",
        action: "Remove the subject cutout step.",
      });
    }
  }
  if (
    imageTask?.taskType === "edit" &&
    settings?.editMask !== null &&
    settings?.editMask !== undefined &&
    !hasMediaImageMaskContent(settings.editMask)
  ) {
    diagnostics.push({
      code: "NODE_SCHEMA_INVALID",
      severity: "error",
      message: "The mask has no painted area.",
      nodeId: imageTaskNode?.id ?? "edit",
      action: "Paint the area to change or remove the mask.",
    });
  }
  for (const source of videoFrameSources.filter(
    (entry) => !entry.generated && entry.assetId.trim().length === 0,
  )) {
    diagnostics.push({
      code: "SOURCE_ASSET_REQUIRED",
      severity: "error",
      message: `The connected ${source.portId.replaceAll("-", " ")} does not identify a stable Media Studio image asset.`,
      nodeId: source.nodeId,
      action: "Choose an immutable image asset or disconnect this frame.",
    });
  }

  if (
    settings &&
    (!Number.isInteger(settings.outputCount) ||
      settings.outputCount < 1 ||
      settings.outputCount > 8)
  ) {
    diagnostics.push({
      code: "OUTPUT_COUNT_INVALID",
      severity: "error",
      message: "Output count must be an integer from 1 to 8.",
      nodeId: imageTaskNode?.id ?? "generate",
      action: "Reduce the variant count before compiling.",
    });
  }
  if (isSvgVectorization && settings?.outputCount !== 1) {
    diagnostics.push({
      code: "OUTPUT_COUNT_INVALID",
      severity: "error",
      message:
        "SVG vectorization produces exactly one verified vector asset per request.",
      nodeId: imageTaskNode?.id ?? "generate",
      action: "Set the output count to one.",
    });
  }

  const subjectCutoutModelPriority = subjectCutoutNode
    ? readSubjectCutoutModelPriority(subjectCutoutNode.config)
    : [];
  const subjectCutoutCandidates = subjectCutoutModelPriority.map((modelId) => ({
    modelId,
    descriptor: models.find((candidate) => candidate.id === modelId) ?? null,
  }));
  const isRunnableSubjectCutoutModel = (
    candidate: MediaModelDescriptor | null,
  ): candidate is MediaModelDescriptor =>
    candidate !== null && isMediaModelReady(candidate);
  const selectedSubjectCutoutIndex = subjectCutoutCandidates.findIndex(
    (candidate) => isRunnableSubjectCutoutModel(candidate.descriptor),
  );
  const subjectCutoutModel =
    selectedSubjectCutoutIndex >= 0
      ? (subjectCutoutCandidates[selectedSubjectCutoutIndex]?.descriptor ??
        null)
      : (subjectCutoutCandidates.find((candidate) => candidate.descriptor)
          ?.descriptor ?? null);
  const videoUsesDistinctEndpoints = (() => {
    const firstFrames = videoFrameSources.filter(
      (source) => source.portId === "first-frame",
    );
    const lastFrames = videoFrameSources.filter(
      (source) => source.portId === "last-frame",
    );
    return (
      firstFrames.length === 1 &&
      lastFrames.length === 1 &&
      firstFrames[0] !== undefined &&
      lastFrames[0] !== undefined &&
      firstFrames[0].nodeId !== lastFrames[0].nodeId &&
      (firstFrames[0].assetId.trim().length === 0 ||
        firstFrames[0].assetId !== lastFrames[0].assetId)
    );
  })();
  const videoRequiresTerminalConditioning =
    videoUsesDistinctEndpoints || videoTaskNode?.config.loopMode === "seamless";
  const videoHasRefMods =
    videoTaskNode?.config.modelId === "local:minimax-h3-ref2va" &&
    diagnostics.every(
      (diagnostic) =>
        diagnostic.nodeId !== videoTaskNode.id ||
        diagnostic.code !== "NODE_SCHEMA_INVALID",
    ) &&
    readRefMods(videoTaskNode.config.refMods).some(isActiveRefMod);
  const videoModel = videoTaskNode
    ? (() => {
        const configuredId =
          typeof videoTaskNode.config.modelId === "string"
            ? videoTaskNode.config.modelId.trim()
            : "";
        const compatible = models.filter(
          (candidate) =>
            candidate.capabilities.includes(
              videoFrameSources.length === 0 && !videoHasRefMods
                ? "text-to-video"
                : "image-to-video",
            ) &&
            (!videoRequiresTerminalConditioning ||
              candidate.capabilities.includes("start-end-to-video")) &&
            matchesProviderPolicy(
              candidate,
              videoTaskNode.config.providerPolicy === "local" ||
                videoTaskNode.config.providerPolicy === "remote"
                ? videoTaskNode.config.providerPolicy
                : "auto",
            ),
        );
        if (configuredId)
          return (
            compatible.find((candidate) => candidate.id === configuredId) ??
            null
          );
        const candidates = compatible.filter(isMediaModelReady);
        const modelPolicy =
          videoTaskNode.config.modelPolicy === "fast" ||
          videoTaskNode.config.modelPolicy === "balanced"
            ? videoTaskNode.config.modelPolicy
            : "quality";
        const ranked = [...candidates].sort((left, right) => {
          const score = (candidate: MediaModelDescriptor): number =>
            modelPolicy === "fast"
              ? candidate.speedScore
              : modelPolicy === "balanced"
                ? candidate.qualityScore + candidate.speedScore
                : candidate.qualityScore;
          return score(right) - score(left);
        });
        return ranked[0] ?? null;
      })()
    : null;
  const imageModel = imageTask
    ? selectImageModel(
        imageTask.settings,
        models,
        imageTask.requiredCapabilities,
      )
    : null;
  const imageProfile = openMediaModelProfile(imageModel?.architecture);
  if (settings?.imageLayout) {
    const layoutError = mediaImageLayoutCapabilityError(imageModel, models, settings.imageLayout, settings.layoutMethod);
    if (layoutError) diagnostics.push({ code: "MODEL_CAPABILITY_UNSUPPORTED", severity: "error", message: layoutError,
      ...(imageTaskNode ? { nodeId: imageTaskNode.id } : {}), action: "Update layout settings or install its prerequisites." });
    if (settings.layoutMethod === "masked" && settings.outputFormat !== "png") diagnostics.push({
      code: "NODE_SCHEMA_INVALID", severity: "error", message: "Masked layouts require PNG output.",
      ...(imageTaskNode ? { nodeId: imageTaskNode.id } : {}), action: "Choose PNG; convert the saved image separately.",
    });
    if (connectedSourceAssets.length > 0 || hasMediaImageMaskContent(settings.editMask)) diagnostics.push({
      code: "NODE_SCHEMA_INVALID", severity: "error", message: "Use layer assets for this layout. Remove image and mask inputs.",
      ...(imageTaskNode ? { nodeId: imageTaskNode.id } : {}), action: "Choose assets in the layout editor.",
    });
  }
  const imageProfileError =
    settings && imageProfile
      ? (mediaImageSamplingError(
          settings.sampling ?? {},
          imageProfile.architecture,
        ) ??
        (imageProfile.negativePrompt === false &&
        resolvedPrompt?.negativePrompt.trim()
          ? `${imageProfile.displayName} does not use negative prompts.`
          : null))
      : null;
  if (imageProfileError && imageProfileError !== samplingError)
    diagnostics.push({
      code: "NODE_SCHEMA_INVALID",
      severity: "error",
      message: imageProfileError,
      ...(imageTaskNode ? { nodeId: imageTaskNode.id } : {}),
      action: "Update the generation settings.",
    });
  const promptlessImageConditioning =
    connectedSourceAssets.length > 0 &&
    mediaModelSupportsPromptlessConditioning(imageModel, true);
  if (
    settings &&
    settings.prompt.trim().length === 0 &&
    !settings.imageLayout &&
    !(settings.outputFormat === "svg" && settings.svgMode === "vectorize") &&
    !promptlessImageConditioning
  ) {
    diagnostics.push({
      code: "PROMPT_REQUIRED",
      severity: "error",
      message:
        imageTask?.taskType === "edit"
          ? "Describe the requested image edit before compiling this flow."
          : "Describe the image before compiling this flow.",
      nodeId: promptNode?.id ?? "prompt",
      action: "Add a prompt or connect supported local image conditioning.",
    });
  }
  if (imageModel && imageTask?.taskType === "edit") {
    const referenceCapabilities =
      getMediaReferenceConditioningCapabilities(imageModel);
    const supplementalSources = connectedSourceAssets.filter(
      (source) => source.role !== "base" && source.role !== "pose",
    );
    if (
      supplementalSources.length > referenceCapabilities.maximumReferenceImages
    ) {
      diagnostics.push({
        code: "MODEL_CAPABILITY_UNSUPPORTED",
        severity: "error",
        message: `${imageModel.displayName} accepts at most ${referenceCapabilities.maximumReferenceImages} reference image${referenceCapabilities.maximumReferenceImages === 1 ? "" : "s"}.`,
        nodeId: imageTask.taskNode.id,
        action:
          "Remove references or choose a model with multi-reference conditioning.",
      });
    }
    for (const source of supplementalSources) {
      if (
        !mediaModelSupportsReferenceRole(
          imageModel,
          source.role as MediaImageReferenceRole,
        )
      ) {
        diagnostics.push({
          code: "MODEL_CAPABILITY_UNSUPPORTED",
          severity: "error",
          message: `${imageModel.displayName} does not implement ${source.role} reference conditioning.`,
          nodeId: source.nodeId,
          action: "Choose a supported reference role or model.",
        });
      }
      if (
        !referenceCapabilities.adjustableInfluence &&
        source.influence !== 1
      ) {
        diagnostics.push({
          code: "MODEL_CAPABILITY_UNSUPPORTED",
          severity: "error",
          message: `${imageModel.displayName} does not support per-reference influence values.`,
          nodeId: source.nodeId,
          action: "Set the reference influence to 1.",
        });
      }
    }
  }
  const model = imageModel ?? videoModel ?? subjectCutoutModel;
  const svgCriticRequested = Boolean(
    settings?.outputFormat === "svg" && settings.svgCriticEnabled === true,
  );
  const svgCriticActive = Boolean(
    svgCriticRequested &&
    !isSvgVectorization &&
    settings?.modelPolicy === "quality" &&
    model?.target === "remote",
  );
  const openAiConfigured = models.some(
    (candidate) => candidate.providerId === "openai" && candidate.configured,
  );
  const videoAddons = videoTaskNode
    ? readModelAddonSelections(videoTaskNode.config.modelAddons ?? [])
    : [];
  if (videoAddons === null)
    diagnostics.push({
      code: "NODE_SCHEMA_INVALID",
      severity: "error",
      message: "Invalid video LoRA selection.",
      nodeId: videoTaskNode!.id,
      action: "Select the LoRAs again.",
    });
  const resolvedAddons = resolveModelAddons(
    settings?.modelAddons ?? videoAddons ?? [],
    addons,
    model,
    imageTaskNode?.id ?? videoTaskNode?.id ?? "generate",
  );
  diagnostics.push(...resolvedAddons.diagnostics);

  if (videoTaskNode) {
    const hasRefMods = videoHasRefMods;
    const firstFrames = videoFrameSources.filter(
      (source) => source.portId === "first-frame",
    );
    const lastFrames = videoFrameSources.filter(
      (source) => source.portId === "last-frame",
    );
    if (
      firstFrames.length > 1 ||
      lastFrames.length > 1 ||
      (firstFrames.length === 0 &&
        (lastFrames.length > 0 ||
          (!videoModel?.capabilities.includes("text-to-video") &&
            !hasRefMods))) ||
      (firstFrames.length === 1 &&
        lastFrames.length === 0 &&
        !openMediaModelProfile(videoModel?.architecture)?.video)
    ) {
      diagnostics.push({
        code: "SOURCE_ASSET_REQUIRED",
        severity: "error",
        message:
          "Video generation requires exactly one first-frame and one last-frame image condition.",
        nodeId: videoTaskNode.id,
        action:
          "Connect the same generated or published image to both frame ports for a closed loop, or choose distinct endpoints.",
      });
    }
    if (!videoModel) {
      diagnostics.push({
        code: "MODEL_NOT_FOUND",
        severity: "error",
        message: "The selected video model cannot run these settings.",
        nodeId: videoTaskNode.id,
        action:
          "Choose a compatible model or change the loop and frame inputs.",
      });
    } else {
      const readinessGuidance = describeMediaModelReadiness(videoModel);
      if (readinessGuidance) {
        diagnostics.push({
          code: "MODEL_NOT_READY",
          severity: "error",
          message: readinessGuidance.message,
          nodeId: videoTaskNode.id,
          action: readinessGuidance.action,
        });
      }
    }
    const config = videoTaskNode.config;
    const minimaxH3 = videoModel?.architecture === "minimax-h3-ref2va";
    const openProfile = openMediaModelProfile(videoModel?.architecture);
    const sameEndpointSource =
      firstFrames[0] !== undefined &&
      lastFrames[0] !== undefined &&
      (firstFrames[0].nodeId === lastFrames[0].nodeId ||
        (firstFrames[0].assetId.trim().length > 0 &&
          firstFrames[0].assetId === lastFrames[0].assetId));
    const hasVideoComposite = effectiveFlow.nodes.some(
      (node) => node.type === "operation.video-composite",
    );
    for (const invalid of [
      config.generateAudio !== (minimaxH3 || openProfile?.audio === true)
        ? "Audio setting does not match the selected video model."
        : null,
      openProfile?.negativePrompt === false &&
      typeof config.negativePrompt === "string" &&
      config.negativePrompt.trim().length > 0
        ? "This video model does not accept a negative prompt."
        : null,
      openProfile?.fixedSteps && config.numInferenceSteps !== openProfile.steps
        ? `Choose ${openProfile.steps} sampling steps for this model.`
        : null,
      openProfile?.fixedGuidance &&
      config.guidanceScale !== openProfile.guidance
        ? `Choose guidance ${openProfile.guidance} for this model.`
        : null,
      openProfile?.video &&
      (config.transparentBackground ||
        config.loopMode === "seamless" ||
        (openProfile.audio && config.loopMode !== "none"))
        ? "Choose opaque shot output for this model."
        : null,
      minimaxH3 &&
      (config.transparentBackground ||
        config.loopMode !== "none" ||
        hasVideoComposite)
        ? "MiniMax H3 requires opaque, non-looping video."
        : null,
      minimaxH3 &&
      !sameEndpointSource &&
      !(hasRefMods && firstFrames.length === 0 && lastFrames.length === 0)
        ? "Choose one reference image or enable a RefMod."
        : null,
      !minimaxH3 && Array.isArray(config.refMods) && config.refMods.length > 0
        ? "RefMods require MiniMax H3."
        : null,
      hasVideoComposite && config.transparentBackground !== true
        ? "Animated background compositing requires transparent foreground extraction."
        : null,
      !["none", "ping-pong", "seamless", "crossfade"].includes(
        String(config.loopMode),
      )
        ? "Select a loop mode."
        : null,
      config.loopMode === "seamless" && !sameEndpointSource
        ? "Seamless assembly requires the same source on both endpoint ports."
        : null,
      !isMediaVideoFrameCountValid(config.numFrames, videoModel?.architecture)
        ? "Choose a frame count supported by this model."
        : null,
      typeof config.fps !== "number" ||
      !Number.isInteger(config.fps) ||
      config.fps < 1 ||
      config.fps > 60
        ? "Playback rate must be an integer from 1 through 60 fps."
        : null,
      (minimaxH3 || openProfile?.distillation) && config.fps !== 24
        ? "MiniMax H3 requires 24 fps."
        : null,
      mediaVideoDimensionsError(config, videoModel?.architecture),
      !["preview-512", "quality-640", "quality-768", "quality-2k"].includes(
        String(config.resolution),
      )
        ? "Select a supported video resolution."
        : null,
      config.resolution === "quality-2k" && !minimaxH3
        ? "Local 2K output requires MiniMax H3."
        : null,
      config.resolution === "quality-2k" &&
      (config.width != null || config.height != null)
        ? "Local 2K output uses fixed dimensions."
        : null,
      typeof config.numInferenceSteps !== "number" ||
      !Number.isInteger(config.numInferenceSteps) ||
      config.numInferenceSteps < (openProfile ? 1 : 4) ||
      config.numInferenceSteps > (openProfile ? 100 : 50)
        ? "Inference steps must be an integer from 4 through 50."
        : null,
      typeof config.guidanceScale !== "number" ||
      !Number.isFinite(config.guidanceScale) ||
      config.guidanceScale < (openProfile ? 0 : 1) ||
      config.guidanceScale > (openProfile ? 20 : 10)
        ? "Video motion guidance must be from 1 through 10."
        : null,
      config.seed != null &&
      (typeof config.seed !== "number" ||
        !Number.isSafeInteger(config.seed) ||
        config.seed < 0)
        ? "Video seed must be a JavaScript-safe non-negative integer."
        : null,
      !["fast", "balanced", "production"].includes(String(config.matteQuality))
        ? "Select a supported transparency quality profile."
        : null,
      !["draft", "balanced", "production", "lossless"].includes(
        String(config.encodingQuality),
      )
        ? "Select a supported VP9 encoding quality."
        : null,
      !["auto", "memory-saver", "balanced", "maximum-speed"].includes(
        String(config.memoryProfile),
      )
        ? "Select a supported memory profile."
        : null,
      videoModel?.architecture === "wan-2.2-ti2v" &&
      config.experimentalLowMemory !== true
        ? "Acknowledge the experimental low-memory profile."
        : null,
    ].filter((message): message is string => message !== null)) {
      diagnostics.push({
        code: "NODE_SCHEMA_INVALID",
        severity: "error",
        message: invalid,
        nodeId: videoTaskNode.id,
        action: "Restore a supported quality profile in the node inspector.",
      });
    }
    for (const outputNode of effectiveFlow.nodes.filter(
      (node) => node.type === "output.video",
    )) {
      const inputEdge = effectiveFlow.edges.find(
        (edge) => edge.toNodeId === outputNode.id && edge.toPortId === "video",
      );
      const sourceNode = inputEdge
        ? effectiveFlow.nodes.find((node) => node.id === inputEdge.fromNodeId)
        : null;
      const expectedRole =
        sourceNode?.type === "operation.video-composite"
          ? "composited"
          : sourceNode?.type === "task.generate-video"
            ? sourceNode.config.transparentBackground === true
              ? "transparent"
              : "opaque"
            : null;
      if (
        expectedRole &&
        typeof outputNode.config.role === "string" &&
        outputNode.config.role !== expectedRole
      ) {
        diagnostics.push({
          code: "NODE_SCHEMA_INVALID",
          severity: "error",
          message: `Video output role ${String(outputNode.config.role)} conflicts with its connected ${expectedRole} video.`,
          nodeId: outputNode.id,
          action:
            "Reconnect the output or restore its synchronized publication role.",
        });
      }
    }
  }

  if (subjectCutoutNode) {
    if (subjectCutoutModelPriority.length === 0) {
      diagnostics.push({
        code: "MODEL_NOT_FOUND",
        severity: "error",
        message:
          "Subject cutout requires at least one model in its priority list.",
        nodeId: subjectCutoutNode.id,
        action: "Select a primary subject-cutout model and optional fallbacks.",
      });
    } else if (selectedSubjectCutoutIndex < 0) {
      const installable = subjectCutoutCandidates.find(
        (candidate) => candidate.descriptor && !candidate.descriptor.installed,
      )?.descriptor;
      diagnostics.push({
        code: installable ? "LOCAL_MODEL_DOWNLOAD_REQUIRED" : "MODEL_NOT_FOUND",
        severity: "error",
        message: installable
          ? `${installable.displayName} must be reviewed and installed because no selected subject-cutout fallback is currently runnable.`
          : "None of the selected subject-cutout models is available and runnable.",
        nodeId: subjectCutoutNode.id,
        action: installable
          ? `Review and install ${installable.displayName}, or add a bundled fallback.`
          : "Choose an active background-removal model from the current media catalog.",
      });
    } else if (selectedSubjectCutoutIndex > 0) {
      const selected =
        subjectCutoutCandidates[selectedSubjectCutoutIndex]?.descriptor;
      const skipped = subjectCutoutCandidates
        .slice(0, selectedSubjectCutoutIndex)
        .map(
          (candidate) =>
            candidate.descriptor?.displayName ??
            subjectCutoutModelLabel(candidate.modelId),
        );
      diagnostics.push({
        code: "SUBJECT_CUTOUT_FALLBACK_SELECTED",
        severity: "warning",
        message: `${selected?.displayName ?? "A fallback model"} will run because ${skipped.join(", ")} ${skipped.length === 1 ? "is" : "are"} not currently available.`,
        nodeId: subjectCutoutNode.id,
        action:
          "Reorder the model policy or install the preferred model if this fallback is not intended.",
      });
    }
  }

  if (settings) {
    diagnostics.push(
      ...createModelDiagnostics(
        model,
        settings,
        compiledAt,
        imageTaskNode?.id ?? "generate",
        imageTask?.requiredCapabilities ?? ["text-to-image"],
      ),
    );

    if (
      mediaSvgNeedsImageModel(model?.id, settings) &&
      !resolveMediaSvgImageModel(
        listMediaSvgImageModels(models),
        settings.svgImageModelId,
      )
    ) {
      diagnostics.push({
        code: "MODEL_NOT_READY",
        severity: "error",
        message: settings.svgImageModelId
          ? "The selected image model is unavailable."
          : "Creating an SVG from text needs a local image model.",
        nodeId: imageTaskNode?.id ?? "generate",
        action: settings.svgImageModelId
          ? "Choose another image model."
          : "Install a local image model.",
      });
    }
    if (svgCriticRequested && !svgCriticActive) {
      diagnostics.push({
        code: "SVG_CRITIC_UNAVAILABLE",
        severity: "error",
        message:
          "OpenAI SVG render-feedback repair is available only for remote prompt-to-SVG generation with the quality policy.",
        nodeId: imageTaskNode?.id ?? "generate",
        action:
          "Disable repair or select a remote SVG model with the quality policy.",
      });
    } else if (svgCriticActive && !openAiConfigured) {
      diagnostics.push({
        code: "SVG_CRITIC_UNAVAILABLE",
        severity: "error",
        message:
          "OpenAI SVG render-feedback repair requires a configured OpenAI API key.",
        nodeId: imageTaskNode?.id ?? "generate",
        action: "Configure OpenAI in Settings or disable the repair pass.",
      });
    } else if (svgCriticActive) {
      diagnostics.push({
        code: "REMOTE_EXECUTION_SELECTED",
        severity: "info",
        message:
          "Weak SVG candidates may trigger separate paid OpenAI requests containing the prompt, candidate SVG, and deterministic PNG preview.",
        nodeId: imageTaskNode?.id ?? "generate",
      });
    }

    if (
      model?.target === "remote" &&
      matchesProviderPolicy(model, settings.providerPolicy)
    ) {
      if (
        imageTask?.taskType === "edit" ||
        normalizedSourceAssetIds.length > 0
      ) {
        diagnostics.push({
          code: "REMOTE_ASSET_UPLOAD_SELECTED",
          severity: "info",
          message: `${model.displayName} will receive prompt text and ${normalizedSourceAssetIds.length} disclosed source asset${normalizedSourceAssetIds.length === 1 ? "" : "s"}: ${normalizedSourceAssetIds.join(", ") || "none"}.`,
          nodeId: imageTaskNode?.id ?? "edit",
          action: "Review the exact upload manifest before enqueueing.",
        });
      } else {
        diagnostics.push({
          code: "REMOTE_EXECUTION_SELECTED",
          severity: "info",
          message: `${model.displayName} will receive the prompt and create ${settings.outputCount} remote output${settings.outputCount === 1 ? "" : "s"}.`,
          nodeId: imageTaskNode?.id ?? "generate",
        });
      }
    }

    if (model?.target === "local" && !model.installed) {
      diagnostics.push({
        code: "LOCAL_MODEL_DOWNLOAD_REQUIRED",
        severity: "info",
        message: `${model.displayName} requires a reviewed local model installation.`,
        nodeId: imageTaskNode?.id ?? "generate",
      });
    }

    if (
      settings.transparentBackground &&
      settings.outputFormat !== "svg" &&
      !model?.capabilities.includes("transparent-output")
    ) {
      diagnostics.push({
        code: "TRANSPARENCY_REQUIRES_POSTPROCESS",
        severity: "warning",
        message:
          "Transparency is compiled as an explicit local matting step because the selected image model does not provide native alpha.",
        nodeId: subjectCutoutNode?.id ?? "subject-cutout",
      });
    }
  }

  if (humanReviewNode) {
    diagnostics.push({
      code: "HUMAN_REVIEW_REQUIRED",
      severity: "info",
      message: `The run will pause with up to ${cardinality.generatedCandidates} candidate${cardinality.generatedCandidates === 1 ? "" : "s"}; at most ${cardinality.maxPublishedOutputs} approved output${cardinality.maxPublishedOutputs === 1 ? "" : "s"} may continue. Worker and GPU leases are released while waiting.`,
      nodeId: humanReviewNode.id,
      action:
        "Reviewers can approve or reject candidates without keeping a model loaded.",
    });
  }

  const fingerprint = createMediaFlowFingerprint(flow);
  const hasErrors = diagnostics.some(
    (diagnostic) => diagnostic.severity === "error",
  );
  const outputCount = videoTaskNode
    ? Math.max(
        1,
        effectiveFlow.nodes.filter((node) => node.type === "output.video")
          .length,
      )
    : settings || isLocalUtilityFlow
      ? cardinality.maxPublishedOutputs
      : 0;
  const runtimeBindings = [
    ...(imageTaskNode && imageModel
      ? [
          {
            nodeId: imageTaskNode.id,
            modality: "image" as const,
            requiredCapabilities: imageTask?.requiredCapabilities ?? [
              "text-to-image" as const,
            ],
            model: imageModel,
          },
        ]
      : []),
    ...(videoTaskNode && videoModel
      ? [
          {
            nodeId: videoTaskNode.id,
            modality: "video" as const,
            requiredCapabilities: [
              videoRequiresTerminalConditioning
                ? ("start-end-to-video" as const)
                : videoFrameSources.length === 0 && !videoHasRefMods
                  ? ("text-to-video" as const)
                  : ("image-to-video" as const),
            ],
            model: videoModel,
          },
        ]
      : []),
  ];
  const resolvedRuntimeModels = runtimeBindings.map((binding) => binding.model);
  const privacySummary =
    (videoTaskNode
      ? normalizedVideoFrameAssetIds.length > 0
        ? `${normalizedVideoFrameAssetIds.length} selected keyframe asset${normalizedVideoFrameAssetIds.length === 1 ? " remains" : "s remain"} local for video generation and verified WebM publication.`
        : videoFrameSources.some((source) => source.generated)
          ? "The generated image, alpha cutout, both video endpoint conditions, and generated frames remain local; only immutable outputs are published."
          : "The motion brief remains local; execution stays blocked until first and last frames are connected."
      : isLocalUtilityFlow
        ? `${normalizedSourceAssetIds.length} source asset${normalizedSourceAssetIds.length === 1 ? "" : "s"} ${normalizedSourceAssetIds.length === 1 ? "remains" : "remain"} on this device for local image operations.`
        : model &&
            (imageTask?.taskType === "edit" ||
              normalizedSourceAssetIds.length > 0)
          ? model.target === "remote"
            ? `Prompt text and ${normalizedSourceAssetIds.length} disclosed source asset${normalizedSourceAssetIds.length === 1 ? "" : "s"} are sent to ${model.displayName}.`
            : `Prompt text and ${normalizedSourceAssetIds.length} source asset${normalizedSourceAssetIds.length === 1 ? "" : "s"} remain on this device.`
          : (model?.privacySummary ??
            "Execution privacy is unresolved until a model is selected.")) +
    (svgCriticActive
      ? " Shortlisted weak candidates may also send the prompt, candidate SVG, and deterministic renders to OpenAI for up to two separately billed, audited repair-and-verification requests per candidate."
      : "");

  return {
    schemaVersion: 1,
    id: `${flow.id}:${fingerprint.slice("sha256:".length, 18)}`,
    flowId: flow.id,
    flowFingerprint: fingerprint,
    status: hasErrors ? "blocked" : "ready",
    compiledAt,
    model,
    runtimeBindings,
    addons: resolvedAddons.addons,
    steps: createExecutionSteps(
      effectiveFlow,
      imageModel,
      videoModel,
      models,
      resolvedAddons.addons.length > 0,
    ),
    diagnostics,
    preflight: {
      target: model?.target ?? (isLocalUtilityFlow ? "local" : null),
      modelId: model?.id ?? null,
      modelLabel:
        (resolvedRuntimeModels.length > 1
          ? resolvedRuntimeModels
              .map((candidate) => candidate.displayName)
              .join(" → ")
          : model?.displayName) ??
        (isLocalUtilityFlow ? "Built-in media utilities" : "Unresolved model"),
      requiresRemoteRequest: resolvedRuntimeModels.some(
        (candidate) => candidate.target === "remote",
      ),
      requiresModelDownload:
        resolvedRuntimeModels.some(
          (candidate) => candidate.target === "local" && !candidate.installed,
        ) || Boolean(subjectCutoutModel && !subjectCutoutModel.installed),
      requiresHumanReview: cardinality.requiresHumanReview,
      remoteUploadAssetIds:
        model?.target === "remote" && normalizedSourceAssetIds.length > 0
          ? normalizedSourceAssetIds
          : [],
      generatedCandidates: cardinality.generatedCandidates,
      estimatedOutputs: outputCount,
      estimatedVramGb:
        resolvedRuntimeModels.length > 0
          ? Math.max(
              ...resolvedRuntimeModels.map(
                (candidate) => candidate.minVramGb ?? 0,
              ),
            ) || null
          : null,
      estimatedDownloadGb:
        resolvedRuntimeModels.reduce(
          (total, candidate) =>
            total +
            (candidate.target === "local" && !candidate.installed
              ? (candidate.expectedDownloadGb ?? 0)
              : 0),
          0,
        ) +
          (subjectCutoutModel &&
          subjectCutoutModel.id !== model?.id &&
          !subjectCutoutModel.installed
            ? (subjectCutoutModel.expectedDownloadGb ?? 0)
            : 0) || null,
      costHint:
        model?.costHint ??
        (isLocalUtilityFlow
          ? "No provider charge; uses local CPU and disk resources."
          : "Cost unavailable until a model is selected."),
      privacySummary,
    },
  };
};
import { isActiveRefMod, readRefMods } from "./refmods.js";
