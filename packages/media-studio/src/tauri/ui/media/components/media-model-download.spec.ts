// @vitest-environment jsdom

import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPreviewInstallPlan, LOCAL_FLUX_MODEL_ID } from "../../../../core/media/model-install.js";
import type { MediaModelDownload as MediaModelDownloadStatus } from "../../../../core/media/contracts.js";
import { MediaModelDownload } from "./media-model-download";

const runtime = vi.hoisted(() => ({
  plan: vi.fn(),
  start: vi.fn(),
  cancel: vi.fn(),
  list: vi.fn(),
}));
vi.mock("../media-runtime", () => ({
  planMediaModelInstall: runtime.plan,
  startMediaModelInstall: runtime.start,
  cancelMediaModelInstall: runtime.cancel,
  listMediaModelInstalls: runtime.list,
}));
vi.mock("../media-runtime-setup", () => ({
  EMPTY_MEDIA_RUNTIME_SETUP: { phase: "ready" },
  getMediaRuntimeSetup: async () => ({ phase: "ready" }),
  isMediaRuntimeSetupActive: () => false,
}));

const plan = createPreviewInstallPlan(LOCAL_FLUX_MODEL_ID);
const model = {
  id: plan.modelId,
  displayName: plan.displayName,
  license: {
    name: plan.licenseName,
    spdxId: "Apache-2.0",
    sourceUrl: "https://www.apache.org/licenses/LICENSE-2.0",
    commercialUse: "allowed" as const,
    requiresAcceptance: true,
  },
};
const job: MediaModelDownloadStatus = {
  modelId: plan.modelId,
  displayName: plan.displayName,
  state: "downloading",
  bytesReceived: 2e9,
  bytesTotal: 4e9,
  error: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  runtime.plan.mockResolvedValue(plan);
  runtime.start.mockResolvedValue(job);
  runtime.list.mockResolvedValue([]);
});
afterEach(cleanup);

it("starts the download in one click and refreshes models when it is installed", async () => {
  const onInstalled = vi.fn(async () => undefined);
  render(createElement(MediaModelDownload, { model, onInstalled, children: "Download FLUX" }));
  expect(screen.getByText(plan.licenseName)).toBeTruthy();
  runtime.list.mockResolvedValue([job]);
  fireEvent.click(screen.getByRole("button", { name: "Download FLUX" }));
  expect(await screen.findByText(/2\.0 GB \/ 4\.0 GB · 50%/)).toBeTruthy();
  expect(runtime.start).toHaveBeenCalledWith(plan.modelId);
  runtime.list.mockResolvedValue([]);
  await waitFor(() => expect(onInstalled).toHaveBeenCalledOnce(), { timeout: 3_000 });
});

it("refreshes models without downloading when the files are already installed", async () => {
  runtime.plan.mockResolvedValue({ ...plan, alreadyInstalled: true });
  const onInstalled = vi.fn(async () => undefined);
  render(createElement(MediaModelDownload, { model, onInstalled, children: "Download FLUX" }));
  fireEvent.click(screen.getByRole("button", { name: "Download FLUX" }));
  await waitFor(() => expect(onInstalled).toHaveBeenCalledOnce());
  expect(runtime.start).not.toHaveBeenCalled();
});

it("shows why the download cannot start and offers a retry", async () => {
  runtime.plan.mockResolvedValue({ ...plan, availableBytes: plan.diskBytes - 1 });
  render(
    createElement(MediaModelDownload, {
      model,
      onInstalled: async () => undefined,
      children: "Download FLUX",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Download FLUX" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/^Free up .* GB on the model drive/);
  expect(screen.getByRole("button", { name: "Retry download" })).toBeTruthy();
  expect(runtime.start).not.toHaveBeenCalled();
});
