import {
  getMcpPreset,
  listMcpPresets,
  MCP_PRESETS,
  THIRD_PARTY_MCP_PRESETS,
} from "./presets.ts";

const DEFAULT_MCP_OAUTH_REDIRECT_URL = "http://127.0.0.1:43110/oauth/callback";

describe("getMcpPreset", () => {
  it("returns a known preset by id", () => {
    expect(getMcpPreset("github-remote")).toMatchObject({
      id: "github-remote",
      server: {
        id: "github",
        transport: {
          type: "streamable-http",
          url: "https://api.githubcopilot.com/mcp/",
        },
        auth: {
          type: "bearer",
          tokenEnv: "GITHUB_PERSONAL_ACCESS_TOKEN",
        },
      },
    });
  });

  it("uses upstream GitHub Docker token environment naming", () => {
    expect(getMcpPreset("github-local-docker")).toMatchObject({
      server: {
        transport: {
          type: "stdio",
          command: "docker",
          args: [
            "run",
            "-i",
            "--rm",
            "-e",
            "GITHUB_PERSONAL_ACCESS_TOKEN",
            "ghcr.io/github/github-mcp-server",
          ],
          env: {
            GITHUB_PERSONAL_ACCESS_TOKEN: "${env:GITHUB_PERSONAL_ACCESS_TOKEN}",
          },
        },
      },
    });
  });

  it("uses an isolated Chrome DevTools profile by default", () => {
    expect(getMcpPreset("chrome-devtools")).toMatchObject({
      server: {
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "chrome-devtools-mcp@latest", "--isolated"],
        },
      },
    });
  });

  it("defines curated hosted MCP presets with current upstream transports", () => {
    expect(listMcpPresets().map((preset) => preset.id)).toEqual(
      expect.arrayContaining([
        "context7-docs",
        "firecrawl-web",
        "linear-remote",
        "figma-remote",
        "notion-remote",
        "sentry-remote",
        "supabase-remote",
        "gitlab-remote",
      ]),
    );

    expect(getMcpPreset("context7-docs")).toMatchObject({
      server: {
        id: "context7",
        transport: {
          type: "streamable-http",
          url: "https://mcp.context7.com/mcp",
        },
        auth: {
          type: "headers",
          envHeaders: {
            CONTEXT7_API_KEY: "CONTEXT7_API_KEY",
          },
        },
      },
    });
    expect(getMcpPreset("firecrawl-web")).toMatchObject({
      server: {
        id: "firecrawl",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "firecrawl-mcp@latest"],
          env: {
            FIRECRAWL_API_KEY: "${env:FIRECRAWL_API_KEY}",
          },
        },
      },
    });
    expect(getMcpPreset("linear-remote")).toMatchObject({
      server: {
        id: "linear",
        transport: {
          type: "streamable-http",
          url: "https://mcp.linear.app/mcp",
          legacySseFallback: true,
        },
        auth: {
          type: "oauth",
          redirectUrl: DEFAULT_MCP_OAUTH_REDIRECT_URL,
          scopes: ["read", "write"],
        },
      },
    });
    expect(getMcpPreset("figma-remote")).toMatchObject({
      server: {
        id: "figma",
        transport: {
          type: "streamable-http",
          url: "https://mcp.figma.com/mcp",
        },
        auth: {
          type: "oauth",
          redirectUrl: DEFAULT_MCP_OAUTH_REDIRECT_URL,
          scopes: ["mcp:connect"],
        },
      },
    });
    expect(getMcpPreset("notion-remote")).toMatchObject({
      server: {
        id: "notion",
        transport: {
          type: "streamable-http",
          url: "https://mcp.notion.com/mcp",
          legacySseFallback: true,
        },
        auth: {
          type: "oauth",
          redirectUrl: DEFAULT_MCP_OAUTH_REDIRECT_URL,
        },
      },
    });
    expect(getMcpPreset("sentry-remote")).toMatchObject({
      server: {
        id: "sentry",
        transport: {
          type: "streamable-http",
          url: "https://mcp.sentry.dev/mcp",
        },
        auth: {
          type: "oauth",
          redirectUrl: DEFAULT_MCP_OAUTH_REDIRECT_URL,
          scopes: ["org:read", "project:write", "team:write", "event:write"],
        },
      },
    });
    expect(getMcpPreset("supabase-remote")).toMatchObject({
      server: {
        id: "supabase",
        transport: {
          type: "streamable-http",
          url: "https://mcp.supabase.com/mcp",
        },
        auth: {
          type: "oauth",
          redirectUrl: DEFAULT_MCP_OAUTH_REDIRECT_URL,
          scopes: expect.arrayContaining([
            "organizations:read",
            "projects:read",
            "database:read",
            "database:write",
          ]),
        },
      },
    });
    expect(getMcpPreset("gitlab-remote")).toMatchObject({
      server: {
        id: "gitlab",
        transport: {
          type: "streamable-http",
          url: "https://gitlab.com/api/v4/mcp",
        },
        auth: {
          type: "oauth",
          redirectUrl: DEFAULT_MCP_OAUTH_REDIRECT_URL,
          scopes: ["mcp"],
        },
      },
    });
  });

  it("returns undefined for unknown, empty, null, and undefined ids", () => {
    expect(getMcpPreset("unknown")).toBeUndefined();
    expect(getMcpPreset("")).toBeUndefined();
    expect(getMcpPreset(null as unknown as string)).toBeUndefined();
    expect(getMcpPreset(undefined as unknown as string)).toBeUndefined();
  });
});

describe("PurePortal presets", () => {
  it("come first, generated from the catalogue", () => {
    expect(MCP_PRESETS[0]?.id).toBe("mimorii");
    expect(getMcpPreset("mimorii")).toMatchObject({
      title: "Mimorii",
      server: {
        id: "mimorii",
        preset: "mimorii",
        transport: {
          type: "streamable-http",
          url: "https://mimorii.app/mcp",
        },
        auth: {
          type: "oauth",
          redirectUrl: DEFAULT_MCP_OAUTH_REDIRECT_URL,
          scopes: ["mcp:read", "mcp:write"],
        },
        toolOverrides: {
          search_incidents: {
            effect: "read",
            riskLevel: "low",
            readOnlyInAskMode: true,
          },
          add_incident_note: {
            effect: "write",
            riskLevel: "medium",
            readOnlyInAskMode: false,
          },
        },
      },
    });
    expect(getMcpPreset("mimorii")?.server.auth).not.toHaveProperty("clientId");
  });

  it("take limits from the catalogue's per-tool settings", () => {
    expect(MCP_PRESETS.slice(0, 2).map((preset) => preset.id)).toEqual([
      "mimorii",
      "perfect-cut",
    ]);
    expect(getMcpPreset("perfect-cut")).toMatchObject({
      title: "Perfect Cut",
      server: {
        transport: {
          type: "streamable-http",
          url: "https://perfect-cut.app/mcp",
        },
        timeoutMs: 45_000,
        maxResponseChars: 120_000,
        toolOverrides: {
          adjust_inventory_stock: { effect: "write", riskLevel: "high" },
          show_cutting_plan: { effect: "read", readOnlyInAskMode: true },
        },
      },
    });
  });

  it("keep a paired LAN app's token in the keychain", () => {
    expect(getMcpPreset("hearth")).toMatchObject({
      title: "Hearth",
      server: {
        enabled: false,
        preset: "hearth",
        transport: {
          type: "streamable-http",
          url: "${env:HEARTH_ORIGIN}/mcp",
        },
        auth: { type: "bearer", tokenKeychain: "hearth" },
        timeoutMs: 30_000,
        maxResponseChars: 80_000,
        toolOverrides: {
          list_devices: { effect: "read", readOnlyInAskMode: true },
          delete_device: { effect: "write", riskLevel: "high" },
        },
      },
    });
  });

  it("always ask before tools the catalogue marks for approval", () => {
    const overrides = getMcpPreset("lecka")?.server.toolOverrides;

    expect(overrides?.cancel_reservation).toMatchObject({
      riskLevel: "high",
      approval: "always",
    });
    expect(overrides?.close_day).toMatchObject({ approval: "always" });
    expect(overrides?.list_tables).not.toHaveProperty("approval");
  });

  it("stay out of the third-party presets", () => {
    expect(
      THIRD_PARTY_MCP_PRESETS.filter((preset) =>
        ["mimorii", "perfect-cut", "hearth"].includes(preset.id),
      ),
    ).toEqual([]);
  });
});

describe("listMcpPresets", () => {
  it("returns all presets in inventory order", () => {
    expect(listMcpPresets().map((preset) => preset.id)).toEqual(
      MCP_PRESETS.map((preset) => preset.id),
    );
  });

  it("returns editable preset copies without mutating the static inventory", () => {
    const listed = listMcpPresets();
    const serper = listed.find((preset) => preset.id === "serper-search");
    const source = MCP_PRESETS.find((preset) => preset.id === "serper-search");

    expect(serper).toBeDefined();
    expect(source).toBeDefined();
    expect(serper).not.toBe(source);
    expect(serper?.server).not.toBe(source?.server);
    expect(serper?.server.transport).not.toBe(source?.server.transport);
    expect(serper?.server.cache).not.toBe(source?.server.cache);

    if (serper?.server.transport.type !== "stdio") {
      throw new Error("expected serper stdio transport");
    }

    serper.server.transport.args?.push("--verbose");
    serper.server.cache!.ttlMs = 1;

    expect(source?.server.transport).toMatchObject({
      type: "stdio",
      args: ["-y", "serper-search-mcp@latest"],
    });
    expect(source?.server.cache).toMatchObject({
      enabled: true,
      ttlMs: 900_000,
      forceRefresh: false,
    });
  });

  it("returns fresh copies on every call", () => {
    const first = listMcpPresets();
    const second = listMcpPresets();

    expect(first).not.toBe(second);
    expect(first[0]).not.toBe(second[0]);
    expect(first[0]?.server).not.toBe(second[0]?.server);
    expect(first[0]?.server.transport).not.toBe(second[0]?.server.transport);
  });
});
