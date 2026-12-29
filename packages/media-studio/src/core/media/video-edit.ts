import type {
  MediaAssetRecord,
  MediaFlow,
  MediaFlowNode,
} from "./contracts.js";
import {
  createDefaultMediaNodeConfig,
  getMediaNodeDefinition,
} from "./node-registry.js";

export type MediaVideoChange =
  | { kind: "remove-background" }
  | {
      kind: "edit";
      prompt: string;
      referenceAssetId: string | null;
      seed: number;
    };

export function createMediaVideoEditFlow(input: {
  asset: Pick<MediaAssetRecord, "id" | "kind">;
  change: MediaVideoChange;
  id: string;
  createdAt: string;
}): MediaFlow {
  if (input.asset.kind !== "video") throw new Error("Choose a video.");
  const { change } = input;
  const node = (
    id: string,
    type: MediaFlowNode["type"],
    config: Record<string, unknown> = {},
  ): MediaFlowNode => ({
    id,
    type,
    version: 1,
    label: getMediaNodeDefinition(type)!.displayName,
    layer: getMediaNodeDefinition(type)!.layer,
    config: { ...createDefaultMediaNodeConfig(type), ...config },
  });
  const edge = (
    fromNodeId: string,
    fromPortId: string,
    toNodeId: string,
    toPortId: string,
  ): MediaFlow["edges"][number] => ({
    id: `${fromNodeId}-${toNodeId}`,
    fromNodeId,
    fromPortId,
    toNodeId,
    toPortId,
  });
  const nodes = [node("source", "source.video", { assetId: input.asset.id })];
  const edges = [
    edge("source", "video", "change", "video"),
    edge("change", "video", "output", "video"),
  ];
  if (change.kind === "edit") {
    nodes.push(
      node("prompt", "source.prompt", { prompt: change.prompt }),
      node("change", "operation.edit-video", { seed: change.seed }),
    );
    edges.push(edge("prompt", "prompt", "change", "prompt"));
    if (change.referenceAssetId) {
      nodes.push(
        node("reference", "source.image", { assetId: change.referenceAssetId }),
      );
      edges.push(edge("reference", "image", "change", "reference"));
    }
  } else {
    nodes.push(node("change", "operation.video-cutout"));
  }
  nodes.push(
    node("output", "output.video", {
      role: change.kind === "edit" ? "opaque" : "transparent",
    }),
  );
  return {
    schemaVersion: 1,
    id: input.id,
    name: change.kind === "edit" ? "Edit video" : "Remove video background",
    description: "",
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    variables: [],
    variableBindings: {},
    presets: [],
    activePresetId: null,
    nodes,
    edges,
  };
}
