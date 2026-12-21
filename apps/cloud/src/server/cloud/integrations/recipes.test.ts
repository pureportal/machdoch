import { integrationBySlug } from "@pureportal/catalog";
import type { ConnectionSummary } from "@pureportal/host";
import { afterEach, expect, it, vi } from "vitest";
import type { CloudAutomations } from "../automation/automations";
import type { CloudIntegrations } from "./cloud-integrations";
import { CloudRecipes } from "./recipes";
import { SUBSCRIPTION_TOOLS } from "./sender-subscriptions";
import type { CloudToolSteps } from "./tool-steps";

const actor = { userId: "user-1", organizationId: "organization-1" };

function connection(integration: string): ConnectionSummary {
  return {
    id: `${integration}-connection`,
    ownerId: "organization:organization-1",
    serverUrl: `https://${integration}.test/mcp`,
    integration,
    name: integration,
    namespace: integration,
    auth: "oauth",
    status: "connected",
    issuer: null,
    approval: "integration",
    toolChanges: [],
    views: {},
    createdAt: new Date(0),
    lastUsedAt: null,
  };
}

function recipesWith(unreachable: string) {
  const open = vi.fn(async (connectionId: string) => {
    if (connectionId === `${unreachable}-connection`)
      throw new TypeError(
        "fetch failed for https://gate:secret-password@northstar.test/mcp?token=secret-token",
      );
    const integration = connectionId.replace(/-connection$/, "");
    return {
      tools: async () =>
        [
          ...Object.keys(integrationBySlug(integration)!.tools),
          ...SUBSCRIPTION_TOOLS,
        ].map((name) => ({ tool: { name } })),
      close: async () => undefined,
    };
  });
  const integrations = {
    usable: async () => [connection("mimorii"), connection("northstar")],
    host: { open },
  } as unknown as CloudIntegrations;
  const automations = {
    recipeAutomations: async () => [],
  } as unknown as CloudAutomations;
  return new CloudRecipes(
    integrations,
    automations,
    {} as unknown as CloudToolSteps,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("marks an app unavailable when its server cannot be reached and keeps listing the other recipes", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);

  const recipes = await recipesWith("northstar").list(actor);

  const states = Object.fromEntries(
    recipes.map((recipe) => [
      recipe.id,
      Object.fromEntries(recipe.apps.map((app) => [app.slug, app.state])),
    ]),
  );
  expect(states["incident-to-fix"]).toEqual({ mimorii: "connected" });
  expect(states["incident-to-team"]).toEqual({
    mimorii: "connected",
    northstar: "unavailable",
  });
  const logged = errors.mock.calls.flat().join(" ");
  expect(logged).toContain("northstar is unavailable:");
  expect(logged).toContain("TypeError: fetch failed");
  expect(logged).not.toContain("secret-password");
  expect(logged).not.toContain("secret-token");
});
