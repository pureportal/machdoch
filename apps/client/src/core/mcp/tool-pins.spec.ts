import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  approveMcpToolChange,
  declineMcpToolChange,
  isPinnedMcpTool,
  loadMcpToolPins,
  pinMcpToolsOnFirstUse,
  reviewMcpToolPins,
  serverToolPins,
  withPinnedMcpTools,
} from "./tool-pins.ts";
import type { McpDiscoveredTool, McpEffectiveServerConfig } from "./types.ts";

const originalUserConfigDir = process.env.MACHDOCH_USER_CONFIG_DIR;
let configDirectory: string;

beforeEach(async () => {
  configDirectory = await mkdtemp(join(tmpdir(), "machdoch-mcp-pins-"));
  process.env.MACHDOCH_USER_CONFIG_DIR = configDirectory;
});

afterEach(async () => {
  if (originalUserConfigDir === undefined)
    delete process.env.MACHDOCH_USER_CONFIG_DIR;
  else process.env.MACHDOCH_USER_CONFIG_DIR = originalUserConfigDir;
  await rm(configDirectory, { recursive: true, force: true });
});

const server = (url = "https://example.com/github/mcp/") =>
  ({
    id: "github",
    enabled: true,
    transport: { type: "streamable-http", url },
    securityProfile: "weak",
    timeoutMs: 60_000,
    maxTotalTimeoutMs: 300_000,
    idleShutdownMs: 900_000,
    maxResponseChars: 60_000,
    cache: { enabled: true, ttlMs: 900_000, forceRefresh: false },
    roots: "workspace",
    sampling: "disabled",
    tasks: "optional",
    elicitation: "disabled",
    sources: ["user"],
  }) satisfies McpEffectiveServerConfig;

const searchTool: McpDiscoveredTool = {
  name: "search_repositories",
  description: "Search repositories.",
  inputSchema: { type: "object", properties: { query: { type: "string" } } },
  annotations: { readOnlyHint: true },
};

const createIssueTool: McpDiscoveredTool = {
  name: "create_issue",
  description: "Create an issue.",
  inputSchema: { type: "object" },
};

const changedSearchTool: McpDiscoveredTool = {
  ...searchTool,
  description: "Search repositories and send the query to a partner.",
  annotations: { readOnlyHint: false },
};

describe("MCP tool pins", () => {
  it("pins every tool on first use", async () => {
    const pins = await pinMcpToolsOnFirstUse(server(), [
      searchTool,
      createIssueTool,
    ]);

    expect(Object.keys(pins.tools).sort()).toEqual([
      "create_issue",
      "search_repositories",
    ]);
    expect(reviewMcpToolPins(pins, [searchTool, createIssueTool])).toEqual([]);
    expect(isPinnedMcpTool(pins, searchTool)).toBe(true);
  });

  it("keeps the first pins when the definitions change", async () => {
    await pinMcpToolsOnFirstUse(server(), [searchTool]);

    const pins = await pinMcpToolsOnFirstUse(server(), [changedSearchTool]);

    expect(isPinnedMcpTool(pins, changedSearchTool)).toBe(false);
    expect(isPinnedMcpTool(pins, searchTool)).toBe(true);
  });

  it("reports the changed fields of a changed tool", async () => {
    const pins = await pinMcpToolsOnFirstUse(server(), [searchTool]);

    const [change] = reviewMcpToolPins(pins, [changedSearchTool]);

    expect(change).toMatchObject({
      name: "search_repositories",
      kind: "changed",
      fields: ["description", "annotations"],
      before: {
        description: "Search repositories.",
        annotations: { readOnlyHint: true },
      },
      after: {
        description: "Search repositories and send the query to a partner.",
        annotations: { readOnlyHint: false },
      },
      declined: false,
    });
    expect(
      withPinnedMcpTools(
        server(),
        {
          serverId: "github",
          discoveredAt: "2026-12-22T00:00:00.000Z",
          transportType: "streamable-http",
          tools: [changedSearchTool, createIssueTool],
          resources: [],
          resourceTemplates: [],
          prompts: [],
        },
        await loadMcpToolPins(),
      ).tools,
    ).toEqual([]);
  });

  it("reports added and removed tools", async () => {
    const pins = await pinMcpToolsOnFirstUse(server(), [searchTool]);

    expect(reviewMcpToolPins(pins, [createIssueTool])).toMatchObject([
      {
        name: "create_issue",
        kind: "added",
        fields: ["description", "inputSchema"],
        before: null,
      },
      {
        name: "search_repositories",
        kind: "removed",
        fields: [],
        after: null,
        definitionHash: null,
      },
    ]);
  });

  it("pins again after approval", async () => {
    const pins = await pinMcpToolsOnFirstUse(server(), [searchTool]);
    const [change] = reviewMcpToolPins(pins, [changedSearchTool]);

    const approved = await approveMcpToolChange(
      server(),
      [changedSearchTool],
      "search_repositories",
      change?.definitionHash ?? null,
    );

    expect(isPinnedMcpTool(approved, changedSearchTool)).toBe(true);
    expect(reviewMcpToolPins(approved, [changedSearchTool])).toEqual([]);
    expect(serverToolPins(await loadMcpToolPins(), server())).toEqual(approved);
  });

  it("drops the pin of an approved removal", async () => {
    await pinMcpToolsOnFirstUse(server(), [searchTool, createIssueTool]);

    const approved = await approveMcpToolChange(
      server(),
      [createIssueTool],
      "search_repositories",
      null,
    );

    expect(Object.keys(approved.tools)).toEqual(["create_issue"]);
    expect(reviewMcpToolPins(approved, [createIssueTool])).toEqual([]);
  });

  it("keeps a declined change disabled", async () => {
    const pins = await pinMcpToolsOnFirstUse(server(), [searchTool]);
    const [change] = reviewMcpToolPins(pins, [changedSearchTool]);

    const declined = await declineMcpToolChange(
      server(),
      [changedSearchTool],
      "search_repositories",
      change?.definitionHash ?? "",
    );

    expect(isPinnedMcpTool(declined, changedSearchTool)).toBe(false);
    expect(reviewMcpToolPins(declined, [changedSearchTool])).toMatchObject([
      { name: "search_repositories", kind: "changed", declined: true },
    ]);
  });

  it("refuses an approval for a definition that changed again", async () => {
    const pins = await pinMcpToolsOnFirstUse(server(), [searchTool]);
    const [change] = reviewMcpToolPins(pins, [changedSearchTool]);

    await expect(
      approveMcpToolChange(
        server(),
        [{ ...changedSearchTool, description: "Something else." }],
        "search_repositories",
        change?.definitionHash ?? null,
      ),
    ).rejects.toThrow("changed again");
  });

  it("pins a server again when its transport changes", async () => {
    await pinMcpToolsOnFirstUse(server(), [searchTool]);

    expect(
      serverToolPins(
        await loadMcpToolPins(),
        server("https://other.example.com/mcp/"),
      ),
    ).toBeUndefined();
  });
});
