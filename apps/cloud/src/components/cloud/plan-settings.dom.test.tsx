// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import { defaultOrganizationBrand } from "@/lib/organization-brand";
import { ShortcutProvider } from "./keyboard/shortcut-provider";
import { OrganizationBranding } from "./organization-branding";
import { PlanSettings } from "./plan-settings";
import { PlanningCatalog } from "./planning-catalog";

const { client, refresh } = vi.hoisted(() => ({
  client: { GET: vi.fn(), POST: vi.fn() },
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  api: client,
}));

const reply = (data: unknown) => ({
  data,
  response: { ok: true, status: 200 },
});
const planState = (plan: string) => ({
  plan,
  entitlements: [],
  limits: {},
  validUntil: null,
});

beforeEach(() => {
  vi.stubGlobal("open", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  client.GET.mockReset();
  client.POST.mockReset();
  refresh.mockReset();
});

it("shows what each plan costs and contains, and unlocks after payment", async () => {
  let plan = "free";
  client.GET.mockImplementation(async (path: string) => {
    if (path === "/billing-plans/current") return reply(planState(plan));
    plan = "pro";
    return reply({ intentId: "intent-1", url: "", status: "completed" });
  });
  client.POST.mockResolvedValue(
    reply({
      intentId: "intent-1",
      url: "https://account.pureportal.io/checkout/intent-1",
      status: "open",
    }),
  );
  render(<PlanSettings />);
  expect(await screen.findByText("20 projects, Automations")).toBeTruthy();
  expect(
    screen.getByText("Unlimited projects, Automations, Releases, Branding"),
  ).toBeTruthy();
  expect(screen.getByText(/^Plus .*9.* \/ month$/)).toBeTruthy();
  expect(screen.getByText(/^Pro .*19.* \/ month$/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Upgrade to Pro" }));
  await waitFor(() =>
    expect(window.open).toHaveBeenCalledWith(
      "https://account.pureportal.io/checkout/intent-1",
      "_blank",
      "noopener",
    ),
  );
  expect(client.POST).toHaveBeenCalledWith("/checkouts", {
    body: { offerId: "machdoch.pro.monthly.v2" },
  });
  expect(
    await screen.findByRole("heading", { name: "Pro" }, { timeout: 5_000 }),
  ).toBeTruthy();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("link", { name: "Cancel subscription" }),
  ).toHaveProperty("href", "https://account.pureportal.io/cancel");
  expect(screen.queryByRole("button", { name: /^Upgrade/ })).toBeNull();
});

function workspace(owner: boolean, moreProjects: boolean): CloudWorkspace {
  return {
    actor: {
      id: "user-1",
      role: owner ? "owner" : "member",
      owner,
      permissions: owner ? [] : ["planning.edit"],
    },
    teams: [{ id: "team-1", key: "TM", name: "Team" }],
    projects: [],
    cycles: [],
    projectStatuses: [
      { id: "status-1", name: "Planned", category: "planned", position: 0 },
    ],
    plan: { features: [], moreProjects },
  } as unknown as CloudWorkspace;
}

it("offers the upgrade in place of a new project once the limit is reached", () => {
  const { rerender } = render(
    <PlanningCatalog kind="projects" workspace={workspace(true, true)} />,
    { wrapper: ShortcutProvider },
  );
  expect(screen.getByRole("button", { name: "New project" })).toBeTruthy();
  rerender(
    <PlanningCatalog kind="projects" workspace={workspace(true, false)} />,
  );
  expect(screen.queryByRole("button", { name: "New project" })).toBeNull();
  expect(
    screen.getByRole("link", { name: "Upgrade" }).getAttribute("href"),
  ).toBe("/cloud/settings/plan");
  rerender(
    <PlanningCatalog kind="projects" workspace={workspace(false, false)} />,
  );
  expect(screen.queryByRole("link", { name: "Upgrade" })).toBeNull();
  expect(screen.getByText("Ask an administrator to upgrade.")).toBeTruthy();
});

it("keeps the organization name editable without branding", () => {
  render(
    <OrganizationBranding
      organization={{
        id: "organization-1",
        name: "Northstar",
        brand: defaultOrganizationBrand,
        logoDark: null,
        logoLight: null,
        revision: 1,
      }}
      actor={workspace(true, true).actor}
      customizable={false}
    />,
  );
  expect(screen.getByLabelText("Name")).toBeTruthy();
  expect(screen.queryByLabelText("Brand color")).toBeNull();
  expect(screen.getByRole("link", { name: "Upgrade" })).toBeTruthy();
});
