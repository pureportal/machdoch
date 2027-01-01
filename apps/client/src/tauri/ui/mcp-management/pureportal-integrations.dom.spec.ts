// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IntegrationState } from "../../../core/mcp/integrations/connections.js";
import type { RecipeState } from "../../../core/mcp/integrations/recipes.js";
import { PurePortalIntegrationList } from "./pureportal-integrations";
import type { PurePortalIntegrations } from "./use-pureportal-integrations";

afterEach(cleanup);

const mimorii: IntegrationState = {
  slug: "mimorii",
  name: "Mimorii",
  description: "Uptime, server health and incidents.",
  defaultOrigin: "https://mimorii.app",
  origin: null,
  connected: false,
  managed: false,
  pairing: false,
};

const hearth: IntegrationState = {
  slug: "hearth",
  name: "Hearth",
  description: "Smart home hub with devices, scenes and dashboards.",
  defaultOrigin: null,
  origin: null,
  connected: false,
  managed: false,
  pairing: true,
};

const renderList = (
  integration: IntegrationState,
  request: { slug: string; origin: string | null } | null = null,
  recipes: RecipeState[] = [],
) => {
  const state: PurePortalIntegrations = {
    integrations: [integration],
    recipes,
    loaded: true,
    busyId: null,
    loadError: null,
    feedback: null,
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    enableRecipe: vi.fn(async () => undefined),
    disableRecipe: vi.fn(async () => undefined),
    dismissMessages: vi.fn(),
    refresh: vi.fn(async () => undefined),
  };
  render(createElement(PurePortalIntegrationList, { state, request }));
  return state;
};

describe("PurePortal integrations", () => {
  it("connects the hosted server in one click", async () => {
    const state = renderList(mimorii);
    expect(screen.getByRole("heading", { name: "PurePortal" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(state.connect).toHaveBeenCalledWith("mimorii", undefined);
  });

  it("connects an own server by domain", async () => {
    const state = renderList(mimorii);
    await userEvent.click(
      screen.getByRole("button", { name: "Use own server" }),
    );
    const connect = screen.getByRole("button", { name: "Connect" });
    expect(connect).toHaveProperty("disabled", true);
    await userEvent.type(
      screen.getByRole("textbox", { name: "Mimorii domain" }),
      "status.example.com",
    );
    await userEvent.click(connect);
    expect(state.connect).toHaveBeenCalledWith("mimorii", "status.example.com");
  });

  it("pre-fills the server from a deep link", async () => {
    const state = renderList(mimorii, {
      slug: "mimorii",
      origin: "http://127.0.0.1:4460",
    });
    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Mimorii domain" })
        .value,
    ).toBe("http://127.0.0.1:4460");
    const connect = screen.getByRole("button", { name: "Connect" });
    expect(document.activeElement).toBe(connect);
    await userEvent.click(connect);
    expect(state.connect).toHaveBeenCalledWith(
      "mimorii",
      "http://127.0.0.1:4460",
    );
  });

  it("shows the connected server with Disconnect", async () => {
    const state = renderList({
      ...mimorii,
      connected: true,
      origin: "https://status.example.com",
    });
    expect(screen.getByText("status.example.com")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(state.disconnect).toHaveBeenCalledWith("mimorii");
  });

  it("keeps managed connections", () => {
    renderList({
      ...mimorii,
      connected: true,
      managed: true,
      origin: "https://mimorii.app",
    });
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
  });

  it("shows a paired app only once it is connected", async () => {
    renderList(hearth);
    expect(screen.queryByText("Hearth")).toBeNull();
    cleanup();
    const state = renderList({
      ...hearth,
      connected: true,
      origin: "http://192.168.1.20:8420",
    });
    expect(screen.getByText("192.168.1.20:8420")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(state.disconnect).toHaveBeenCalledWith("hearth");
  });

  it("offers a recipe with Enable and an enabled one with Disable", async () => {
    const connected = {
      ...hearth,
      connected: true,
      origin: "http://192.168.1.20:8420",
    };
    const state = renderList(connected, null, [
      { id: "home-control", name: "Home control", enabled: false },
    ]);
    expect(screen.getByRole("heading", { name: "Recipes" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Enable" }));
    expect(state.enableRecipe).toHaveBeenCalledWith("home-control");
    cleanup();
    const enabled = renderList(connected, null, [
      { id: "home-control", name: "Home control", enabled: true },
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Disable" }));
    expect(enabled.disableRecipe).toHaveBeenCalledWith("home-control");
  });

  it("shows no recipes section without recipes", () => {
    renderList(mimorii);
    expect(screen.queryByRole("heading", { name: "Recipes" })).toBeNull();
  });
});
