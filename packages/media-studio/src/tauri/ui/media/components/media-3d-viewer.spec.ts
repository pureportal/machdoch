// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { MediaAssetRecord } from "../../../../core/media/contracts.js";
import { TooltipProvider } from "../../components/ui/tooltip";
import { Media3dViewer } from "./media-3d-viewer";

const readMediaMesh = vi.hoisted(() => vi.fn(async () => new ArrayBuffer(0)));
const dispose = vi.hoisted(() => vi.fn());

vi.mock("../media-runtime", () => ({
  readMediaMesh,
  readMediaSplat: vi.fn(),
}));
vi.mock("./media-visual-preview", () => ({ MediaAssetPreview: () => null }));
vi.mock("./media-mesh-scene", () => ({
  createMediaMeshScene: () => ({
    resetView: () => undefined,
    setAutoRotate: () => undefined,
    dispose,
  }),
}));

afterEach(cleanup);

it("keeps the open object when the library refreshes", async () => {
  const asset = { id: "mesh-1", kind: "mesh" } as MediaAssetRecord;
  const viewer = (value: MediaAssetRecord) =>
    createElement(
      TooltipProvider,
      null,
      createElement(Media3dViewer, { asset: value }),
    );
  const view = render(viewer(asset));
  await act(async () => undefined);
  view.rerender(viewer({ ...asset }));
  await act(async () => undefined);
  expect(readMediaMesh).toHaveBeenCalledTimes(1);
  expect(dispose).not.toHaveBeenCalled();

  view.rerender(viewer({ ...asset, id: "mesh-2" }));
  await act(async () => undefined);
  expect(readMediaMesh).toHaveBeenLastCalledWith("mesh-2");
  view.unmount();
});
