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
  origin: "http://192.168.1.20:8420",
  url: "http://192.168.1.20:8420/mcp",
  connect: "pairing",
};

const mimorii: DetectedServer = {
  source: "lan",
  slug: "mimorii",
  name: "Mimorii",
  host: "status.lan",
  origin: "https://status.lan",
  url: "https://status.lan/mcp",
  connect: "oauth",
};

const printer: DetectedServer = {
  source: "lan",
  slug: "printer",
  name: "Printer",
  host: "printer.local",
  origin: "http://printer.local:8080",
  url: "http://printer.local:8080/mcp",
  connect: null,
};

const renderList = (
  servers: DetectedServer[],
  {
    pairingOrigin = null,
    request = null,
  }: {
    pairingOrigin?: string | null;
    request?: { slug: string; origin: string | null } | null;
  } = {},
) => {
  const state: DetectedServersState = {
    servers,
    busySlug: pairingOrigin ? "hearth" : null,
    pairingOrigin,
    error: null,
    dismissError: vi.fn(),
    connectLocal: vi.fn(async () => undefined),
    pair: vi.fn(async () => undefined),
    cancelPairing: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
  };
  const onConnectIntegration = vi.fn();
  render(
    createElement(DetectedServerList, {
      state,
      request,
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
    const { state, onConnectIntegration } = renderList([
      hearth,
      mimorii,
      printer,
    ]);
    expect(screen.getByText("kitchen.local")).toBeTruthy();
    expect(screen.getByText("status.lan")).toBeTruthy();
    expect(screen.getByText("printer.local")).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: "Connect" });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[0]!);
    expect(state.pair).toHaveBeenCalledWith(hearth);
    await userEvent.click(buttons[1]!);
    expect(onConnectIntegration).toHaveBeenCalledWith(
      "mimorii",
      "https://status.lan",
    );
  });

  it("waits for approval with Cancel while pairing", async () => {
    const { state } = renderList([hearth, mimorii], {
      pairingOrigin: hearth.origin,
    });
    expect(screen.getByRole("status").textContent).toBe(
      "Waiting for approval in Hearth",
    );
    const connect = screen.getByRole("button", { name: "Connect" });
    expect((connect as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(state.cancelPairing).toHaveBeenCalled();
  });

  it("offers a paired app opened from its Open in Machdoch link", async () => {
    const { state } = renderList([], {
      request: { slug: "hearth", origin: "http://hearth.local:8420" },
    });
    expect(screen.getByText("hearth.local:8420")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(state.pair).toHaveBeenCalledWith({
      source: "lan",
      slug: "hearth",
      name: "Hearth",
      host: "hearth.local:8420",
      origin: "http://hearth.local:8420",
      url: "http://hearth.local:8420/mcp",
      connect: "pairing",
    });
  });
});
