// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@machdoch/media-studio/tauri/ui/components/ui/tooltip.js";
import { ComponentsSettings } from "./components-settings";
import type { InstallComponent, InstallOverview } from "./install-api";
import { InstallStep } from "./install-step";
import { publishOverview } from "./install-store";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@machdoch/media-studio/tauri/ui/media/media-platform.js", () => ({
  hasMediaHost: () => true,
  invoke,
  open: vi.fn(),
}));

const component = (overrides: Partial<InstallComponent>): InstallComponent => ({
  id: "whisper",
  group: "audio",
  name: "Whisper",
  purpose: "Speech to text",
  licenseName: "MIT",
  licenseRequiresAcceptance: false,
  downloadBytes: 1024 ** 2,
  diskBytes: 1024 ** 2,
  remainingBytes: 1024 ** 2,
  recommended: false,
  requires: [],
  fit: "fits",
  state: "missing",
  received: 0,
  files: [],
  ...overrides,
});

const overview = (setupDone: boolean): InstallOverview => ({
  location: "C:/components",
  defaultLocation: "C:/components",
  freeBytes: 1024 ** 3,
  setupDone,
  backendChoice: "auto",
  backend: "directml",
  device: { gpu: null, ramBytes: 1024 ** 3 },
  busy: false,
  moving: false,
  components: [
    component({ recommended: true, requires: ["vulkan"] }),
    component({ id: "vulkan", group: "runtimes", name: "Vulkan" }),
  ],
});

const startWith = (setupDone: boolean) => {
  invoke.mockImplementation(async () => overview(setupDone));
  publishOverview(overview(setupDone));
};

afterEach(cleanup);

const renderSurface = (surface: "settings" | "first-run") =>
  render(
    createElement(
      TooltipProvider,
      null,
      surface === "settings"
        ? createElement(ComponentsSettings)
        : createElement(InstallStep, { blocked: false }),
    ),
  );

describe("components dialog", () => {
  it("reopens from settings with nothing selected after setup is done", async () => {
    startWith(true);
    const user = userEvent.setup();
    renderSurface("settings");

    for (let visit = 0; visit < 2; visit += 1) {
      await user.click(
        screen.getByRole("button", { name: "Manage components" }),
      );
      const dialog = await screen.findByRole("dialog", { name: "Components" });
      const whisper = await within(dialog).findByRole("checkbox", {
        name: "Select Whisper",
      });
      expect((whisper as HTMLInputElement).checked).toBe(false);
      await user.click(within(dialog).getByRole("button", { name: "Done" }));
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    expect(invoke).not.toHaveBeenCalledWith("install_finish_setup");
  });

  it("selects recommended components and their requirements on first run", async () => {
    startWith(false);
    const user = userEvent.setup();
    renderSurface("first-run");

    const dialog = await screen.findByRole("dialog", { name: "Components" });
    await within(dialog).findByText("2 components · 2 MB");
    await user.click(within(dialog).getByRole("button", { name: /^All/ }));
    const vulkan = within(dialog).getByRole("checkbox", {
      name: "Select Vulkan",
    }) as HTMLInputElement;
    expect(vulkan.checked).toBe(true);
    expect(vulkan.disabled).toBe(true);
    within(dialog).getByText(/Needed by Whisper/);

    await user.click(within(dialog).getByRole("button", { name: "Skip" }));
    expect(invoke).toHaveBeenCalledWith("install_finish_setup");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
