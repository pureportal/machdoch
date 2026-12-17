// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DetectedServer } from "../../../core/mcp/integrations/detected.js";
import { DetectedServerList } from "./detected-servers";
import type { DetectedServersState } from "./use-detected-servers";

afterEach(cleanup);

const howtale: DetectedServer = {
  source: "local",
  slug: "howtale",
  name: "HowTale",
  server: {
    name: "HowTale",
    command: "C:\\Program Files\\HowTale\\howtale.exe",
    args: ["mcp"],
  },
  fingerprint: "f".repeat(64),
};

const hearth: DetectedServer = {
  source: "lan",
  slug: "hearth",
  name: "Hearth",
  host: "kitchen.local",
  origin: "http://kitchen.local:8123",
  integration: false,
};

const mimorii: DetectedServer = {
  source: "lan",
  slug: "mimorii",
  name: "Mimorii",
  host: "status.lan",
  origin: "https://status.lan",
  integration: true,
};

const renderList = (servers: DetectedServer[]) => {
  const state: DetectedServersState = {
    servers,
    busySlug: null,
    error: null,
    connectLocal: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
  };
  const onConnectIntegration = vi.fn();
  render(
    createElement(DetectedServerList, {
      state,
      disabled: false,
      onConnectIntegration,
    }),
  );
  return { state, onConnectIntegration };
};

describe("Detected servers", () => {
  it("stays hidden when nothing is detected", () => {
    renderList([]);
    expect(screen.queryByRole("heading", { name: "Detected" })).toBeNull();
  });

  it("shows the exact command before connecting a local app", async () => {
    const { state } = renderList([howtale]);
    expect(screen.getByRole("heading", { name: "Detected" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    const dialog = screen.getByRole("dialog", { name: "Connect HowTale" });
    expect(
      within(dialog).getByText('"C:\\Program Files\\HowTale\\howtale.exe" mcp'),
    ).toBeTruthy();
    expect(state.connectLocal).not.toHaveBeenCalled();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Connect" }),
    );
    expect(state.connectLocal).toHaveBeenCalledWith("howtale", "f".repeat(64));
  });

  it("lists LAN servers with their host and connects catalogue apps", async () => {
    const { onConnectIntegration } = renderList([hearth, mimorii]);
    expect(screen.getByText("kitchen.local")).toBeTruthy();
    expect(screen.getByText("status.lan")).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: "Connect" });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]!);
    expect(onConnectIntegration).toHaveBeenCalledWith(
      "mimorii",
      "https://status.lan",
    );
  });
});
