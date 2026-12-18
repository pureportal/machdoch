import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("reads and changes settings at every scope", async () => {
  const { send, teamId } = context;
  expect(await (await send("personal-settings")).json()).toEqual({});
  const personal = await send("personal-settings", {
    method: "PATCH",
    body: { reviewDiffLayout: "split", agentHarness: "codex" },
  });
  expect(await personal.json()).toEqual({
    reviewDiffLayout: "split",
    agentHarness: "codex",
  });
  const invalid = await send("personal-settings", {
    method: "PATCH",
    body: { reviewDiffLayout: "sideways" },
  });
  expect(invalid.status).toBe(422);

  const organization = await send("organization-settings", {
    method: "PATCH",
    body: { projectUpdateCadence: "biweekly", agentInstructions: "Be brief." },
  });
  expect(await organization.json()).toEqual({
    projectUpdateCadence: "biweekly",
    agentInstructions: "Be brief.",
  });

  const team = await send(`teams/${teamId}/settings`, {
    method: "PATCH",
    body: { agentInstructions: "Use TypeScript." },
  });
  expect(await team.json()).toEqual({ agentInstructions: "Use TypeScript." });
  expect(await (await send(`teams/${teamId}/settings`)).json()).toEqual({
    agentInstructions: "Use TypeScript.",
  });
});

it("replaces the sidebar layout", async () => {
  const { send } = context;
  expect(await (await send("sidebar-preferences")).json()).toEqual({
    items: [],
    hiddenSections: [],
    hiddenTeamIds: [],
  });
  const layout = {
    items: [{ id: "my_issues", placement: "more" }],
    hiddenSections: ["devices"],
    hiddenTeamIds: [],
  };
  const saved = await send("sidebar-preferences", {
    method: "PUT",
    body: layout,
  });
  expect(await saved.json()).toEqual(layout);
  expect(await (await send("sidebar-preferences")).json()).toEqual(layout);
});
