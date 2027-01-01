// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstallComponent } from "./install-api";
import { InstallButton } from "./install-button";

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn(async (command: string) =>
    command === "install_license" ? "License text" : {},
  ),
}));

vi.mock("@machdoch/media-studio/tauri/ui/media/media-platform.js", () => ({
  hasMediaHost: () => true,
  invoke,
}));

const component = (overrides: Partial<InstallComponent>): InstallComponent => ({
  id: "translation",
  group: "audio",
  name: "Translation",
  purpose: "Translation",
  licenseName: "Apache-2.0",
  licenseRequiresAcceptance: false,
  downloadBytes: 1024,
  diskBytes: 1024,
  remainingBytes: 1024,
  recommended: false,
  requires: ["cuda"],
  fit: "fits",
  state: "missing",
  received: 0,
  files: [],
  ...overrides,
});

const renderButton = (cudaState: InstallComponent["state"]) => {
  const onStarted = vi.fn();
  render(
    createElement(
      InstallButton,
      {
        ids: ["translation"],
        components: [
          component({}),
          component({
            id: "cuda",
            name: "CUDA",
            licenseName: "NVIDIA License",
            licenseRequiresAcceptance: true,
            requires: [],
            state: cudaState,
          }),
        ],
        run: (task) => void task(),
        onStarted,
      },
      "Install",
    ),
  );
  return onStarted;
};

const starts = () =>
  invoke.mock.calls.filter(([command]) => command === "install_start");

afterEach(() => {
  cleanup();
  invoke.mockClear();
});

describe("install button", () => {
  it("installs a component with a licensed requirement only after acceptance", async () => {
    const user = userEvent.setup();
    const onStarted = renderButton("missing");

    await user.click(screen.getByRole("button", { name: "Install" }));
    let dialog = await screen.findByRole("dialog", { name: "Accept license" });
    within(dialog).getByText("NVIDIA License");
    expect(
      (await within(dialog).findByLabelText("CUDA license")).textContent,
    ).toBe("License text");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(starts()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Install" }));
    dialog = await screen.findByRole("dialog", { name: "Accept license" });
    await user.click(
      within(dialog).getByRole("button", { name: "Accept and install" }),
    );
    expect(starts()).toEqual([
      [
        "install_start",
        { components: ["translation"], acceptedLicenses: ["cuda"] },
      ],
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
    await vi.waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  });

  it("does not ask again once the licensed requirement is installed", async () => {
    const user = userEvent.setup();
    renderButton("complete");

    await user.click(screen.getByRole("button", { name: "Install" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(starts()).toEqual([
      ["install_start", { components: ["translation"], acceptedLicenses: [] }],
    ]);
  });
});
