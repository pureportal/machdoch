import { describe, expect, it } from "vitest";
import { createMediaModelCatalog } from "./catalog.js";
import { compileMediaFlow } from "./compiler.js";
import type { MediaModelDescriptor } from "./contracts.js";
import { validateMediaFlowDocument } from "./node-registry.js";
import {
  createMediaVideoEditFlow,
  type MediaVideoChange,
} from "./video-edit.js";
import {
  VIDEO_CUTOUT_MODEL_ID,
  VIDEO_EDIT_MODEL_ID,
} from "./video-tool-models.js";

const createdAt = "2026-12-26T00:00:00Z";
const draft = (change: MediaVideoChange) =>
  createMediaVideoEditFlow({
    asset: { id: "asset:source", kind: "video" },
    change,
    id: "video-edit",
    createdAt,
  });
const edit = (
  referenceAssetId: string | null = null,
  prompt = "Make it snow",
) => draft({ kind: "edit", prompt, referenceAssetId, seed: 7 });
const cutout = () => draft({ kind: "remove-background" });

const catalog = createMediaModelCatalog({ isOpenAiConfigured: false });
const installed = catalog.map(
  (model): MediaModelDescriptor =>
    [VIDEO_CUTOUT_MODEL_ID, VIDEO_EDIT_MODEL_ID].includes(model.id)
      ? {
          ...model,
          installed: true,
          installationStatus: "installed",
          runtimeReadiness: "ready",
        }
      : model,
);
const errors = (
  flow: ReturnType<typeof draft>,
  models: MediaModelDescriptor[],
) =>
  compileMediaFlow({ flow, models, compiledAt: createdAt })
    .diagnostics.filter((item) => item.severity === "error")
    .map((item) => item.message);

describe("video editing workflows", () => {
  it.each([
    ["an instruction", edit(), "edit-video", "opaque"],
    ["a reference image", edit("asset:reference"), "edit-video", "opaque"],
    ["background removal", cutout(), "remove-video-background", "transparent"],
  ])("compiles %s on this device", (_name, flow, step, role) => {
    expect(validateMediaFlowDocument(flow)).toEqual([]);
    expect(errors(flow, installed)).toEqual([]);
    const plan = compileMediaFlow({
      flow,
      models: installed,
      compiledAt: createdAt,
    });
    expect(plan.status).toBe("ready");
    expect(plan.steps.some((item) => item.kind === step)).toBe(true);
    expect(plan.runtimeBindings).toEqual([]);
    expect(
      flow.nodes.find((node) => node.type === "output.video")?.config.role,
    ).toBe(role);
  });

  it("connects the reference image to the edit", () => {
    expect(edit("asset:reference").edges).toContainEqual(
      expect.objectContaining({
        fromNodeId: "reference",
        toNodeId: "change",
        toPortId: "reference",
      }),
    );
  });

  it.each([
    [edit(), "Download Kiwi-Edit 5B in Edit video."],
    [cutout(), "Download BEN3 in Edit video."],
  ])("blocks a run until its model is downloaded", (flow, message) => {
    expect(errors(flow, catalog)).toEqual([message]);
  });

  it("requires an instruction", () => {
    expect(errors(edit(null, " "), installed)).toContain("Enter a prompt.");
  });

  it("rejects images", () => {
    expect(() =>
      createMediaVideoEditFlow({
        asset: { id: "asset:source", kind: "image" },
        change: { kind: "remove-background" },
        id: "video-edit",
        createdAt,
      }),
    ).toThrow("Choose a video.");
  });
});
