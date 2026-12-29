// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMediaModelCatalog } from "../../../../core/media/catalog.js";
import type {
  MediaAssetRecord,
  MediaFlow,
  MediaModelDescriptor,
} from "../../../../core/media/contracts.js";
import {
  VIDEO_CUTOUT_MODEL_ID,
  VIDEO_EDIT_MODEL_ID,
} from "../../../../core/media/video-tool-models.js";
import type { MediaGenerationQueueJob } from "../media-generation-queue";
import { MediaVideoEditView } from "./media-video-edit-view";

vi.mock("./media-comparison-preview", () => ({
  MediaSourcePreview: () => createElement("p", null, "Source preview"),
  MediaResultPreview: ({ asset }: { asset: MediaAssetRecord }) =>
    createElement("p", null, `Result ${asset.id}`),
}));
vi.mock("./media-asset-browser", () => ({
  MediaAssetBrowser: ({
    assets,
    onSelect,
  }: {
    assets: readonly MediaAssetRecord[];
    onSelect: (asset: MediaAssetRecord) => void;
  }) =>
    assets.map((asset) =>
      createElement(
        "button",
        { key: asset.id, type: "button", onClick: () => onSelect(asset) },
        `Choose ${asset.id}`,
      ),
    ),
}));

const createAsset = (
  id: string,
  kind: "image" | "video",
  overrides: Partial<MediaAssetRecord> = {},
): MediaAssetRecord => ({
  id,
  runId: "run:import",
  digest: "0".repeat(64),
  kind,
  mimeType: kind === "video" ? "video/webm" : "image/png",
  byteSize: 1_024,
  width: 1_280,
  height: 720,
  createdAt: "2026-12-26T00:00:00.000Z",
  outputIndex: 0,
  fixture: false,
  operation: { kind: "local-import" },
  sourceAssetIds: [],
  tags: [],
  ...overrides,
});

const installed = createMediaModelCatalog({ isOpenAiConfigured: false }).map(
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
const video = createAsset("video", "video");
const picture = createAsset("picture", "image");

type Props = ComponentProps<typeof MediaVideoEditView>;

const renderView = (overrides: Partial<Props> = {}) => {
  const onRun = vi.fn(async (_flow: MediaFlow) => "run:edit");
  const props: Props = {
    assets: [video, picture],
    models: installed,
    selectedAssetId: video.id,
    onSelectAsset: vi.fn(),
    runtimeReady: true,
    onRun,
    jobs: [],
    onCancel: vi.fn(),
    onImport: vi.fn(async () => null),
    onModelInstalled: vi.fn(async () => undefined),
    onOpenActivity: vi.fn(),
    ...overrides,
  };
  const view = render(createElement(MediaVideoEditView, props));
  return {
    onRun,
    update: (next: Partial<Props>) =>
      view.rerender(createElement(MediaVideoEditView, { ...props, ...next })),
  };
};

const createJob = (
  overrides: Partial<MediaGenerationQueueJob>,
): MediaGenerationQueueJob => ({
  id: "run:edit",
  runId: "run:edit",
  status: "completed",
  label: "Edit video",
  submittedAt: "2026-12-26T00:00:00.000Z",
  startedAt: null,
  completedAt: null,
  progress: 1,
  currentStep: "Edit video",
  recipe: {
    modelLabel: "Kiwi-Edit 5B",
    prompt: "Make it snow",
    target: "video",
  } as MediaGenerationQueueJob["recipe"],
  assets: [],
  error: null,
  failure: null,
  runDetail: null,
  ...overrides,
});

const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const nodeConfig = (flow: MediaFlow, type: string) =>
  flow.nodes.find((node) => node.type === type)?.config;

describe("MediaVideoEditView", () => {
  afterEach(cleanup);

  it("edits a video with an instruction and a reference image", async () => {
    const { onRun } = renderView();
    expect(button("Edit video").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: " Make it snow " },
    });
    fireEvent.click(button("Choose reference image"));
    fireEvent.click(button("Choose picture"));
    fireEvent.click(button("Edit video"));

    await waitFor(() => expect(onRun).toHaveBeenCalledOnce());
    const flow = onRun.mock.calls[0]![0];
    expect(nodeConfig(flow, "operation.edit-video")).toBeDefined();
    const document = JSON.stringify(flow);
    expect(document).toContain('"Make it snow"');
    expect(document).toContain(`"${picture.id}"`);
  });

  it("removes the background without an instruction", async () => {
    const { onRun } = renderView({ runtimeReady: false });
    fireEvent.click(screen.getByRole("radio", { name: "Remove background" }));
    expect(screen.queryByLabelText("Instruction")).toBeNull();
    fireEvent.click(button("Remove background"));

    await waitFor(() => expect(onRun).toHaveBeenCalledOnce());
    expect(
      nodeConfig(onRun.mock.calls[0]![0], "operation.video-cutout"),
    ).toBeDefined();
  });

  it("offers the download of a missing model", () => {
    const { onRun } = renderView({
      models: createMediaModelCatalog({ isOpenAiConfigured: false }),
    });
    expect(
      screen.getByRole("button", { name: /^Download Kiwi-Edit 5B/u }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit video" })).toBeNull();
    expect(onRun).not.toHaveBeenCalled();
  });

  it("shows only the final video, then the reason when a run fails", async () => {
    const { onRun, update } = renderView();
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Make it snow" },
    });
    fireEvent.click(button("Edit video"));
    await waitFor(() => expect(onRun).toHaveBeenCalledOnce());

    const output = (id: string, finalOutput: boolean) =>
      createAsset(id, "video", {
        operation: {
          kind: "workflow",
          sourceNodeId: id,
          iteration: 0,
          details: { finalOutput },
        },
      });
    update({
      jobs: [
        createJob({ assets: [output("step", false), output("final", true)] }),
      ],
    });
    expect(await screen.findByText("Result final")).toBeTruthy();
    expect(screen.queryByText("Result step")).toBeNull();

    update({
      jobs: [createJob({ status: "failed", error: "Trim the video." })],
    });
    expect(screen.getByText("Trim the video.")).toBeTruthy();
    expect(button("Edit video").disabled).toBe(false);
  });
});
