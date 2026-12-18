import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  listRalphFlows,
  readRalphFlow,
  validateRalphFlow,
} from "../../ralph.ts";
import type { McpClientManager } from "../client.ts";
import type { IntegrationState } from "./connections.ts";
import {
  disableRecipe,
  disableRecipesUsing,
  enableRecipe,
  listRecipeStates,
} from "./recipes.ts";

const originalUserConfigDir = process.env.MACHDOCH_USER_CONFIG_DIR;
let directory: string;

const hearth: IntegrationState = {
  slug: "hearth",
  name: "Hearth",
  description: "Smart home hub with devices, scenes and dashboards.",
  defaultOrigin: null,
  origin: "http://192.168.1.20:8420",
  connected: true,
  managed: false,
  pairing: true,
};

const mimorii: IntegrationState = {
  slug: "mimorii",
  name: "Mimorii",
  description: "Uptime, server health and incidents.",
  defaultOrigin: "https://mimorii.app",
  origin: "https://mimorii.app",
  connected: true,
  managed: false,
  pairing: false,
};

const listed = (items: Array<{ id: string; title: string }>) => ({
  content: [],
  structuredContent: { items, nextCursor: null },
});

const fakeManager = (
  displays: Array<{ id: string; title: string }> = [
    { id: "4f1c1d1e-0000-4000-8000-000000000001", title: "Hall tablet" },
  ],
) => {
  const callTool = vi.fn(
    async (_root: string, _server: string, tool: string) =>
      tool === "list_scenes"
        ? listed([
            { id: "bright", title: "Bright" },
            { id: "evening", title: "Evening" },
          ])
        : listed(displays),
  );
  return { manager: { callTool } as unknown as McpClientManager, callTool };
};

const flowIds = async (): Promise<string[]> =>
  (await listRalphFlows(directory, { scope: "user" })).map((flow) => flow.id);

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "machdoch-recipes-"));
  process.env.MACHDOCH_USER_CONFIG_DIR = directory;
});

afterEach(async () => {
  if (originalUserConfigDir === undefined)
    delete process.env.MACHDOCH_USER_CONFIG_DIR;
  else process.env.MACHDOCH_USER_CONFIG_DIR = originalUserConfigDir;
  await rm(directory, { recursive: true, force: true });
});

describe("listRecipeStates", () => {
  it("offers a recipe once every piece with a server is connected", async () => {
    expect(await listRecipeStates(directory, [])).toEqual([]);
    expect(await listRecipeStates(directory, [hearth])).toEqual([
      { id: "home-control", name: "Home control", enabled: false },
    ]);
    expect(await listRecipeStates(directory, [hearth, mimorii])).toEqual([
      { id: "home-display", name: "Home display", enabled: false },
      { id: "home-control", name: "Home control", enabled: false },
    ]);
    expect(
      await listRecipeStates(directory, [
        hearth,
        { ...mimorii, connected: false },
      ]),
    ).toEqual([{ id: "home-control", name: "Home control", enabled: false }]);
  });
});

describe("enableRecipe", () => {
  it("installs the template as a workflow with the server's first items", async () => {
    const { manager, callTool } = fakeManager();

    await expect(
      enableRecipe({
        workspaceRoot: directory,
        id: "home-display",
        integrations: [hearth, mimorii],
        manager,
      }),
    ).resolves.toEqual({
      id: "home-display",
      name: "Home display",
      enabled: true,
    });
    expect(callTool).toHaveBeenCalledWith(directory, "hearth", "list_devices", {
      kind: "display",
    });
    const flow = await readRalphFlow(directory, "recipe-home-display", {
      scope: "user",
    });
    expect(validateRalphFlow(flow).valid).toBe(true);
    expect(flow.name).toBe("Home display");
    expect(
      Object.fromEntries(
        (flow.variables ?? []).map((variable) => [
          variable.name,
          variable.default,
        ]),
      ),
    ).toEqual({
      dashboard: "http://192.168.1.20:8420",
      display: "4f1c1d1e-0000-4000-8000-000000000001",
      scene: "bright",
    });
    expect(
      flow.blocks.flatMap((block) =>
        block.type === "MCP_TOOL"
          ? [[block.serverId, block.toolName, block.arguments]]
          : [],
      ),
    ).toEqual([
      ["hearth", "run_scene", { sceneId: "{{scene}}" }],
      [
        "hearth",
        "control_device",
        { deviceId: "{{display}}", on: true, url: "{{dashboard}}" },
      ],
    ]);
    expect(await listRecipeStates(directory, [hearth, mimorii])).toEqual([
      { id: "home-display", name: "Home display", enabled: true },
      { id: "home-control", name: "Home control", enabled: false },
    ]);
  });

  it("refuses a recipe whose pieces are missing", async () => {
    await expect(
      enableRecipe({
        workspaceRoot: directory,
        id: "home-display",
        integrations: [hearth],
        manager: fakeManager().manager,
      }),
    ).rejects.toThrow("Connect Mimorii first.");
    await expect(
      enableRecipe({
        workspaceRoot: directory,
        id: "home-display",
        integrations: [hearth, mimorii],
        manager: fakeManager([]).manager,
      }),
    ).rejects.toThrow("Hearth has no display.");
    await expect(
      enableRecipe({
        workspaceRoot: directory,
        id: "incident-to-team",
        integrations: [hearth, mimorii],
        manager: fakeManager().manager,
      }),
    ).rejects.toThrow("Machdoch has no recipe incident-to-team.");
    expect(await flowIds()).toEqual([]);
  });
});

describe("disableRecipe", () => {
  it("removes the workflow and keeps showing it until then", async () => {
    await enableRecipe({
      workspaceRoot: directory,
      id: "home-control",
      integrations: [hearth],
      manager: fakeManager().manager,
    });
    expect(await listRecipeStates(directory, [])).toEqual([
      { id: "home-control", name: "Home control", enabled: true },
    ]);

    await expect(
      disableRecipe({ workspaceRoot: directory, id: "home-control" }),
    ).resolves.toEqual({
      id: "home-control",
      name: "Home control",
      enabled: false,
    });
    expect(await flowIds()).toEqual([]);
    await expect(
      disableRecipe({ workspaceRoot: directory, id: "home-control" }),
    ).resolves.toMatchObject({ enabled: false });
  });

  it("removes every recipe that uses a disconnected app", async () => {
    const { manager } = fakeManager();
    await enableRecipe({
      workspaceRoot: directory,
      id: "home-control",
      integrations: [hearth],
      manager,
    });
    await enableRecipe({
      workspaceRoot: directory,
      id: "home-display",
      integrations: [hearth, mimorii],
      manager,
    });

    await disableRecipesUsing(directory, "mimorii");
    expect(await flowIds()).toEqual(["recipe-home-control"]);
    await disableRecipesUsing(directory, "hearth");
    expect(await flowIds()).toEqual([]);
  });
});
