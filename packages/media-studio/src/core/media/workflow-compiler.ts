import { createMediaFlowFingerprint } from "./canonicalize.js";
import {
  createDefaultMediaNodeConfig,
  orderMediaFlowNodes,
  validateMediaFlowDocument,
} from "./node-registry.js";
import { isMediaModelReady } from "./model-readiness.js";
import { resolveMediaFlowVariables } from "./variables.js";
import { VIDEO_TOOL_MODEL_IDS } from "./video-tool-models.js";
import type {
  MediaCompiledPlan,
  MediaCompilerDiagnostic,
  MediaFlow,
  MediaFlowNode,
  MediaExecutionStep,
  MediaModelDescriptor,
  MediaModelAddonDescriptor,
} from "./contracts.js";

export const requiresWorkflowCompilation = (flow: MediaFlow): boolean =>
  flow.nodes.some((node) =>
    [
      "task.generate-prompt",
      "operation.segment",
      "operation.visual-check",
      "operation.prepare-mask",
      "operation.upscale",
      "operation.upscale-video",
      "operation.video-cutout",
      "operation.edit-video",
      "operation.canny",
      "operation.image-mask",
      "operation.mask-composite",
      "operation.depth-map",
      "operation.controlnet",
      "control.repeat",
      "source.audio",
      "source.video",
      "operation.video-sequence",
      "operation.video-audio",
      "operation.lip-sync",
    ].includes(node.type),
  ) ||
  flow.nodes.filter((node) => node.type === "task.generate-video").length > 1 ||
  (flow.nodes.some((node) => node.type === "task.generate-audio") &&
    flow.nodes.some(
      (node) =>
        !["source.prompt", "task.generate-audio", "output.audio"].includes(
          node.type,
        ),
    )) ||
  (flow.nodes.some((node) => node.type === "task.generate-splat") &&
    (flow.nodes.filter((node) => node.type === "task.generate-splat").length > 1 ||
      flow.nodes.some(
        (node) =>
          !["source.image", "task.generate-splat", "output.splat"].includes(
            node.type,
          ),
      ))) ||
  (flow.nodes.some((node) => node.type === "task.generate-mesh") &&
    (flow.nodes.filter((node) => node.type === "task.generate-mesh").length > 1 ||
      flow.nodes.some(
        (node) =>
          !["source.image", "task.generate-mesh", "output.mesh"].includes(
            node.type,
          ),
      ))) ||
  flow.nodes.filter((node) =>
    ["task.generate-image", "task.edit-image"].includes(node.type),
  ).length > 1 ||
  flow.nodes.filter((node) => node.type === "source.prompt").length > 1 ||
  flow.edges.some(
    (edge) =>
      edge.toPortId === "image" &&
      flow.nodes.some(
        (node) =>
          node.id === edge.toNodeId &&
          ["task.generate-image", "task.edit-image"].includes(node.type),
      ) &&
      flow.nodes.some(
        (node) => node.id === edge.fromNodeId && node.type !== "source.image",
      ),
  );

export const isConnectedMediaFlow = (flow: MediaFlow): boolean =>
  requiresWorkflowCompilation(flow) ||
  flow.nodes.some((node) => ["control.quality-gate", "source.image-layout"].includes(node.type));

export const WORKFLOW_EXECUTABLE_TYPES = new Set([
  "source.prompt",
  "source.image-layout",
  "source.image",
  "source.audio",
  "source.video",
  "source.seed",
  "task.generate-prompt",
  "task.generate-image",
  "task.edit-image",
  "task.generate-video",
  "task.generate-audio",
  "task.generate-splat",
  "task.generate-mesh",
  "operation.video-sequence",
  "operation.video-audio",
  "operation.lip-sync",
  "operation.segment",
  "operation.visual-check",
  "operation.prepare-mask",
  "operation.upscale",
  "operation.upscale-video",
  "operation.video-cutout",
  "operation.edit-video",
  "operation.canny",
  "operation.image-mask",
  "operation.mask-composite",
  "operation.depth-map",
  "operation.controlnet",
  "operation.crop",
  "operation.resize",
  "operation.color-adjust",
  "operation.sharpen",
  "operation.subject-cutout",
  "operation.quality-analyze",
  "control.quality-gate",
  "control.repeat",
  "output.asset",
  "output.video",
  "output.audio",
  "output.splat",
  "output.mesh",
]);

const workflowOutputPort = (outputType: MediaFlowNode["type"]): string =>
  outputType === "output.video"
    ? "video"
    : outputType === "output.audio"
      ? "audio"
      : outputType === "output.splat"
        ? "splat"
        : outputType === "output.mesh"
          ? "mesh"
          : "image";

export function workflowTaskFlow(
  flow: MediaFlow,
  task: MediaFlowNode,
): MediaFlow {
  const inputs = flow.edges.filter(
    (edge) =>
      edge.toNodeId === task.id &&
      !["mask", "controlnet"].includes(edge.toPortId),
  );
  const nodes: MediaFlowNode[] = [];
  const edges: MediaFlow["edges"] = [];
  const sourceIds = new Map<string, string>();
  for (const [index, edge] of inputs.entries()) {
    const source = flow.nodes.find((node) => node.id === edge.fromNodeId);
    const type =
      edge.toPortId === "prompt"
        ? "source.prompt"
        : edge.toPortId === "layout"
          ? "source.image-layout"
        : edge.toPortId === "seed"
          ? "source.seed"
          : "source.image";
    const sourceKey = JSON.stringify([edge.fromNodeId, edge.fromPortId]);
    let id = sourceIds.get(sourceKey);
    if (id === undefined) {
      id = `workflow-input-${index}`;
      if (id === task.id) id += "-source";
      sourceIds.set(sourceKey, id);
      const config = {
        ...createDefaultMediaNodeConfig(type),
        ...(source?.type === type ? structuredClone(source.config) : {}),
      };
      if (source?.type !== type) {
        if (type === "source.prompt") config.prompt = "Workflow prompt";
        if (type === "source.image")
          config.assetId = `workflow-input:${edge.fromNodeId}:${edge.fromPortId}`;
      }
      nodes.push({
        id,
        type,
        version: 1,
        label: source?.label ?? "Input",
        layer: "source",
        config,
      });
    }
    edges.push({
      ...edge,
      id: `workflow-edge-${index}`,
      fromNodeId: id,
      fromPortId:
        type === "source.prompt"
          ? "prompt"
          : type === "source.image-layout"
            ? "layout"
          : type === "source.seed"
            ? "seed"
            : "image",
    });
  }
  const outputType =
    task.type === "task.generate-video"
      ? "output.video"
      : task.type === "task.generate-audio"
        ? "output.audio"
        : task.type === "task.generate-splat"
          ? "output.splat"
          : task.type === "task.generate-mesh"
            ? "output.mesh"
            : "output.asset";
  if (
    task.type === "task.generate-video" &&
    !edges.some((edge) => edge.toPortId === "last-frame")
  ) {
    const first = edges.find((edge) => edge.toPortId === "first-frame");
    if (first)
      edges.push({
        ...first,
        id: "workflow-terminal-frame",
        toPortId: "last-frame",
      });
  }
  let outputId = "workflow-output";
  while (outputId === task.id || nodes.some((node) => node.id === outputId))
    outputId += "-asset";
  nodes.push(structuredClone(task), {
    id: outputId,
    type: outputType,
    label: "Output",
    version: 1,
    layer: "output",
    config: {
      ...createDefaultMediaNodeConfig(outputType),
      ...(outputType === "output.video"
        ? { role: task.config.transparentBackground ? "transparent" : "opaque" }
        : {}),
    },
  });
  edges.push({
    id: "workflow-output",
    fromNodeId: task.id,
    fromPortId: workflowOutputPort(outputType),
    toNodeId: outputId,
    toPortId: workflowOutputPort(outputType),
  });
  return { ...flow, nodes, edges };
}

interface CompileInput {
  flow: MediaFlow;
  models: readonly MediaModelDescriptor[];
  addons?: readonly MediaModelAddonDescriptor[];
  compiledAt: string;
}

export function compileConnectedMediaFlow(
  input: CompileInput,
  compileTask: (input: CompileInput) => MediaCompiledPlan,
): MediaCompiledPlan {
  const { flow, compiledAt } = input;
  const resolved = resolveMediaFlowVariables(flow);
  const effective = resolved.flow;
  const fingerprint = createMediaFlowFingerprint(flow);
  const diagnostics: MediaCompilerDiagnostic[] = [];
  const error = (nodeId: string, message: string) =>
    diagnostics.push({
      code: "NODE_SCHEMA_INVALID",
      severity: "error",
      nodeId,
      message,
    });
  for (const issue of resolved.issues) error(issue.nodeId ?? "", issue.message);
  for (const issue of validateMediaFlowDocument(effective))
    error(issue.nodeId, issue.message);
  const bindings: MediaCompiledPlan["runtimeBindings"] = [];
  const resolvedAddons: MediaCompiledPlan["addons"] = [];
  const steps: MediaExecutionStep[] = [];
  const loop = effective.nodes.find((node) => node.type === "control.repeat");
  const descendants = new Set<string>();
  if (loop) {
    const start = String(loop.config.startNodeId);
    const candidate = effective.nodes.find((node) => node.id === start);
    if (
      !candidate ||
      ![
        "task.generate-image",
        "task.edit-image",
        "task.generate-prompt",
        "operation.resize",
        "operation.upscale",
      ].includes(candidate.type)
    )
      error(loop.id, "Choose the first step to repeat.");
    if (
      loop.config.inputMode === "previous" &&
      candidate?.type !== "task.edit-image"
    )
      error(
        loop.id,
        "Choose an Edit image step to refine its previous result.",
      );
    descendants.add(start);
    for (let count = 0; count < effective.nodes.length; count++)
      for (const edge of effective.edges)
        if (descendants.has(edge.fromNodeId)) descendants.add(edge.toNodeId);
    if (
      !effective.nodes.some(
        (node) =>
          node.type === "control.quality-gate" &&
          node.config.onFailure === "repeat" &&
          descendants.has(node.id),
      )
    )
      error(
        loop.id,
        "Connect a quality gate after the repeated step and choose Repeat loop.",
      );
    const ungated = new Set([start]);
    const gates = new Set(
      effective.nodes
        .filter(
          (node) =>
            node.type === "control.quality-gate" &&
            node.config.onFailure === "repeat",
        )
        .map((node) => node.id),
    );
    for (let count = 0; count < effective.nodes.length; count++)
      for (const edge of effective.edges)
        if (ungated.has(edge.fromNodeId) && !gates.has(edge.fromNodeId))
          ungated.add(edge.toNodeId);
    if (
      effective.nodes.some(
        (node) => node.type.startsWith("output.") && ungated.has(node.id),
      )
    )
      error(loop.id, "Connect repeated outputs through the retry gate.");
  }
  for (const node of orderMediaFlowNodes(effective)) {
    if (!WORKFLOW_EXECUTABLE_TYPES.has(node.type))
      error(node.id, `${node.label} cannot run in a connected workflow.`);
    if (
      [
        "task.generate-image",
        "task.edit-image",
        "task.generate-video",
        "task.generate-audio",
        "task.generate-splat",
        "task.generate-mesh",
      ].includes(node.type)
    ) {
      const connectedMask = effective.edges.some(
        (edge) => edge.toNodeId === node.id && edge.toPortId === "mask",
      );
      if (connectedMask) {
        if (node.config.outputFormat !== "png")
          error(node.id, "Choose PNG to preserve pixels outside the mask.");
        if (node.config.transparentBackground === true)
          error(node.id, "Turn off background removal when using a mask.");
        if (node.config.editMask != null)
          error(
            node.id,
            "Remove the painted selection before connecting a mask.",
          );
      }
      if (node.config.outputFormat === "svg")
        error(node.id, "Choose a raster image format for this workflow.");
      if (
        node.config.outputCount !== undefined &&
        node.config.outputCount !== 1
      )
        error(node.id, "Set variants to one per workflow attempt.");
      const hasControlnet = effective.edges.some(
        (edge) => edge.toNodeId === node.id && edge.toPortId === "controlnet",
      );
      if (
        hasControlnet &&
        effective.edges.some(
          (edge) =>
            edge.toNodeId === node.id &&
            edge.toPortId === "image" &&
            effective.nodes.some(
              (source) =>
                source.id === edge.fromNodeId &&
                source.config.referenceRole === "pose",
            ),
        )
      )
        error(node.id, "Use one ControlNet input per image generation.");
      const taskPlan = compileTask({
        ...input,
        models: input.models.filter(
          (model) =>
            (!hasControlnet ||
              (model.providerId === "local-diffusers" &&
                model.architecture === "stable-diffusion-1")) &&
            (!connectedMask ||
              model.capabilities.includes("masked-image-edit")),
        ),
        flow: workflowTaskFlow(effective, node),
      });
      diagnostics.push(
        ...taskPlan.diagnostics.map((item) => ({ ...item, nodeId: node.id })),
      );
      resolvedAddons.push(...taskPlan.addons);
      const binding = taskPlan.runtimeBindings?.find(
        (item) => item.nodeId === node.id,
      );
      if (binding) {
        bindings.push(binding);
        if (
          effective.edges.some(
            (edge) =>
              edge.toNodeId === node.id && edge.toPortId === "controlnet",
          ) &&
          (binding.model.providerId !== "local-diffusers" ||
            binding.model.architecture !== "stable-diffusion-1")
        )
          error(
            node.id,
            "Choose an SD1.5 model for Canny or Depth ControlNet.",
          );
        if (binding.model.target !== "local")
          error(node.id, "Choose a local model for connected workflows.");
        if (
          connectedMask &&
          !binding.model.capabilities.includes("masked-image-edit")
        )
          error(
            node.id,
            "Choose a model that supports masked edits, such as FLUX.2 klein.",
          );
      }
      steps.push(
        ...taskPlan.steps.filter((step) => step.sourceNodeId === node.id),
      );
    } else {
      const kinds: Partial<
        Record<MediaFlowNode["type"], MediaExecutionStep["kind"]>
      > = {
        "source.prompt": "normalize-prompt",
        "source.image-layout": "resolve-layout",
        "source.image": "resolve-asset",
        "source.audio": "resolve-asset",
        "source.video": "resolve-asset",
        "operation.video-sequence": "sequence-video",
        "operation.video-audio": "set-video-audio",
        "operation.lip-sync": "lip-sync-video",
        "source.seed": "resolve-seed",
        "task.generate-prompt": "generate-prompt",
        "operation.segment": "segment-image",
        "operation.prepare-mask": "prepare-mask",
        "operation.visual-check": "check-image",
        "operation.upscale": "upscale-image",
        "operation.upscale-video": "upscale-video",
        "operation.video-cutout": "remove-video-background",
        "operation.edit-video": "edit-video",
        "operation.canny": "prepare-control-image",
        "operation.image-mask": "prepare-mask",
        "operation.mask-composite": "prepare-mask",
        "operation.depth-map": "prepare-control-image",
        "operation.controlnet": "apply-controlnet",
        "operation.crop": "crop-image",
        "operation.resize": "resize-image",
        "operation.color-adjust": "adjust-color",
        "operation.sharpen": "sharpen-image",
        "operation.subject-cutout": "cutout-subject",
        "operation.quality-analyze": "analyze-quality",
        "control.quality-gate": "evaluate-gate",
        "control.repeat": "repeat-flow",
        "output.asset": "ingest-asset",
        "output.audio": "ingest-asset",
        "output.splat": "ingest-asset",
        "output.mesh": "ingest-asset",
        "output.video": "ingest-asset",
      };
      const kind = kinds[node.type];
      if (kind)
        steps.push({
          id: `${node.id}:${kind}`,
          sourceNodeId: node.id,
          kind,
          label: node.label,
          target: "local",
          cacheable: false,
        });
    }
    if (
      [
        "task.generate-prompt",
        "operation.segment",
        "operation.visual-check",
        "operation.upscale",
        "operation.upscale-video",
        "operation.lip-sync",
      ].includes(node.type) &&
      !String(node.config.modelPath ?? "").trim()
    )
      error(node.id, `Choose a model for ${node.label}.`);
    const videoToolModelId = VIDEO_TOOL_MODEL_IDS[node.type];
    if (videoToolModelId) {
      const tool = input.models.find((item) => item.id === videoToolModelId);
      if (!tool || !isMediaModelReady(tool))
        error(node.id, `Download ${tool?.displayName ?? "the model"} in Edit video.`);
    }
    if (node.type === "operation.visual-check") {
      if (
        effective.edges.some(
          (edge) => edge.toNodeId === node.id && edge.toPortId === "mask",
        ) &&
        !effective.edges.some(
          (edge) => edge.toNodeId === node.id && edge.toPortId === "reference",
        )
      )
        error(node.id, "Connect the mask's original image as the reference.");
      const criteria = String(node.config.criteria ?? "")
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean);
      if (
        criteria.length < 1 ||
        criteria.length > 8 ||
        criteria.some((line) => line.length > 500)
      )
        error(
          node.id,
          "Enter one to eight visual criteria, one per line (up to 500 characters each).",
        );
    }
    if (node.type === "operation.prepare-mask") {
      const connected = effective.edges.some(
        (edge) => edge.toNodeId === node.id && edge.toPortId === "mask",
      );
      if (!connected && node.config.editMask == null)
        error(node.id, "Paint a selection or connect a mask.");
      if (connected && node.config.editMask != null)
        error(
          node.id,
          "Remove the painted selection before connecting a mask.",
        );
    }
    if (
      ["task.generate-prompt", "operation.edit-video"].includes(node.type) &&
      effective.edges.some(
        (edge) =>
          edge.toNodeId === node.id &&
          edge.toPortId === "prompt" &&
          effective.nodes.some(
            (source) =>
              source.id === edge.fromNodeId &&
              source.type === "source.prompt" &&
              !String(source.config.prompt ?? "").trim(),
          ),
      )
    )
      error(node.id, "Enter a prompt.");
    if (
      node.type === "operation.segment" &&
      !String(node.config.query ?? "").trim()
    )
      error(node.id, "Enter the object to select.");
    if (
      ["source.image", "source.audio", "source.video"].includes(node.type) &&
      !String(node.config.assetId ?? "").trim()
    )
      error(node.id, `Choose a ${node.type.slice(7)} asset.`);
    if (
      (node.type === "operation.quality-analyze" ||
        node.type === "control.quality-gate") &&
      node.config.profile !== "technical-image-baseline"
    )
      error(node.id, "Choose the Technical image checks profile.");
    if (node.type === "control.quality-gate") {
      if (
        node.config.onFailure === "repeat" &&
        (!loop || !descendants.has(node.id))
      )
        error(node.id, "Add a refinement loop that starts before this gate.");
      if (node.config.onUnknown === "human-review")
        error(node.id, "Choose Stop or Continue for an inconclusive check.");
      const report = effective.edges.find(
        (edge) => edge.toNodeId === node.id && edge.toPortId === "report",
      );
      const analyzed = effective.edges.find(
        (edge) =>
          edge.toNodeId === report?.fromNodeId && edge.toPortId === "image",
      );
      const image = effective.edges.find(
        (edge) => edge.toNodeId === node.id && edge.toPortId === "image",
      );
      if (
        analyzed?.fromNodeId !== image?.fromNodeId ||
        analyzed?.fromPortId !== image?.fromPortId
      )
        error(node.id, "Connect the analyzed image to this gate.");
    }
  }
  if (!effective.nodes.some((node) => node.type.startsWith("output.")))
    error("", "Add an output.");
  const model = bindings[0]?.model ?? null;
  return {
    schemaVersion: 1,
    id: `${flow.id}:${fingerprint.slice(7, 18)}`,
    flowId: flow.id,
    flowFingerprint: fingerprint,
    compiledAt,
    status: diagnostics.some((item) => item.severity === "error")
      ? "blocked"
      : "ready",
    model,
    runtimeBindings: bindings,
    addons: resolvedAddons,
    steps,
    diagnostics,
    preflight: {
      target: "local",
      modelId: model?.id ?? null,
      modelLabel:
        bindings.map((item) => item.model.displayName).join(" → ") ||
        "Local workflow",
      requiresRemoteRequest: false,
      requiresModelDownload: false,
      requiresHumanReview: false,
      remoteUploadAssetIds: [],
      generatedCandidates: Number(loop?.config.maxIterations ?? 1),
      estimatedOutputs: effective.nodes.filter((node) =>
        node.type.startsWith("output."),
      ).length,
      estimatedVramGb:
        Math.max(0, ...bindings.map((item) => item.model.minVramGb ?? 0)) ||
        null,
      estimatedDownloadGb: null,
      costHint: "",
      privacySummary: "Runs on this device.",
    },
  };
}
