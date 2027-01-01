// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pollMediaHost } from "./media-host-polling";
import { configureRemoteMediaPlatform } from "./media-platform";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps a minimized desktop window up to date but pauses a hidden remote page", async () => {
  const desktop = vi.fn().mockResolvedValue(undefined);
  const stopDesktop = pollMediaHost(desktop, 1_000);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(desktop).toHaveBeenCalledTimes(3);
  stopDesktop();

  configureRemoteMediaPlatform({
    invoke: async () => {
      throw new Error("Unexpected request");
    },
    listen: async () => () => undefined,
    open: async () => null,
    save: async () => null,
    upload: async () => "",
    release: async () => undefined,
    fileName: (path) => path,
    storageKey: "polling",
  });
  const remote = vi.fn().mockResolvedValue(undefined);
  const stopRemote = pollMediaHost(remote, 1_000);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(remote).not.toHaveBeenCalled();
  stopRemote();
});
