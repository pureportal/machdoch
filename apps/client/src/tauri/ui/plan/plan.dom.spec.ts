// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  openExternalUrl: vi.fn(async () => undefined),
  planChanged: undefined as ((event: { payload: unknown }) => void) | undefined,
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: tauri.invoke,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    async (_event: string, handler: (event: { payload: unknown }) => void) => {
      tauri.planChanged = handler;
      return () => undefined;
    },
  ),
}));
vi.mock("../runtime", () => ({ openExternalUrl: tauri.openExternalUrl }));
vi.mock("../device-settings-platform", () => ({
  canUseDeviceSettings: () => true,
}));

const HUB = "https://account.pureportal.io";
const PAYMENTS_UNAVAILABLE =
  "Payments are unavailable right now. Try again later.";
const PRO = [
  "scheduler",
  "remote.cloud",
  "media.studio",
  "voice",
  "agents.concurrent",
];

const planView = (plan: "free" | "pro", channel = "web") => ({
  plan,
  entitlements: plan === "pro" ? PRO : [],
  agentSessionLimit: plan === "pro" ? null : 2,
  validUntil: null,
  channel,
  offers: [
    {
      offerId: "machdoch.pro.monthly.v1",
      plan: "pro",
      kind: "subscription",
      interval: "month",
      price: { amountMinor: 900, currency: "EUR" },
    },
  ],
  links: {
    manage: `${HUB}/apps/machdoch`,
    cancel: channel === "steam" ? null : `${HUB}/cancel`,
    terms: `${HUB}/legal/terms/machdoch`,
    privacy: `${HUB}/legal/privacy/machdoch`,
    eula: `${HUB}/legal/eula/machdoch`,
  },
});

const respond = (snapshot: { plan: string; entitlements: string[] }) => {
  tauri.invoke.mockImplementation(async (command: string) => {
    if (command === "billing_snapshot") return snapshot;
    throw new Error(`Unexpected command ${command}`);
  });
};

beforeEach(() => {
  vi.resetModules();
  tauri.invoke.mockReset();
  tauri.openExternalUrl.mockClear();
  tauri.planChanged = undefined;
});

afterEach(cleanup);

const renderGate = async () => {
  const { UpgradeGate } = await import("./upgrade-gate");
  const onUpgrade = vi.fn();
  render(
    createElement(UpgradeGate, {
      entitlement: "scheduler",
      onUpgrade,
      children: createElement("p", null, "Scheduled jobs"),
    }),
  );
  return onUpgrade;
};

describe("UpgradeGate", () => {
  it("shows Upgrade in place of a locked feature", async () => {
    respond({ plan: "free", entitlements: [] });
    const onUpgrade = await renderGate();

    fireEvent.click(await screen.findByRole("button", { name: "Upgrade" }));

    expect(onUpgrade).toHaveBeenCalledOnce();
    expect(screen.queryByText("Scheduled jobs")).toBeNull();
  });

  it("opens a granted feature", async () => {
    respond({ plan: "pro", entitlements: PRO });
    await renderGate();

    expect(await screen.findByText("Scheduled jobs")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upgrade" })).toBeNull();
  });

  it("locks the feature again when the plan expires", async () => {
    respond({ plan: "pro", entitlements: PRO });
    await renderGate();
    await screen.findByText("Scheduled jobs");

    act(() => {
      tauri.planChanged?.({ payload: { plan: "free", entitlements: [] } });
    });

    expect(await screen.findByRole("button", { name: "Upgrade" })).toBeTruthy();
    expect(screen.queryByText("Scheduled jobs")).toBeNull();
  });
});

describe("PlanSettingsPanel", () => {
  const renderPanel = async () => {
    const { PlanSettingsPanel } =
      await import("../chat-session/components/settings-dialog-panels/plan-settings-panel");
    render(createElement(PlanSettingsPanel));
  };

  it("offers the hub price and shows the outage message only after a failed purchase", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "billing_plan") return planView("free");
      if (command === "billing_upgrade") throw PAYMENTS_UNAVAILABLE;
      throw new Error(`Unexpected command ${command}`);
    });
    await renderPanel();

    expect(await screen.findByText("Free")).toBeTruthy();
    expect(screen.getByText(/9\.00 \/ month/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Manage plan" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Upgrade" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      PAYMENTS_UNAVAILABLE,
    );
    expect(tauri.invoke).toHaveBeenCalledWith("billing_upgrade", {
      offerId: "machdoch.pro.monthly.v1",
    });
  });

  it("lets a subscriber manage, cancel on the web, and restore", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "billing_plan") return planView("pro");
      if (command === "billing_restore") return planView("pro");
      throw new Error(`Unexpected command ${command}`);
    });
    await renderPanel();

    expect(await screen.findByText("Pro")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upgrade" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Cancel subscription" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Terms" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore purchase" }));

    await waitFor(() =>
      expect(tauri.invoke).toHaveBeenCalledWith("billing_restore"),
    );
    expect(tauri.openExternalUrl).toHaveBeenCalledWith(`${HUB}/cancel`);
    expect(tauri.openExternalUrl).toHaveBeenCalledWith(
      `${HUB}/legal/terms/machdoch`,
    );
    expect(screen.getByRole("button", { name: "Manage plan" })).toBeTruthy();
  });

  it("does not offer cancellation outside the web checkout", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "billing_plan") return planView("pro", "steam");
      throw new Error(`Unexpected command ${command}`);
    });
    await renderPanel();

    expect(
      await screen.findByRole("button", { name: "Manage plan" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Cancel subscription" }),
    ).toBeNull();
  });
});
