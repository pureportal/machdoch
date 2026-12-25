import { track, trackPage } from "@pureportal/analytics";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { observeJob, trackOperation, trackView } from "./events.js";

vi.mock("@pureportal/analytics", () => ({
  track: vi.fn(),
  trackPage: vi.fn(),
}));

const names = (): string[] => vi.mocked(track).mock.calls.map(([name]) => name);

beforeEach(() => vi.clearAllMocks());

describe("operations", () => {
  it("records the outcome without the result or the error", async () => {
    await expect(
      trackOperation("save_workspace_file", async () => "private"),
    ).resolves.toBe("private");
    await expect(
      trackOperation("save_workspace_file", async () => {
        throw new Error("private");
      }),
    ).rejects.toThrow("private");
    expect(names()).toEqual(["Operation completed", "Operation failed"]);
    expect(JSON.stringify(vi.mocked(track).mock.calls)).not.toContain(
      "private",
    );
  });

  it("leaves unlisted commands out", async () => {
    await trackOperation("get_desktop_state", async () => undefined);
    expect(track).not.toHaveBeenCalled();
  });
});

describe("jobs", () => {
  it("records each job once and never its ID", () => {
    for (const status of [
      "queued",
      "running",
      "running",
      "succeeded",
      "succeeded",
    ])
      observeJob("private-run", "media.generate", status);
    expect(names()).toEqual(["Job started", "Job completed"]);
    expect(JSON.stringify(vi.mocked(track).mock.calls)).not.toContain(
      "private-run",
    );
  });

  it("ignores jobs that ended before they were seen", () => {
    observeJob("old", "chat", "failed");
    expect(track).not.toHaveBeenCalled();
  });
});

it("reports a view when it changes", () => {
  trackView("chat");
  trackView("chat");
  trackView("library");
  trackView("unknown");
  expect(vi.mocked(trackPage).mock.calls).toEqual([
    ["/app/chat"],
    ["/app/media/library"],
  ]);
});
