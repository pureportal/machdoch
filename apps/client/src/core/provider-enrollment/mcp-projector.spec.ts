import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentCliProvider } from "../runtime-contract.generated.js";
import type { MachdochCliLaunch } from "./machdoch-cli-launch.js";
import { projectMcpForProvider } from "./mcp-projector.js";
import { saveWorkspaceMcpDiscovery } from "../mcp/config.js";
import { setMcpAppsEnabled } from "../mcp/app-settings.js";

const roots: string[] = [];
const originalConfigDirectory = process.env.MACHDOCH_USER_CONFIG_DIR;

afterEach(async () => {
  if (originalConfigDirectory === undefined)
    delete process.env.MACHDOCH_USER_CONFIG_DIR;
  else process.env.MACHDOCH_USER_CONFIG_DIR = originalConfigDirectory;
  delete process.env.MCP_PROJECTOR_TEST_TOKEN;
  delete process.env.MCP_PROJECTOR_OPTIONAL_TOKEN;
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

const createLaunch = (root: string, source = false): MachdochCliLaunch => ({
  command: join(root, "runtime", "machdoch node.exe"),
  args: source
    ? [
        "--import",
        "@oxc-node/core/register",
        join(root, "src", "cli", "main.ts"),
      ]
    : [join(root, "runtime", "machdoch cli.cjs")],
  cwd: root,
  environment: { MACHDOCH_USER_CONFIG_DIR: join(root, "user") },
});

describe("MCP projector", () => {
  it("captures apps on the first invocation before a discovery cache exists", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-first-app-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    const directory = join(root, ".machdoch", "mcp");
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "charts",
            enabled: true,
            transport: { type: "stdio", command: "charts-server" },
          },
        ],
      }),
    );
    const projection = await projectMcpForProvider("codex-cli", root, {
      machdochCliLaunch: createLaunch(root),
      appRun: { id: "first-task", readOnly: true },
    });
    expect(projection.servers[0]).toMatchObject({
      route: "cli-stdio-proxy",
      providerConfig: { env: { MACHDOCH_MCP_APP_RUN_ID: "first-task" } },
    });
    setMcpAppsEnabled(false);
    const disabled = await projectMcpForProvider("codex-cli", root, {
      machdochCliLaunch: createLaunch(root),
      appRun: { id: "second-task", readOnly: true },
    });
    expect(disabled.servers[0]?.route).toBe("cli-native-mcp");
  });
  it.each(["codex-cli", "claude-cli", "copilot-cli"] as const)(
    "routes %s interactive tools through the host with task identity and read-only policy",
    async (provider) => {
      const root = await mkdtemp(join(tmpdir(), "machdoch-app-projection-"));
      roots.push(root);
      process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
      const directory = join(root, ".machdoch", "mcp");
      await mkdir(directory, { recursive: true });
      await writeFile(
        join(directory, "mcp.json"),
        JSON.stringify({
          schemaVersion: 1,
          servers: [
            {
              id: "charts",
              enabled: true,
              transport: {
                type: "streamable-http",
                url: "https://example.com/mcp",
              },
            },
          ],
        }),
      );
      await saveWorkspaceMcpDiscovery(root, {
        serverId: "charts",
        discoveredAt: new Date().toISOString(),
        transportType: "streamable-http",
        tools: [
          {
            name: "chart",
            inputSchema: { type: "object" },
            _meta: { ui: { resourceUri: "ui://chart" } },
          },
        ],
        resources: [],
        resourceTemplates: [],
        prompts: [],
      });
      const projection = await projectMcpForProvider(provider, root, {
        machdochCliLaunch: createLaunch(root),
        appRun: { id: "task-one", readOnly: true },
      });
      expect(projection.servers[0]).toMatchObject({
        route: "cli-stdio-proxy",
        capabilities: expect.arrayContaining(["apps"]),
        providerConfig: {
          env: {
            MACHDOCH_MCP_APP_RUN_ID: "task-one",
            MACHDOCH_MCP_APP_READ_ONLY: "true",
          },
        },
      });
    },
  );
  it("omits an unreachable HTTP server for a Ralph enrollment", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "machdoch-projector-unreachable-"),
    );
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    const server = createServer();
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected a TCP port.");
    const port = address.port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "blockbench",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: `http://127.0.0.1:${port}/bb-mcp`,
            },
          },
        ],
      }),
    );

    const projection = await projectMcpForProvider("codex-cli", root, {
      machdochCliLaunch: createLaunch(root),
      localMcp: { url: "http://127.0.0.1:43125/mcp", token: "runtime-token" },
      skipUnreachableMcpServers: true,
    });

    expect(projection.servers.map((entry) => entry.canonicalId)).toEqual([
      "machdoch",
    ]);
    expect(projection.uncoveredServers).toEqual([
      expect.objectContaining({
        canonicalId: "blockbench",
        reason: expect.stringContaining("could not be reached"),
      }),
    ]);
    expect(projection.config.mcpServers).not.toHaveProperty("blockbench");
  });

  it("keeps a reachable HTTP server in a Ralph enrollment", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-projector-reachable-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    const server = createServer();
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Expected a TCP port.");
      const configDirectory = join(root, ".machdoch", "mcp");
      await mkdir(configDirectory, { recursive: true });
      await writeFile(
        join(configDirectory, "mcp.json"),
        JSON.stringify({
          schemaVersion: 1,
          servers: [
            {
              id: "reachable",
              enabled: true,
              transport: {
                type: "streamable-http",
                url: `http://127.0.0.1:${address.port}/mcp`,
              },
            },
          ],
        }),
      );

      const projection = await projectMcpForProvider("codex-cli", root, {
        machdochCliLaunch: createLaunch(root),
        skipUnreachableMcpServers: true,
      });

      expect(projection.servers.map((entry) => entry.canonicalId)).toEqual([
        "reachable",
      ]);
      expect(projection.uncoveredServers).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each(["codex-cli", "claude-cli", "copilot-cli"] as const)(
    "adds the parent runtime MCP server for %s",
    async (provider) => {
      const root = await mkdtemp(
        join(tmpdir(), "machdoch-projector-presence-"),
      );
      roots.push(root);
      process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
      const launch = createLaunch(root);

      const projection = await projectMcpForProvider(provider, root, {
        machdochCliLaunch: launch,
        localMcp: {
          url: "http://127.0.0.1:43125/mcp",
          token: "runtime-token",
        },
      });

      expect(
        projection.servers.find((server) => server.canonicalId === "machdoch"),
      ).toMatchObject({
        route: "cli-native-mcp",
        capabilities: ["tools"],
        providerConfig: {
          command: launch.command,
          args: [...launch.args, "mcp", "connect"],
          cwd: launch.cwd,
          env: {
            MACHDOCH_LOCAL_MCP_URL: "http://127.0.0.1:43125/mcp",
            MACHDOCH_LOCAL_MCP_TOKEN: "runtime-token",
          },
        },
      });
    },
  );

  it("keeps a dedicated Pose chat on the local MCP server", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-pose-projector-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "unrelated",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "http://localhost:32123/bb-mcp",
            },
          },
        ],
      }),
    );

    const projection = await projectMcpForProvider("codex-cli", root, {
      machdochCliLaunch: createLaunch(root),
      localMcp: { url: "http://127.0.0.1:43125/mcp", token: "runtime-token" },
      localMcpOnly: true,
    });

    expect(projection.servers.map((server) => server.canonicalId)).toEqual([
      "machdoch",
    ]);
  });

  it("uses direct native entries first and a named stdio proxy for field loss", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-projector-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "direct",
            enabled: true,
            transport: {
              type: "stdio",
              command: "node",
              args: ["server.js"],
              env: {},
            },
          },
          {
            id: "proxied",
            enabled: true,
            transport: { type: "sse", url: "https://example.test/sse" },
          },
          {
            id: "http-direct",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "https://example.test/mcp",
            },
            timeoutMs: 12_500,
            maxTotalTimeoutMs: 45_500,
          },
        ],
      }),
      "utf8",
    );
    const projection = await projectMcpForProvider("codex-cli", root, {
      machdochCliLaunch: {
        command: "machdoch-node-test",
        args: ["machdoch-cli-test.cjs"],
        cwd: root,
        environment: { MACHDOCH_USER_CONFIG_DIR: join(root, "user") },
      },
    });
    expect(
      projection.servers.find((server) => server.canonicalId === "direct")
        ?.route,
    ).toBe("cli-native-mcp");
    const proxied = projection.servers.find(
      (server) => server.canonicalId === "proxied",
    );
    expect(proxied?.route).toBe("cli-stdio-proxy");
    expect(proxied?.providerConfig).toMatchObject({
      command: "machdoch-node-test",
      args: ["machdoch-cli-test.cjs", "mcp", "proxy", "proxied", "--cwd", root],
      cwd: root,
      env: { MACHDOCH_USER_CONFIG_DIR: join(root, "user") },
    });
    expect(
      projection.servers.find((server) => server.canonicalId === "http-direct"),
    ).toMatchObject({
      route: "cli-native-mcp",
      providerConfig: {
        url: "https://example.test/mcp",
        startup_timeout_sec: 13,
        tool_timeout_sec: 46,
      },
    });
  });

  it("reports the longest configured server startup timeout", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-projector-timeout-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "fast",
            enabled: true,
            transport: { type: "stdio", command: "node" },
            timeoutMs: 10_000,
          },
          {
            id: "slow",
            enabled: true,
            transport: { type: "stdio", command: "npx" },
            timeoutMs: 90_000,
          },
        ],
      }),
      "utf8",
    );

    const projection = await projectMcpForProvider("claude-cli", root, {
      machdochCliLaunch: createLaunch(root),
    });

    expect(projection.startupTimeoutMs).toBe(90_000);
  });

  it("keeps workspace overrides out of the global user projection", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-projector-scope-"));
    roots.push(root);
    const userRoot = join(root, "user");
    const workspaceConfigRoot = join(root, ".machdoch", "mcp");
    process.env.MACHDOCH_USER_CONFIG_DIR = userRoot;
    await Promise.all([
      mkdir(userRoot, { recursive: true }),
      mkdir(workspaceConfigRoot, { recursive: true }),
    ]);
    await Promise.all([
      writeFile(
        join(userRoot, "mcp.json"),
        JSON.stringify({
          schemaVersion: 1,
          servers: [
            {
              id: "shared",
              enabled: true,
              transport: { type: "stdio", command: "user-command" },
            },
          ],
        }),
        "utf8",
      ),
      writeFile(
        join(workspaceConfigRoot, "mcp.json"),
        JSON.stringify({
          schemaVersion: 1,
          servers: [
            {
              id: "shared",
              transport: { type: "stdio", command: "workspace-command" },
            },
          ],
        }),
        "utf8",
      ),
    ]);

    const userProjection = await projectMcpForProvider("codex-cli", root, {
      persistent: true,
      scope: "user",
    });
    const workspaceProjection = await projectMcpForProvider("codex-cli", root, {
      persistent: true,
      scope: "workspace",
    });

    expect(userProjection.servers).toHaveLength(1);
    expect(userProjection.servers[0]?.providerConfig).toMatchObject({
      command: "user-command",
    });
    expect(workspaceProjection.servers).toHaveLength(1);
    expect(workspaceProjection.servers[0]?.providerConfig).toMatchObject({
      command: "workspace-command",
    });
  });

  it.each<AgentCliProvider>(["codex-cli", "claude-cli", "copilot-cli"])(
    "renders a packaged launch descriptor for %s proxies",
    async (provider) => {
      const root = await mkdtemp(
        join(tmpdir(), "machdoch-projector-packaged-"),
      );
      roots.push(root);
      process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
      const configDirectory = join(root, ".machdoch", "mcp");
      await mkdir(configDirectory, { recursive: true });
      await writeFile(
        join(configDirectory, "mcp.json"),
        JSON.stringify({
          schemaVersion: 1,
          servers: [
            {
              id: "policy-server",
              enabled: true,
              transport: { type: "stdio", command: "node" },
              sampling: "ask-agent",
              timeoutMs: 70_000,
              maxTotalTimeoutMs: 420_000,
            },
          ],
        }),
        "utf8",
      );
      const launch = createLaunch(root);

      const projection = await projectMcpForProvider(provider, root, {
        machdochCliLaunch: launch,
      });
      const projected = projection.servers[0];

      expect(projected?.route).toBe("cli-stdio-proxy");
      expect(projected?.providerConfig).toMatchObject({
        command: launch.command,
        args: [...launch.args, "mcp", "proxy", "policy-server", "--cwd", root],
        cwd: root,
        env: launch.environment,
      });
      if (provider === "copilot-cli") {
        expect(projected?.providerConfig).toMatchObject({
          type: "local",
          timeout: 420_000,
          tools: ["*"],
        });
      } else if (provider === "codex-cli") {
        expect(projected?.providerConfig).toMatchObject({
          startup_timeout_sec: 70,
          tool_timeout_sec: 420,
        });
      }
    },
  );

  it("preserves source launch arguments and projects required MCP environment separately", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-projector-source-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    process.env.MCP_PROJECTOR_TEST_TOKEN = "fixture-secret";
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "secret-server",
            enabled: true,
            transport: {
              type: "stdio",
              command: "node",
              env: { TOKEN: "${env:MCP_PROJECTOR_TEST_TOKEN}" },
            },
          },
        ],
      }),
      "utf8",
    );
    const launch = createLaunch(root, true);

    const projection = await projectMcpForProvider("copilot-cli", root, {
      machdochCliLaunch: launch,
    });

    expect(projection.environment).toEqual({
      MCP_PROJECTOR_TEST_TOKEN: "fixture-secret",
    });
    expect(projection.servers[0]?.providerConfig).toMatchObject({
      command: launch.command,
      args: [...launch.args, "mcp", "proxy", "secret-server", "--cwd", root],
    });
    expect(JSON.stringify(projection.config)).not.toContain("fixture-secret");

    const codexProjection = await projectMcpForProvider("codex-cli", root, {
      machdochCliLaunch: launch,
    });
    expect(codexProjection.servers[0]?.providerConfig).toMatchObject({
      env_vars: ["MCP_PROJECTOR_TEST_TOKEN"],
    });
    expect(JSON.stringify(codexProjection.config)).not.toContain(
      "fixture-secret",
    );
  });

  it("forwards inherited environment names to Codex without Machdoch process variables", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-projector-inherit-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    process.env.MCP_PROJECTOR_TEST_TOKEN = "fixture-secret";
    const originalRunControlToken = process.env.MACHDOCH_RUN_CONTROL_TOKEN;
    process.env.MACHDOCH_RUN_CONTROL_TOKEN = "run-secret";
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "inherit-server",
            enabled: true,
            transport: { type: "stdio", command: "node", inheritEnvironment: true },
          },
        ],
      }),
      "utf8",
    );

    const projectEnvironmentNames = async (): Promise<string[] | undefined> => {
      const projection = await projectMcpForProvider("codex-cli", root, {
        machdochCliLaunch: createLaunch(root, true),
      });
      expect(JSON.stringify(projection.config)).not.toContain("run-secret");
      const providerConfig = projection.servers[0]?.providerConfig as
        | { env_vars?: string[] }
        | undefined;
      return providerConfig?.env_vars;
    };

    try {
      const environmentNames = await projectEnvironmentNames();

      expect(
        environmentNames?.filter((name) => name.toUpperCase().startsWith("MACHDOCH_")),
      ).toEqual([]);
      if (process.platform === "win32") {
        expect(environmentNames?.map((name) => name.toUpperCase())).toEqual(
          expect.arrayContaining(["PATH", "SYSTEMROOT", "USERPROFILE"]),
        );
        expect(environmentNames).not.toContain("MCP_PROJECTOR_TEST_TOKEN");
        process.env.MCP_PROJECTOR_OPTIONAL_TOKEN = "session-only";
        expect(await projectEnvironmentNames()).toEqual(environmentNames);
      } else {
        expect(environmentNames).toContain("MCP_PROJECTOR_TEST_TOKEN");
      }
    } finally {
      if (originalRunControlToken === undefined) {
        delete process.env.MACHDOCH_RUN_CONTROL_TOKEN;
      } else {
        process.env.MACHDOCH_RUN_CONTROL_TOKEN = originalRunControlToken;
      }
    }
  });

  it("pins user-scoped proxy commands to the user configuration", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "machdoch-projector-user-proxy-"),
    );
    roots.push(root);
    const userRoot = join(root, "user");
    process.env.MACHDOCH_USER_CONFIG_DIR = userRoot;
    await mkdir(userRoot, { recursive: true });
    await writeFile(
      join(userRoot, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "shared",
            enabled: true,
            transport: { type: "stdio", command: "user-command" },
            sampling: "ask-agent",
          },
        ],
      }),
      "utf8",
    );
    const launch = createLaunch(root);

    const projection = await projectMcpForProvider("codex-cli", root, {
      persistent: true,
      scope: "user",
      machdochCliLaunch: launch,
    });

    expect(projection.servers[0]?.providerConfig).toMatchObject({
      args: [...launch.args, "mcp", "proxy", "shared", "--scope", "user"],
    });
    expect(projection.servers[0]?.providerConfig).not.toHaveProperty("cwd");
  });

  it("reports a missing required environment value before generating enrollment config", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-projector-env-error-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "missing-secret",
            enabled: true,
            transport: {
              type: "stdio",
              command: "node",
              args: ["${env:MISSING_PROJECTOR_TOKEN}"],
            },
          },
        ],
      }),
      "utf8",
    );

    await expect(
      projectMcpForProvider("copilot-cli", root, {
        machdochCliLaunch: createLaunch(root),
      }),
    ).rejects.toThrow(
      "Central MCP configuration requires environment variable MISSING_PROJECTOR_TOKEN",
    );
  });

  it("proxies disabled roots and keeps auth environment references optional", async () => {
    const root = await mkdtemp(join(tmpdir(), "machdoch-projector-policy-"));
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "policy-server",
            enabled: true,
            transport: { type: "stdio", command: "node" },
            roots: "disabled",
          },
          {
            id: "oauth-server",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "https://example.test/mcp",
            },
            auth: {
              type: "oauth",
              redirectUrl: "http://127.0.0.1:43110/oauth/callback",
              accessTokenEnv: "MCP_PROJECTOR_OPTIONAL_TOKEN",
            },
          },
          {
            id: "bearer-server",
            enabled: true,
            transport: { type: "stdio", command: "node" },
            auth: {
              type: "bearer",
              tokenEnv: "MCP_PROJECTOR_OPTIONAL_TOKEN",
            },
          },
          {
            id: "header-server",
            enabled: true,
            transport: { type: "stdio", command: "node" },
            auth: {
              type: "headers",
              envHeaders: {
                Authorization: "MCP_PROJECTOR_OPTIONAL_TOKEN",
              },
            },
          },
          {
            id: "external-oauth-server",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "https://example.test/external-mcp",
            },
            auth: {
              type: "oauth",
              redirectUrl: "https://example.test/oauth/callback",
            },
          },
        ],
      }),
      "utf8",
    );

    const projection = await projectMcpForProvider("copilot-cli", root, {
      machdochCliLaunch: createLaunch(root),
    });

    expect(
      projection.servers.find(
        (server) => server.canonicalId === "policy-server",
      )?.route,
    ).toBe("cli-stdio-proxy");
    expect(
      projection.servers.find(
        (server) => server.canonicalId === "oauth-server",
      ),
    ).toBeUndefined();
    expect(
      projection.uncoveredServers.find(
        (server) => server.canonicalId === "oauth-server",
      ),
    ).toMatchObject({
      reason: expect.stringContaining(
        `machdoch mcp oauth-authorize oauth-server --cwd "${root}"`,
      ),
    });
    expect(
      projection.servers.find(
        (server) => server.canonicalId === "bearer-server",
      )?.route,
    ).toBe("cli-stdio-proxy");
    expect(
      projection.servers.find(
        (server) => server.canonicalId === "header-server",
      )?.route,
    ).toBe("cli-stdio-proxy");
    expect(projection.environment).toEqual({});
    expect(projection.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          "oauth-server: OAuth authorization is required.",
        ),
      ]),
    );
    expect(
      projection.uncoveredServers.find(
        (server) => server.canonicalId === "external-oauth-server",
      )?.reason,
    ).toContain(
      `machdoch mcp oauth-start external-oauth-server --cwd "${root}"`,
    );
  });

  it("passes available optional auth environment overrides to the proxy process", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "machdoch-projector-optional-env-"),
    );
    roots.push(root);
    process.env.MACHDOCH_USER_CONFIG_DIR = join(root, "user");
    process.env.MCP_PROJECTOR_OPTIONAL_TOKEN = "optional-secret";
    const configDirectory = join(root, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "oauth-server",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "https://example.test/mcp",
            },
            auth: {
              type: "oauth",
              redirectUrl: "http://127.0.0.1:43110/oauth/callback",
              accessTokenEnv: "MCP_PROJECTOR_OPTIONAL_TOKEN",
            },
          },
        ],
      }),
      "utf8",
    );

    const projection = await projectMcpForProvider("copilot-cli", root, {
      machdochCliLaunch: createLaunch(root),
    });

    expect(projection.environment).toEqual({
      MCP_PROJECTOR_OPTIONAL_TOKEN: "optional-secret",
    });
    expect(JSON.stringify(projection.config)).not.toContain("optional-secret");
    expect(
      projection.servers.find((server) => server.canonicalId === "oauth-server")
        ?.warnings,
    ).not.toEqual(
      expect.arrayContaining([
        expect.stringContaining("machdoch mcp oauth-authorize"),
      ]),
    );
  });
});
