import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listRalphFlows } from "../../ralph.ts";
import type { McpClientManager } from "../client.ts";
import { deleteKeychainSecret, readKeychainSecret } from "../keychain.ts";
import {
  connectIntegration,
  disconnectIntegration,
  listIntegrationStates,
} from "./connections.ts";
import { normalizeIntegrationOrigin } from "./origin.ts";
import { enableRecipe } from "./recipes.ts";

vi.mock("../keychain.ts", () => ({
  saveKeychainSecret: vi.fn(async () => undefined),
  readKeychainSecret: vi.fn(async () => null),
  deleteKeychainSecret: vi.fn(async () => undefined),
}));

const originalUserConfigDir = process.env.MACHDOCH_USER_CONFIG_DIR;
let directory: string;

const userConfigPath = (): string => join(directory, "mcp.json");

const readUserServers = async (): Promise<Array<Record<string, unknown>>> =>
  (
    JSON.parse(await readFile(userConfigPath(), "utf8")) as {
      servers: Array<Record<string, unknown>>;
    }
  ).servers;

const fakeManager = (): McpClientManager & {
  authorizeOAuth: ReturnType<typeof vi.fn>;
} =>
  ({
    closeServer: vi.fn(async () => undefined),
    authorizeOAuth: vi.fn(async (_root: string, serverId: string) => ({
      serverId,
      status: "authorized",
      configPath: userConfigPath(),
    })),
  }) as unknown as McpClientManager & {
    authorizeOAuth: ReturnType<typeof vi.fn>;
  };

const protectedResourceFetch = (resource: string) =>
  vi.fn<typeof fetch>(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    return url.pathname === "/.well-known/oauth-protected-resource/mcp"
      ? Response.json({ resource, authorization_servers: [url.origin] })
      : new Response(null, { status: 404 });
  });

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "machdoch-integrations-"));
  process.env.MACHDOCH_USER_CONFIG_DIR = directory;
});

afterEach(async () => {
  if (originalUserConfigDir === undefined)
    delete process.env.MACHDOCH_USER_CONFIG_DIR;
  else process.env.MACHDOCH_USER_CONFIG_DIR = originalUserConfigDir;
  await rm(directory, { recursive: true, force: true });
});

describe("normalizeIntegrationOrigin", () => {
  it("accepts a bare domain or an origin", () => {
    expect(normalizeIntegrationOrigin("status.example.com")).toBe(
      "https://status.example.com",
    );
    expect(normalizeIntegrationOrigin("http://127.0.0.1:4460")).toBe(
      "http://127.0.0.1:4460",
    );
  });

  it("rejects paths and plain http to other hosts", () => {
    expect(() =>
      normalizeIntegrationOrigin("https://status.example.com/mcp"),
    ).toThrow("Enter only the domain.");
    expect(() =>
      normalizeIntegrationOrigin("http://status.example.com"),
    ).toThrow("https://");
  });
});

describe("connectIntegration", () => {
  it("connects the hosted server through its protected resource metadata", async () => {
    const manager = fakeManager();
    const fetchFn = protectedResourceFetch("https://mimorii.app/mcp");

    await expect(
      connectIntegration({
        workspaceRoot: directory,
        slug: "mimorii",
        manager,
        fetchFn,
      }),
    ).resolves.toEqual({
      slug: "mimorii",
      origin: "https://mimorii.app",
      status: "authorized",
    });
    expect(String(fetchFn.mock.calls[0]?.[0])).toBe(
      "https://mimorii.app/.well-known/oauth-protected-resource/mcp",
    );
    expect(manager.authorizeOAuth).toHaveBeenCalledWith(directory, "mimorii", {
      configurationScope: "user",
    });
    expect(await readUserServers()).toEqual([
      {
        id: "mimorii",
        preset: "mimorii",
        enabled: true,
        transport: { type: "streamable-http", url: "https://mimorii.app/mcp" },
      },
    ]);
  });

  it("uses the user's own server and drops credentials for another endpoint", async () => {
    await writeFile(
      userConfigPath(),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "mimorii",
            preset: "mimorii",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "https://mimorii.app/mcp",
            },
            auth: { type: "oauth", accessToken: "old" },
          },
        ],
      }),
    );

    await connectIntegration({
      workspaceRoot: directory,
      slug: "mimorii",
      origin: "status.example.com",
      manager: fakeManager(),
      fetchFn: protectedResourceFetch("https://status.example.com/mcp"),
    });

    expect(await readUserServers()).toEqual([
      expect.not.objectContaining({ auth: expect.anything() }),
    ]);
    expect((await readUserServers())[0]).toMatchObject({
      transport: { url: "https://status.example.com/mcp" },
    });
  });

  it("refuses metadata for another origin", async () => {
    await expect(
      connectIntegration({
        workspaceRoot: directory,
        slug: "mimorii",
        origin: "status.example.com",
        manager: fakeManager(),
        fetchFn: protectedResourceFetch("https://attacker.example/mcp"),
      }),
    ).rejects.toThrow("invalid protected resource metadata");
  });
});

describe("disconnectIntegration", () => {
  const connectedConfig = (revocationEndpoint: string) =>
    JSON.stringify({
      schemaVersion: 1,
      servers: [
        {
          id: "mimorii",
          preset: "mimorii",
          enabled: true,
          transport: {
            type: "streamable-http",
            url: "https://mimorii.app/mcp",
          },
          auth: {
            type: "oauth",
            accessToken: "access",
            refreshToken: "refresh",
            clientInformation: {
              client_id: "https://machdoch.app/oauth/client.json",
            },
            discoveryState: {
              authorizationServerMetadata: {
                revocation_endpoint: revocationEndpoint,
              },
            },
          },
        },
      ],
    });

  it("revokes the grant and removes the connection", async () => {
    await writeFile(
      userConfigPath(),
      connectedConfig("https://mimorii.app/oauth/revoke"),
    );
    expect((await listIntegrationStates())[0]).toMatchObject({
      slug: "mimorii",
      connected: true,
      origin: "https://mimorii.app",
    });
    const fetchFn = vi.fn(async () => new Response(null, { status: 200 }));

    await expect(
      disconnectIntegration({
        workspaceRoot: directory,
        slug: "mimorii",
        manager: fakeManager(),
        fetchFn,
      }),
    ).resolves.toEqual({ slug: "mimorii", revoked: true });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://mimorii.app/oauth/revoke");
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      token: "refresh",
      token_type_hint: "refresh_token",
      client_id: "https://machdoch.app/oauth/client.json",
    });
    expect(await readUserServers()).toEqual([]);
    expect((await listIntegrationStates())[0]).toMatchObject({
      connected: false,
    });
  });

  it("removes the connection when the server cannot revoke", async () => {
    await writeFile(
      userConfigPath(),
      connectedConfig("https://mimorii.app/oauth/revoke"),
    );

    await expect(
      disconnectIntegration({
        workspaceRoot: directory,
        slug: "mimorii",
        manager: fakeManager(),
        fetchFn: vi.fn(async () => new Response(null, { status: 503 })),
      }),
    ).resolves.toEqual({
      slug: "mimorii",
      revoked: false,
      revocationError: "Revocation failed with HTTP 503.",
    });
    expect(await readUserServers()).toEqual([]);
  });

  const writePairedConfig = () =>
    writeFile(
      userConfigPath(),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "hearth",
            preset: "hearth",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "http://192.168.1.20:8420/mcp",
            },
          },
        ],
      }),
    );

  it("revokes a paired app's token with the token itself before forgetting it", async () => {
    await writePairedConfig();
    expect(
      (await listIntegrationStates()).find((state) => state.slug === "hearth"),
    ).toMatchObject({
      connected: true,
      pairing: true,
      origin: "http://192.168.1.20:8420",
    });
    vi.mocked(readKeychainSecret).mockResolvedValueOnce("hearth_abc");
    vi.mocked(deleteKeychainSecret).mockClear();
    const fetchFn = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 204 }),
    );

    await expect(
      disconnectIntegration({
        workspaceRoot: directory,
        slug: "hearth",
        manager: fakeManager(),
        fetchFn,
      }),
    ).resolves.toEqual({ slug: "hearth", revoked: true });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe(
      "http://192.168.1.20:8420/api/v1/access-tokens/current",
    );
    expect(init).toMatchObject({
      method: "DELETE",
      headers: { authorization: "Bearer hearth_abc" },
    });
    expect(deleteKeychainSecret).toHaveBeenCalledWith("hearth");
    expect(fetchFn.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deleteKeychainSecret).mock.invocationCallOrder[0] ?? 0,
    );
    expect(await readUserServers()).toEqual([]);
  });

  it("disables the recipes that use the app first", async () => {
    await writePairedConfig();
    const [hearth] = (await listIntegrationStates()).filter(
      (state) => state.slug === "hearth",
    );
    const manager = {
      ...fakeManager(),
      callTool: vi.fn(async () => ({
        content: [],
        structuredContent: { items: [{ id: "bright", title: "Bright" }] },
      })),
    } as unknown as McpClientManager;
    await enableRecipe({
      workspaceRoot: directory,
      id: "home-control",
      integrations: hearth ? [hearth] : [],
      manager,
    });
    vi.mocked(readKeychainSecret).mockResolvedValueOnce("hearth_abc");

    await disconnectIntegration({
      workspaceRoot: directory,
      slug: "hearth",
      manager,
      fetchFn: vi.fn<typeof fetch>(
        async () => new Response(null, { status: 204 }),
      ),
    });
    expect(await listRalphFlows(directory, { scope: "user" })).toEqual([]);
  });

  it("forgets a paired app's token when the app is unreachable", async () => {
    await writePairedConfig();
    vi.mocked(readKeychainSecret).mockResolvedValueOnce("hearth_abc");
    vi.mocked(deleteKeychainSecret).mockClear();

    await expect(
      disconnectIntegration({
        workspaceRoot: directory,
        slug: "hearth",
        manager: fakeManager(),
        fetchFn: vi.fn<typeof fetch>(async () => {
          throw new TypeError("fetch failed");
        }),
      }),
    ).resolves.toEqual({
      slug: "hearth",
      revoked: false,
      revocationError: "fetch failed",
    });
    expect(deleteKeychainSecret).toHaveBeenCalledWith("hearth");
    expect(await readUserServers()).toEqual([]);
  });

  it("leaves connecting a paired app to Detected", async () => {
    await expect(
      connectIntegration({
        workspaceRoot: directory,
        slug: "hearth",
        origin: "http://192.168.1.20:8420",
        manager: fakeManager(),
      }),
    ).rejects.toThrow("Connect Hearth from Detected.");
  });
});
