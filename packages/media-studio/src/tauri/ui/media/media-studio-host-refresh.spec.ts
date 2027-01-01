// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMediaModelCatalogSnapshot } from "../../../core/media/catalog.js";
import { TooltipProvider } from "../components/ui/tooltip";
import { configureRemoteMediaPlatform } from "./media-platform";
import { MediaStudio } from "./media-studio";
import {
  DEFAULT_MEDIA_STUDIO_STATE,
  loadMediaStudioState,
} from "./media-studio-store";

const broken = vi.hoisted(() => ({ generateView: false }));

vi.mock("./media-studio-store", async (original) => {
  const store = await original<typeof import("./media-studio-store")>();
  return {
    ...store,
    loadMediaStudioState: vi.fn(store.loadMediaStudioState),
  };
});
vi.mock("./components/media-generate-view", async (original) => {
  const { MediaGenerateView } =
    await original<typeof import("./components/media-generate-view")>();
  return {
    MediaGenerateView: (props: Parameters<typeof MediaGenerateView>[0]) => {
      if (broken.generateView) throw new Error("Broken asset record");
      return createElement(MediaGenerateView, props);
    },
  };
});

const SNAPSHOT_INTERVAL_MS = 5_000;
const QUEUE_FULL =
  "Remote operation queue is full. Wait for an operation to finish.";

const emptyPage = {
  schemaVersion: 1,
  revision: "0".repeat(64),
  offset: 0,
  totalItems: 0,
  unchanged: false,
  items: [],
};

const responses: Record<string, unknown> = {
  media_read_studio_state: null,
  media_write_studio_state: null,
  media_get_runtime_setup: {
    phase: "idle",
    downloadPercent: null,
    message: "",
    diagnostic: null,
  },
  media_initialize_runtime: {
    schemaVersion: 1,
    recoveredRuns: 0,
    queuedRuns: 0,
    activeRuns: 0,
    storageReady: true,
    mode: "native",
    directGenerationModelIds: [],
    directReferenceImageModelIds: [],
    directInpaintingModelIds: [],
    directPoseModelIds: [],
    localDiffusers: {
      status: "unavailable",
      ready: false,
      workerVersion: null,
      pythonVersion: null,
      packages: {},
      device: null,
      deviceLabel: null,
      deviceMemoryBytes: null,
      physicalMemoryBytes: null,
      architectures: [],
      capabilities: [],
      diagnostic: "",
    },
  },
  media_get_model_catalog: createMediaModelCatalogSnapshot({
    isOpenAiConfigured: true,
    isCodexCliConfigured: false,
  }),
  media_discover_workspace_models: {
    schemaVersion: 1,
    rootPath: "",
    scannedAt: "2026-01-01T00:00:00.000Z",
    entries: [],
    truncated: false,
    warnings: [],
  },
  media_list_runs: [],
  media_list_run_page: emptyPage,
  media_list_asset_page: emptyPage,
};

const invoke = vi.fn<(command: string) => Promise<unknown>>();
const active = new Map<string, number>();
const peak = new Map<string, number>();
let delays: Record<string, number> = {};
let failures = new Set<string>();

configureRemoteMediaPlatform({
  invoke: <T,>(command: string) => invoke(command) as Promise<T>,
  listen: async () => () => undefined,
  open: async () => null,
  save: async () => null,
  upload: async () => "",
  release: async () => undefined,
  fileName: (path) => path,
  storageKey: "host-refresh",
});

const studio = () =>
  createElement(
    TooltipProvider,
    null,
    createElement(MediaStudio, {
      workspaceRoot: "C:\\project",
      providerStatuses: [{ provider: "openai", configured: true }],
      onOpenPoseChat: () => undefined,
      onOpenProviderSettings: () => undefined,
    }),
  );

const passSnapshots = async (
  view: ReturnType<typeof render>,
  count: number,
): Promise<void> => {
  for (let index = 0; index < count; index++) {
    await act(() => vi.advanceTimersByTimeAsync(SNAPSHOT_INTERVAL_MS));
    view.rerender(studio());
  }
};

const calls = (command: string): number =>
  invoke.mock.calls.filter(([name]) => name === command).length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  active.clear();
  peak.clear();
  delays = {};
  failures = new Set();
  broken.generateView = false;
  invoke.mockReset().mockImplementation(async (command) => {
    const running = (active.get(command) ?? 0) + 1;
    active.set(command, running);
    peak.set(command, Math.max(running, peak.get(command) ?? 0));
    try {
      await new Promise((resolve) =>
        setTimeout(resolve, delays[command] ?? 10),
      );
      if (failures.has(command)) throw new Error(QUEUE_FULL);
      if (!(command in responses))
        throw new Error(`Unexpected media operation: ${command}`);
      return structuredClone(responses[command]);
    } finally {
      active.set(command, (active.get(command) ?? 1) - 1);
    }
  });
});

afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(120_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("never stacks refreshes on a slow host while its snapshots keep arriving", async () => {
  delays = {
    media_get_model_catalog: 60_000,
    media_discover_workspace_models: 60_000,
  };
  const view = render(studio());
  await passSnapshots(view, 10);
  expect(peak.get("media_get_model_catalog")).toBeLessThanOrEqual(2);
  expect(peak.get("media_discover_workspace_models")).toBe(1);
});

it("waits for the saved settings instead of replacing them with defaults", async () => {
  const load = vi.mocked(loadMediaStudioState);
  load
    .mockRejectedValueOnce(new Error("Instance is offline."))
    .mockRejectedValueOnce(new Error("Instance is offline."))
    .mockResolvedValueOnce({
      ...DEFAULT_MEDIA_STUDIO_STATE,
      recipe: {
        ...DEFAULT_MEDIA_STUDIO_STATE.recipe,
        prompt: "A lighthouse at dusk",
      },
    });
  const view = render(studio());
  await passSnapshots(view, 1);
  expect(screen.queryByText("Loading Media Studio…")).toBeTruthy();
  expect(calls("media_write_studio_state")).toBe(0);
  await passSnapshots(view, 2);
  expect(screen.queryByText("Loading Media Studio…")).toBeNull();
  expect(screen.getByDisplayValue("A lighthouse at dusk")).toBeTruthy();
});

it("contains a view that cannot be displayed and recovers on request", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  broken.generateView = true;
  const view = render(studio());
  await passSnapshots(view, 1);
  expect(screen.getByRole("alert").textContent).toContain(
    "This view could not be displayed.",
  );
  expect(screen.getByRole("button", { name: "Activity" })).toBeTruthy();
  broken.generateView = false;
  act(() => screen.getByRole("button", { name: "Reload" }).click());
  expect(screen.queryByText("This view could not be displayed.")).toBeNull();
});

it("keeps a brief host failure quiet", async () => {
  const view = render(studio());
  await passSnapshots(view, 1);
  failures.add("media_discover_workspace_models");
  await passSnapshots(view, 1);
  failures.clear();
  await passSnapshots(view, 4);
  expect(screen.queryByText(/Remote operation queue is full/u)).toBeNull();
});

it("reports a lasting host failure once and clears it after recovery", async () => {
  const view = render(studio());
  await passSnapshots(view, 1);
  failures = new Set([
    "media_get_model_catalog",
    "media_discover_workspace_models",
    "media_list_run_page",
    "media_list_asset_page",
  ]);
  await passSnapshots(view, 5);
  expect(screen.getAllByText(/Remote operation queue is full/u)).toHaveLength(1);

  act(() =>
    screen
      .getByRole("button", { name: "Dismiss Media Studio error" })
      .click(),
  );
  await passSnapshots(view, 6);
  expect(screen.queryByText(/Remote operation queue is full/u)).toBeNull();

  failures.clear();
  await passSnapshots(view, 2);
  failures.add("media_discover_workspace_models");
  await passSnapshots(view, 5);
  expect(screen.getAllByText(/Remote operation queue is full/u)).toHaveLength(1);
  failures.clear();
  await passSnapshots(view, 2);
  expect(screen.queryByText(/Remote operation queue is full/u)).toBeNull();
});

it("stops asking the host while the page is hidden", async () => {
  let hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  const view = render(studio());
  await passSnapshots(view, 2);
  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await passSnapshots(view, 1);
  const refreshed = [
    "media_get_model_catalog",
    "media_discover_workspace_models",
    "media_list_run_page",
    "media_list_asset_page",
  ];
  const before = refreshed.map(calls);
  expect(Math.min(...before)).toBeGreaterThan(0);
  await passSnapshots(view, 4);
  expect(refreshed.map(calls)).toEqual(before);
});
