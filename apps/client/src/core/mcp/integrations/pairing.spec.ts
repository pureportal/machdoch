import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpClientManager } from "../client.ts";
import { saveKeychainSecret } from "../keychain.ts";
import { cancelPairing, pairIntegration } from "./pairing.ts";

vi.mock("../keychain.ts", () => ({
  saveKeychainSecret: vi.fn(async () => undefined),
  readKeychainSecret: vi.fn(async () => null),
  deleteKeychainSecret: vi.fn(async () => undefined),
}));

let directory: string;

const manager = (): McpClientManager =>
  ({
    closeServer: vi.fn(async () => undefined),
  }) as unknown as McpClientManager;

const readUserServers = async (): Promise<unknown> =>
  (
    JSON.parse(await readFile(join(directory, "mcp.json"), "utf8")) as {
      servers: unknown;
    }
  ).servers;

const hearthFetch = (claims: Array<() => Promise<Record<string, unknown>>>) => {
  const requests: Array<{ path: string; body: unknown }> = [];
  const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push({
      path: url.pathname,
      body: JSON.parse(String(init?.body)),
    });
    if (url.pathname === "/api/v1/pairing-requests")
      return Response.json(
        {
          id: "7f5c",
          secret: "s3cret",
          status: "pending",
          approveUrl: "http://192.168.1.20:8420/settings/access-tokens",
        },
        { status: 201 },
      );
    const claim = claims.shift();
    return Response.json(claim ? await claim() : { status: "expired" });
  });
  return { fetchFn, requests };
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "machdoch-pairing-"));
  vi.stubEnv("MACHDOCH_USER_CONFIG_DIR", directory);
  vi.mocked(saveKeychainSecret).mockClear();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

describe("pairIntegration", () => {
  it("connects after the owner approves and keeps the token in the keychain", async () => {
    const { fetchFn, requests } = hearthFetch([
      async () => ({ status: "pending" }),
      async () => ({
        status: "approved",
        token: "hearth_abc",
        access: "write",
      }),
    ]);
    const openApprovalUrl = vi.fn();

    await expect(
      pairIntegration({
        workspaceRoot: directory,
        slug: "hearth",
        url: "http://192.168.1.20:8420/mcp",
        manager: manager(),
        fetchFn,
        deviceName: "STUDIO",
        openApprovalUrl,
        claimIntervalMs: 1,
      }),
    ).resolves.toEqual({
      slug: "hearth",
      url: "http://192.168.1.20:8420/mcp",
      status: "connected",
    });
    expect(requests).toEqual([
      {
        path: "/api/v1/pairing-requests",
        body: { deviceName: "STUDIO", clientName: "Machdoch", access: "write" },
      },
      {
        path: "/api/v1/pairing-requests/7f5c/claim",
        body: { secret: "s3cret" },
      },
      {
        path: "/api/v1/pairing-requests/7f5c/claim",
        body: { secret: "s3cret" },
      },
    ]);
    expect(openApprovalUrl).toHaveBeenCalledWith(
      "http://192.168.1.20:8420/settings/access-tokens",
    );
    expect(saveKeychainSecret).toHaveBeenCalledWith("hearth", "hearth_abc");
    expect(await readUserServers()).toEqual([
      {
        id: "hearth",
        preset: "hearth",
        enabled: true,
        transport: {
          type: "streamable-http",
          url: "http://192.168.1.20:8420/mcp",
        },
      },
    ]);
  });

  it("stops waiting when the user cancels", async () => {
    const { fetchFn, requests } = hearthFetch([
      async () => {
        await cancelPairing("hearth");
        return { status: "pending" };
      },
      async () => ({ status: "approved", token: "hearth_abc" }),
    ]);

    await expect(
      pairIntegration({
        workspaceRoot: directory,
        slug: "hearth",
        url: "http://192.168.1.20:8420/mcp",
        manager: manager(),
        fetchFn,
        openApprovalUrl: vi.fn(),
        claimIntervalMs: 1,
      }),
    ).resolves.toMatchObject({ status: "cancelled" });
    expect(requests).toHaveLength(2);
    expect(saveKeychainSecret).not.toHaveBeenCalled();
  });

  it("reports a denied request without connecting", async () => {
    const { fetchFn } = hearthFetch([async () => ({ status: "denied" })]);

    await expect(
      pairIntegration({
        workspaceRoot: directory,
        slug: "hearth",
        url: "http://kitchen.local:8420/mcp",
        manager: manager(),
        fetchFn,
        openApprovalUrl: vi.fn(),
        claimIntervalMs: 1,
      }),
    ).resolves.toMatchObject({ status: "denied" });
    expect(saveKeychainSecret).not.toHaveBeenCalled();
  });

  it("refuses plain http outside the local network and apps without pairing", async () => {
    const { fetchFn } = hearthFetch([]);
    const options = {
      workspaceRoot: directory,
      manager: manager(),
      fetchFn,
      openApprovalUrl: vi.fn(),
    };

    await expect(
      pairIntegration({
        ...options,
        slug: "hearth",
        url: "http://hearth.example.com/mcp",
      }),
    ).rejects.toThrow("http:// on the local network");
    await expect(
      pairIntegration({
        ...options,
        slug: "mimorii",
        url: "https://mimorii.app/mcp",
      }),
    ).rejects.toThrow("mimorii does not connect by pairing.");
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
