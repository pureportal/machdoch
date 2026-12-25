import { expect, it, vi } from "vitest";
import { invoke as nativeInvoke } from "@tauri-apps/api/core";
import { pickedFileName, releaseFile } from "./media-platform";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

vi.mock("@pureportal/analytics", () => ({
  track: vi.fn(),
  trackPage: vi.fn(),
}));

it("shows native picker names on Windows and Linux", () => {
  expect(pickedFileName("C:\\pictures\\portrait.png")).toBe("portrait.png");
  expect(pickedFileName("/home/user/pictures/portrait.png")).toBe(
    "portrait.png",
  );
});

it("preserves native source files when their picker owner releases them", async () => {
  await expect(
    releaseFile("C:/pictures/original.png"),
  ).resolves.toBeUndefined();
  expect(nativeInvoke).not.toHaveBeenCalled();
});

it("reports a remote media operation once across the platform and transport", async () => {
  vi.resetModules();
  const { configureRemoteMediaPlatform, invoke } =
    await import("./media-platform");
  const { createFleetMediaTransport } =
    await import("../../../fleet-transport");
  const { track } = await import("@pureportal/analytics");
  const chunk = btoa(JSON.stringify({ id: "private-run" }));
  configureRemoteMediaPlatform(
    createFleetMediaTransport("host", async (request) =>
      request.kind === "read"
        ? { state: "complete", chunk, offset: 0, total: chunk.length }
        : { state: "pending" },
    ),
  );
  await expect(invoke("media_generate_images")).resolves.toEqual({
    id: "private-run",
  });
  const events = vi.mocked(track).mock.calls;
  expect(events.map(([name]) => name)).toEqual(["Operation completed"]);
  expect(JSON.stringify(events)).not.toContain("private-run");
});
