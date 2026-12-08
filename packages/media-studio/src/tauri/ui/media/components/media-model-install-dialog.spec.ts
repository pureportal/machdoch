// @vitest-environment jsdom

import { act, createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createOpenMediaModels } from "../../../../core/media/open-model-profiles.js";
import { createPreviewInstallPlan, LOCAL_FLUX_MODEL_ID } from "../../../../core/media/model-install.js";
import type { MediaModelDownload } from "../../../../core/media/contracts.js";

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

const model = createOpenMediaModels("test").find((model) => model.architecture === "z-image-turbo")!;
const plan = {
  ...createPreviewInstallPlan(LOCAL_FLUX_MODEL_ID),
  modelId: model.id,
  licenseRequiresAcceptance: false,
};
const job: MediaModelDownload = {
  modelId: model.id,
  displayName: model.displayName,
  state: "downloading",
  bytesReceived: 25,
  bytesTotal: 100,
  error: null,
};

const renderDialog = async (props: { onInstalled?: () => Promise<void>; onUseModel?: () => void } = {}) => {
  const { MediaModelInstallDialog } = await import("./media-model-install-dialog");
  return render(
    createElement(MediaModelInstallDialog, {
      model,
      onClose: vi.fn(),
      onUseModel: props.onUseModel ?? vi.fn(),
      onInstalled: props.onInstalled ?? vi.fn(async () => undefined),
    }),
  );
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  runtime.plan.mockResolvedValue(plan);
  runtime.start.mockResolvedValue(job);
  runtime.cancel.mockResolvedValue(undefined);
  runtime.list.mockResolvedValue([]);
});
afterEach(cleanup);

it("reopens an active download without creating another one", async () => {
  runtime.list.mockResolvedValue([job]);
  await renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel download" }));
  runtime.list.mockResolvedValue([]);
  await waitFor(() => expect(runtime.cancel).toHaveBeenCalledWith(model.id));
  expect(await screen.findByRole("button", { name: "Download model" })).toBeTruthy();
  expect(runtime.start).not.toHaveBeenCalled();
});

it("starts a download for the model and supports cancellation", async () => {
  await renderDialog();
  const download = (await screen.findByRole("button", { name: "Download model" })) as HTMLButtonElement;
  await waitFor(() => expect(download.disabled).toBe(false));
  expect(screen.queryByRole("checkbox")).toBeNull();
  runtime.list.mockResolvedValue([job]);
  fireEvent.click(download);
  await waitFor(() => expect(runtime.start).toHaveBeenCalledWith(model.id));
  expect(await screen.findByText(/downloading · 25%/)).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel download" }));
  await waitFor(() => expect(runtime.cancel).toHaveBeenCalledWith(model.id));
});

it("requires acceptance when the license requires it", async () => {
  runtime.plan.mockResolvedValue({ ...plan, licenseRequiresAcceptance: true });
  await renderDialog();
  const checkbox = await screen.findByRole("checkbox");
  const download = screen.getByRole("button", { name: "Download model" }) as HTMLButtonElement;
  expect(download.disabled).toBe(true);
  fireEvent.click(checkbox);
  expect(download.disabled).toBe(false);
});

it("blocks the download when the drive lacks space", async () => {
  runtime.plan.mockResolvedValue({ ...plan, availableBytes: plan.diskBytes - 1 });
  await renderDialog();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Download model" }) as HTMLButtonElement).disabled).toBe(true);
});

it("offers a retry after a failed download", async () => {
  runtime.list.mockResolvedValue([{ ...job, state: "failed", error: "Connection lost" }]);
  await renderDialog();
  expect(await screen.findByText("Connection lost")).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Retry download" })).toBeTruthy();
});

it("lets the user select the model after installation completes", async () => {
  let finishRefresh!: () => void;
  const onInstalled = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finishRefresh = resolve;
      }),
  );
  const onUseModel = vi.fn();
  runtime.start.mockResolvedValue({ ...job, state: "complete", bytesReceived: 100 });
  await renderDialog({ onInstalled, onUseModel });
  const download = (await screen.findByRole("button", { name: "Download model" })) as HTMLButtonElement;
  await waitFor(() => expect(download.disabled).toBe(false));
  fireEvent.click(download);
  await waitFor(() => expect(onInstalled).toHaveBeenCalledOnce());
  const useModel = (await screen.findByRole("button", { name: "Use model" })) as HTMLButtonElement;
  expect(useModel.disabled).toBe(true);
  await act(async () => finishRefresh());
  expect(useModel.disabled).toBe(false);
  fireEvent.click(useModel);
  expect(onUseModel).toHaveBeenCalledOnce();
});

it("shows a failed catalog refresh after a monitored download completes", async () => {
  let failRefresh!: (failure: Error) => void;
  const onInstalled = vi.fn(
    () =>
      new Promise<void>((_resolve, reject) => {
        failRefresh = reject;
      }),
  );
  runtime.list.mockResolvedValue([job]);
  await renderDialog({ onInstalled });
  await screen.findByRole("button", { name: "Cancel download" });
  runtime.plan.mockResolvedValue({ ...plan, alreadyInstalled: true });
  runtime.list.mockResolvedValue([]);
  const useModel = (await screen.findByRole("button", { name: "Use model" }, { timeout: 3_000 })) as HTMLButtonElement;
  await waitFor(() => expect(onInstalled).toHaveBeenCalledOnce());
  await act(async () => failRefresh(new Error("Could not refresh models")));
  expect(await screen.findByText("Could not update the model list. Reopen this window to retry.")).toBeTruthy();
  expect(useModel.disabled).toBe(true);
});
